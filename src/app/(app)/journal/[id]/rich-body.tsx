"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Eraser, Highlighter, TextB, TextUnderline } from "@phosphor-icons/react";
import { showContextMenu, type ContextMenuItem } from "@/components/context-menu";
import { formatRange, formatToHtml, HIGHLIGHTS, serializeRuns, type FormatOp, type HighlightId, type Run, type Style } from "@/lib/journal-format";

/**
 * Texto del journal con formato (negrita, subrayado, resaltado). Es un campo
 * editable que guarda texto con marcas (`journal-format.ts`). En la compu, con
 * texto elegido, el clic derecho abre el menú de formato; sin elegir, queda el del
 * navegador (corrector). Ctrl+B y Ctrl+U también andan.
 */
export function RichBody({
  value,
  onChange,
  placeholder,
  className,
  label,
  ref,
}: {
  value: string;
  onChange: (body: string) => void;
  placeholder: string;
  className?: string;
  label?: string;
  ref?: React.Ref<HTMLDivElement>;
}) {
  const el = useRef<HTMLDivElement | null>(null);
  // Lo último que salió de acá: si `value` cambia por otra cosa (texto retomado
  // de cuando no había señal), se vuelve a dibujar.
  const emitted = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!el.current || value === emitted.current) return;
    el.current.innerHTML = formatToHtml(value);
    emitted.current = value;
  }, [value]);

  const emit = (body: string) => {
    emitted.current = body;
    onChange(body);
  };
  const read = () => (el.current ? serializeRuns(domToRuns(el.current)) : "");

  const apply = (op: FormatOp, start: number, end: number) => {
    const root = el.current;
    if (!root) return;
    const body = formatRange(read(), start, end, op);
    root.innerHTML = formatToHtml(body);
    root.focus();
    setSelection(root, start, end);
    emit(body);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    const root = el.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.isCollapsed || !sel.rangeCount || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return;
    const [start, end] = selectionOffsets(root, sel);
    if (start === end) return;
    const item = (label: string, icon: React.ReactNode, op: FormatOp): ContextMenuItem => ({ label, icon, onSelect: () => apply(op, start, end) });
    showContextMenu(
      e,
      [
        item("Negrita", <TextB size={17} weight="bold" />, { kind: "b" }),
        item("Subrayado", <TextUnderline size={17} />, { kind: "u" }),
        ...HIGHLIGHTS.map((h) => item(`Resaltar en ${h.label.toLowerCase()}`, <Swatch id={h.id} />, { kind: "hl", color: h.id })),
        item("Sacar el resaltado", <Highlighter size={17} />, { kind: "hl", color: null }),
        item("Sacar todo el formato", <Eraser size={17} />, { kind: "clear" }),
      ],
      "Formato",
      { inField: true },
    );
  };

  // Ctrl+B / Ctrl+U: el navegador pone <b>/<u>, que se leen igual.
  useEffect(() => {
    const root = el.current;
    if (!root) return;
    const onBefore = (ev: InputEvent) => {
      if (ev.inputType === "formatItalic" || ev.inputType === "formatStrikeThrough") ev.preventDefault();
    };
    root.addEventListener("beforeinput", onBefore);
    return () => root.removeEventListener("beforeinput", onBefore);
  }, []);

  // Celular: con texto elegido aparece una barrita abajo (pegada al teclado) con el formato.
  const [bar, setBar] = useState<{ start: number; end: number; bottom: number } | null>(null);
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) return;
    const update = () => {
      const root = el.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.isCollapsed || !sel.rangeCount || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return setBar(null);
      const [start, end] = selectionOffsets(root, sel);
      const vv = window.visualViewport;
      const bottom = vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
      setBar(start === end ? null : { start, end, bottom });
    };
    document.addEventListener("selectionchange", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, []);
  const barButton = (label: string, icon: React.ReactNode, op: FormatOp) => (
    <button
      key={label}
      type="button"
      aria-label={label}
      // Sin robar el foco: lo elegido sigue elegido.
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => bar && apply(op, bar.start, bar.end)}
      className="press inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg hover:bg-surface-2"
    >
      {icon}
    </button>
  );

  return (
    <>
    {bar && (
      <div
        role="toolbar"
        aria-label="Formato del texto"
        style={{ bottom: bar.bottom + 8 }}
        className="fixed inset-x-3 z-40 mx-auto flex max-w-md items-center justify-between gap-0.5 rounded-full border border-line bg-surface px-1.5 py-1 shadow-[var(--card-shadow)]"
      >
        {barButton("Negrita", <TextB size={19} weight="bold" />, { kind: "b" })}
        {barButton("Subrayado", <TextUnderline size={19} />, { kind: "u" })}
        {HIGHLIGHTS.map((h) => barButton(`Resaltar en ${h.label.toLowerCase()}`, <Swatch id={h.id} />, { kind: "hl", color: h.id }))}
        {barButton("Sacar todo el formato", <Eraser size={19} />, { kind: "clear" })}
      </div>
    )}
    <div
      ref={(node) => {
        el.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      role="textbox"
      aria-multiline
      aria-label={label}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      lang="es"
      data-placeholder={placeholder}
      className={className}
      onInput={() => emit(read())}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          document.execCommand("insertLineBreak");
        }
      }}
      onPaste={(e) => {
        // Se pega solo el texto (sin colores ni letras de otra página).
        e.preventDefault();
        const text = e.clipboardData.getData("text/plain");
        if (text) document.execCommand("insertText", false, text);
      }}
      onContextMenu={onContextMenu}
    />
    </>
  );
}

