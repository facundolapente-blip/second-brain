/**
 * Formato del texto del journal (pedido de Facu, 2026-12-04): negrita, subrayado y
 * resaltado de color. Se guarda como texto con marcas, así todo lo demás (búsqueda,
 * WhatsApp, exportar, respaldos) sigue viendo texto:
 *   **negrita**   __subrayado__   ==resaltado==   =={verde}resaltado de otro color==
 * Las marcas abren y cierran (no se anidan como HTML): se pueden cruzar.
 */

export const HIGHLIGHTS = [
  { id: "amarillo", label: "Amarillo", light: "#fde68a", dark: "#7a5a00" },
  { id: "verde", label: "Verde", light: "#bbf7c4", dark: "#1f5c32" },
  { id: "celeste", label: "Celeste", light: "#bfe3fb", dark: "#1d4f73" },
  { id: "rosa", label: "Rosa", light: "#fbcfe8", dark: "#6e2550" },
] as const;
export type HighlightId = (typeof HIGHLIGHTS)[number]["id"];
const IDS = new Set<string>(HIGHLIGHTS.map((h) => h.id));

export type Style = { b: boolean; u: boolean; hl: HighlightId | null };
export type Run = { text: string; style: Style };

const TOKEN = /\*\*|__|==\{([a-z]+)\}|==/g;

/** El texto en tramos con su formato. */
export function parseFormat(body: string): Run[] {
  const runs: Run[] = [];
  const st: Style = { b: false, u: false, hl: null };
  let last = 0;
  const push = (text: string) => {
    if (!text) return;
    const prev = runs[runs.length - 1];
    if (prev && prev.style.b === st.b && prev.style.u === st.u && prev.style.hl === st.hl) prev.text += text;
    else runs.push({ text, style: { ...st } });
  };
  for (const m of body.matchAll(TOKEN)) {
    const tok = m[0];
    // Una marca de color que no existe queda como texto.
    if (m[1] && !IDS.has(m[1])) continue;
    push(body.slice(last, m.index));
    last = m.index! + tok.length;
    if (tok === "**") st.b = !st.b;
    else if (tok === "__") st.u = !st.u;
    else if (m[1]) st.hl = m[1] as HighlightId;
    else st.hl = st.hl ? null : "amarillo";
  }
  push(body.slice(last));
  return runs;
}

/** El texto sin marcas (extractos, contar palabras, vista previa). */
export function stripFormat(body: string): string {
  return parseFormat(body)
    .map((r) => r.text)
    .join("");
}

/** Tramos → texto con marcas (lo que guarda el editor). Cierra todo al final. */
export function serializeRuns(runs: Run[]): string {
  let out = "";
  const st: Style = { b: false, u: false, hl: null };
  for (const r of runs) {
    if (!r.text) continue;
    if (st.hl && st.hl !== r.style.hl) {
      out += "==";
      st.hl = null;
    }
    if (st.b !== r.style.b) {
      out += "**";
      st.b = r.style.b;
    }
    if (st.u !== r.style.u) {
      out += "__";
      st.u = r.style.u;
    }
    if (!st.hl && r.style.hl) {
      out += r.style.hl === "amarillo" ? "==" : `=={${r.style.hl}}`;
      st.hl = r.style.hl;
    }
    out += r.text;
  }
  if (st.u) out += "__";
  if (st.b) out += "**";
  if (st.hl) out += "==";
  return out;
}

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** HTML para el editor: <b>, <u> y <mark data-hl>, saltos como <br>. */
export function formatToHtml(body: string): string {
  let html = parseFormat(body)
    .map(({ text, style }) => {
      let h = escapeHtml(text).replace(/\n/g, "<br>");
      if (style.u) h = `<u>${h}</u>`;
      if (style.b) h = `<b>${h}</b>`;
      if (style.hl) h = `<mark data-hl="${style.hl}">${h}</mark>`;
      return h;
    })
    .join("");
  // Un salto al final necesita otro <br> para que se vea el renglón vacío.
  if (body.endsWith("\n")) html += "<br>";
  return html;
}

export type FormatOp = { kind: "b" } | { kind: "u" } | { kind: "hl"; color: HighlightId | null } | { kind: "clear" };

/**
 * Aplica un formato a las letras `start`..`end` del texto sin marcas. Negrita y
 * subrayado alternan: si todo lo elegido ya lo tenía, se saca; si no, se pone.
 */
export function formatRange(body: string, start: number, end: number, op: FormatOp): string {
  const runs = parseFormat(body);
  const a = Math.max(0, Math.min(start, end));
  const z = Math.max(start, end);
  // Cortar los tramos en los bordes de lo elegido.
  const parts: { run: Run; inside: boolean }[] = [];
  let pos = 0;
  for (const r of runs) {
    const from = pos;
    const to = pos + r.text.length;
    pos = to;
    const cuts = [from, Math.min(Math.max(a, from), to), Math.min(Math.max(z, from), to), to];
    for (let i = 0; i < 3; i++) {
      const text = r.text.slice(cuts[i] - from, cuts[i + 1] - from);
      if (text) parts.push({ run: { text, style: { ...r.style } }, inside: i === 1 });
    }
  }
  const inside = parts.filter((p) => p.inside);
  if (!inside.length) return body;
  if (op.kind === "b" || op.kind === "u") {
    const all = inside.every((p) => p.run.style[op.kind]);
    for (const p of inside) p.run.style[op.kind] = !all;
  } else if (op.kind === "hl") {
    for (const p of inside) p.run.style.hl = op.color;
  } else {
    for (const p of inside) p.run.style = { b: false, u: false, hl: null };
  }
  return serializeRuns(parts.map((p) => p.run));
}
