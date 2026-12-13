"use server";

import { exigirSesion } from "./session";
import { todayISO } from "./dates";
import { createQuickTransaction } from "./quick-add";
import { appendToJournal } from "./journal-append";
import { saveTextNote } from "./bot/notes";
import { createTask } from "./bot/bot";
import { parseTask } from "./bot/parse";
import { looksLikeSecret } from "./notes-logic";

export type CaptureKind = "gasto" | "tarea" | "nota" | "journal";
export type CaptureResult = { ok: true; message: string; href: string } | { ok: false; error: string };

/**
 * "Anotar rápido" de Inicio (pedido de Facu, 2026-12-13): una línea que va a Gastos,
 * Tareas, Notas o al journal de hoy, con las mismas reglas que los comandos de WhatsApp
 * (GG, TT, notas y JJ).
 */
export async function captureQuick(kind: CaptureKind, raw: string): Promise<CaptureResult> {
  await exigirSesion();
  const text = String(raw ?? "").trim().slice(0, 4000);
  if (!text) return { ok: false, error: "Escribí algo primero." };
  const today = todayISO();
  if (kind === "gasto") {
    const r = await createQuickTransaction(text, undefined, "Inicio");
    return r.ok ? { ok: true, message: r.summary, href: "/gastos" } : { ok: false, error: r.error };
  }
  if (kind === "tarea") {
    const p = parseTask(text, today);
    if ("error" in p) return { ok: false, error: p.error };
    return { ok: true, message: await createTask(p.title, p.deadline, today, p.priority), href: "/plan#tareas" };
  }
  if (kind === "nota") {
    if (looksLikeSecret(text)) return { ok: false, error: "Parece una clave o un dato sensible: no lo guardé." };
    await saveTextNote(text, null);
    return { ok: true, message: "Guardado en Notas", href: "/notas" };
  }
  const r = await appendToJournal(today, text, "Inicio");
  return { ok: true, message: r.created ? "Escrito en el journal de hoy" : "Sumado al journal de hoy", href: `/journal/${r.id}` };
}