function Swatch({ id }: { id: HighlightId }) {
  return <span aria-hidden data-hl={id} className="jr-swatch inline-block size-4 rounded-[5px]" />;
}

// ─── Del campo a texto con marcas ───────────────────────────────────────────

const BLOCK = new Set(["DIV", "P", "LI"]);

function styleOf(node: HTMLElement, parent: Style): Style {
  const s = { ...parent };
  const tag = node.tagName;
  const css = node.style;
  if (tag === "B" || tag === "STRONG") s.b = true;
  if (css.fontWeight) s.b = css.fontWeight === "bold" || Number(css.fontWeight) >= 600;
  if (tag === "U") s.u = true;
  if (css.textDecorationLine || css.textDecoration) s.u = (css.textDecorationLine || css.textDecoration).includes("underline");
  const hl = node.getAttribute("data-hl");
  if (tag === "MARK") s.hl = HIGHLIGHTS.some((h) => h.id === hl) ? (hl as HighlightId) : "amarillo";
  return s;
}

function domToRuns(root: HTMLElement): Run[] {
  const runs: Run[] = [];
  const last = () => runs[runs.length - 1]?.text ?? "";
  const walk = (node: Node, style: Style) => {
    if (node.nodeType === Node.TEXT_NODE) {
      runs.push({ text: (node as Text).data, style });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === "BR") {
      runs.push({ text: "\n", style });
      return;
    }
    const block = BLOCK.has(node.tagName);
    if (block && runs.length && !last().endsWith("\n")) runs.push({ text: "\n", style });
    const s = styleOf(node, style);
    node.childNodes.forEach((c) => walk(c, s));
  };
  root.childNodes.forEach((c) => walk(c, { b: false, u: false, hl: null }));
  // El <br> del final que pone el navegador para mostrar el renglón vacío.
  if (root.lastChild?.nodeName === "BR" && runs.length && runs[runs.length - 1].text === "\n") runs.pop();
  return runs;
}

// ─── Posición de lo elegido, en letras del texto sin marcas ─────────────────

function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  let n = 0;
  let found = -1;
  const walk = (cur: Node): boolean => {
    if (cur === node && cur.nodeType !== Node.TEXT_NODE) {
      for (let i = 0; i < offset && i < cur.childNodes.length; i++) n += lengthOf(cur.childNodes[i]);
      found = n;
      return true;
    }
    if (cur.nodeType === Node.TEXT_NODE) {
      if (cur === node) {
        found = n + offset;
        return true;
      }
      n += (cur as Text).data.length;
      return false;
    }
    if (cur.nodeName === "BR") {
      n += 1;
      return false;
    }
    for (const c of Array.from(cur.childNodes)) if (walk(c)) return true;
    return false;
  };
  walk(root);
  return found < 0 ? n : found;
}

function lengthOf(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.length;
  if (node.nodeName === "BR") return 1;
  let n = 0;
  node.childNodes.forEach((c) => (n += lengthOf(c)));
  return n;
}

function selectionOffsets(root: HTMLElement, sel: Selection): [number, number] {
  const r = sel.getRangeAt(0);
  const a = offsetOf(root, r.startContainer, r.startOffset);
  const b = offsetOf(root, r.endContainer, r.endOffset);
  return a <= b ? [a, b] : [b, a];
}

function pointAt(root: HTMLElement, target: number): [Node, number] {
  let n = 0;
  const walk = (cur: Node): [Node, number] | null => {
    if (cur.nodeType === Node.TEXT_NODE) {
      const len = (cur as Text).data.length;
      if (target <= n + len) return [cur, target - n];
      n += len;
      return null;
    }
    if (cur.nodeName === "BR") {
      if (target <= n) {
        const parent = cur.parentNode!;
        return [parent, Array.prototype.indexOf.call(parent.childNodes, cur)];
      }
      n += 1;
      return null;
    }
    for (const c of Array.from(cur.childNodes)) {
      const hit = walk(c);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root) ?? [root, root.childNodes.length];
}

export function setSelection(root: HTMLElement, start: number, end: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const [sn, so] = pointAt(root, start);
  const [en, eo] = pointAt(root, end);
  range.setStart(sn, so);
  range.setEnd(en, eo);
  sel.removeAllRanges();
  sel.addRange(range);
}
