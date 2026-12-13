/**
 * El mail diario con el plan de la semana y las tareas (pedido de Facu, 2026-12-13):
 * solo Plan, sin journal, hábitos ni gastos. Lo lee su asistente desde Gmail, así que va
 * en texto plano, ordenado y con el mismo asunto todos los días.
 */
import { addDays, formatLong } from "./dates";
import { isFreeBlock, sortBlocks, type BlockDTO, type TaskDTO } from "./plan-logic";

export const PLAN_MAIL_SUBJECT = "Second Brain · Plan y tareas";
/** Hora de Montevideo a partir de la que sale (el cron corre una vez por hora). */
export const PLAN_MAIL_HOUR = 7;

const PRIORITY = ["sin prioridad", "baja", "media", "alta", "urgente"];
const STATUS: Record<string, string> = { doing: "En curso", todo: "Sin empezar", backlog: "Programada" };

function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

function dueText(deadline: string, today: string) {
  const d = daysBetween(today, deadline);
  if (d < 0) return `venció hace ${-d} ${d === -1 ? "día" : "días"} (${deadline})`;
  if (d === 0) return `vence hoy (${deadline})`;
  if (d === 1) return `vence mañana (${deadline})`;
  return `vence en ${d} días (${deadline})`;
}

export function planMailText({
  today,
  start,
  blocks,
  tasks,
  categories,
  priorityBlockId,
}: {
  today: string;
  /** El primer día (hoy): van los próximos 7 días. */
  start: string;
  blocks: BlockDTO[];
  tasks: TaskDTO[];
  categories: Map<string, string>;
  priorityBlockId: string | null;
}): string {
  const cat = (id: string | null) => (id ? categories.get(id) : undefined);
  const out: string[] = [];
  out.push(`PLAN Y TAREAS · ${formatLong(today)} (${today})`);
  out.push("Mail automático de Second Brain: el plan de los próximos 7 días y las tareas abiertas. Las horas son de Montevideo.");
  out.push("");

  const prio = blocks.find((b) => b.id === priorityBlockId);
  if (prio) out.push(`PRIORIDAD DE HOY: ${prio.title}${prio.startTime ? ` (${prio.startTime}${prio.endTime ? `–${prio.endTime}` : ""})` : ""}${prio.done ? " · hecha" : ""}`, "");

  out.push(`PLAN DE LOS PRÓXIMOS 7 DÍAS (${start} al ${addDays(start, 6)})`);
  for (let i = 0; i < 7; i++) {
    const day = addDays(start, i);
    const label = `${formatLong(day)}${day === today ? " · HOY" : ""}`;
    const list = sortBlocks(blocks.filter((b) => b.date === day));
    out.push("", label);
    if (!list.length) {
      out.push("  (nada planificado)");
      continue;
    }
    for (const b of list) {
      const free = isFreeBlock(b);
      const time = b.startTime ? `${b.startTime}${b.endTime ? `–${b.endTime}` : ""} ` : "";
      const extra = [cat(b.categoryId), !free && b.priority >= 3 ? `prioridad ${PRIORITY[b.priority]}` : null, b.id === priorityBlockId ? "PRIORIDAD DEL DÍA" : null].filter(Boolean);
      out.push(`  ${free ? "·" : b.done ? "[x]" : "[ ]"} ${time}${b.title}${extra.length ? ` · ${extra.join(" · ")}` : ""}`);
    }
  }

  const open = tasks.filter((t) => t.status !== "done");
  const byDue = (a: TaskDTO, b: TaskDTO) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || b.priority - a.priority;
  const line = (t: TaskDTO) => {
    const steps = t.subtasks.length ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length} pasos` : null;
    const extra = [STATUS[t.status], t.deadline ? dueText(t.deadline, today) : "sin fecha", `prioridad ${PRIORITY[t.priority] ?? t.priority}`, cat(t.categoryId), steps].filter(Boolean);
    const rows = [`  - ${t.title} · ${extra.join(" · ")}`];
    const pending = t.subtasks.filter((s) => !s.done).map((s) => s.title);
    if (pending.length) rows.push(`      pasos que faltan: ${pending.slice(0, 8).join("; ")}`);
    if (t.notes?.trim()) rows.push(`      notas: ${t.notes.replace(/\s+/g, " ").trim().slice(0, 300)}`);
    return rows.join("\n");
  };
  const overdue = open.filter((t) => t.deadline && t.deadline < today).sort(byDue);
  const week = open.filter((t) => t.deadline && t.deadline >= today && t.deadline <= addDays(start, 6)).sort(byDue);
  const later = open.filter((t) => t.deadline && t.deadline > addDays(start, 6)).sort(byDue);
  const undated = open.filter((t) => !t.deadline).sort((a, b) => b.priority - a.priority);

  out.push("", "", `TAREAS ABIERTAS (${open.length})`);
  const section = (title: string, list: TaskDTO[]) => {
    if (!list.length) return;
    out.push("", `${title} (${list.length})`, ...list.map(line));
  };
  section("Vencidas", overdue);
  section("Vencen en los próximos 7 días", week);
  section("Más adelante", later);
  section("Sin fecha", undated);
  if (!open.length) out.push("", "  (no hay tareas abiertas)");
  return out.join("\n") + "\n";
}

/** Un encabezado con tildes, como lo piden los mails (RFC 2047). */
function encodeHeader(s: string) {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

/** El mail entero (RFC 822) en base64url, como lo pide la API de Gmail. */
export function rawMail(to: string, subject: string, text: string): string {
  const mime = [
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(text, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ].join("\r\n");
  return Buffer.from(mime, "utf8").toString("base64url");
}
