"use server";

import { exigirSesion } from "./session";
import { prisma } from "./prisma";
import { getEntries, fold } from "./journal";
import { getNotes } from "./notes";
import { NOTE_SECTIONS } from "./notes-logic";
import { formatShort, fromDbDate } from "./dates";

export type SearchHit = { id: string; title: string; sub: string; href: string };
export type SearchGroup = { key: "journal" | "notas" | "tareas" | "gastos"; label: string; hits: SearchHit[]; more: string };

/** El buscador de toda la app (Ctrl+K o "Buscar" en el menú; pedido de Facu, 2026-12-13). */
export async function searchAll(raw: string): Promise<SearchGroup[]> {
  await exigirSesion();
  const q = String(raw ?? "").trim().slice(0, 80);
  if (q.length < 2) return [];
  const needle = fold(q);
  const enc = encodeURIComponent(q);
  const [journal, notes, tasks, txs] = await Promise.all([
    getEntries({ q, limit: 5 }),
    getNotes({ q, limit: 5 }),
    prisma.planTask.findMany({ select: { id: true, title: true, notes: true, status: true, deadline: true }, orderBy: [{ updatedAt: "desc" }] }),
    prisma.transaction.findMany({
      where: { OR: [{ title: { contains: q, mode: "insensitive" } }, { note: { contains: q, mode: "insensitive" } }] },
      select: { id: true, title: true, note: true, date: true, amount: true, kind: true, account: { select: { currency: true } } },
      orderBy: [{ date: "desc" }],
      take: 5,
    }),
  ]);
  const taskHits = tasks.filter((t) => fold(t.title).includes(needle) || fold(t.notes ?? "").includes(needle));
  const groups: SearchGroup[] = [
    {
      key: "journal",
      label: "Journal",
      more: `/journal?q=${enc}`,
      hits: journal.entries.map((e) => ({ id: e.id, title: e.title || e.excerpt.slice(0, 80) || "Entrada", sub: formatShort(e.date), href: `/journal/${e.id}` })),
    },
    {
      key: "notas",
      label: "Notas",
      more: `/notas?q=${enc}`,
      hits: notes.notes.map((n) => ({ id: n.id, title: n.title || n.body?.slice(0, 80) || n.url || "Nota", sub: NOTE_SECTIONS.find((x) => x.id === n.section)?.name ?? "Notas", href: `/notas?q=${enc}` })),
    },
    {
      key: "tareas",
      label: "Tareas",
      more: "/plan#tareas",
      hits: taskHits.slice(0, 5).map((t) => ({
        id: t.id,
        title: t.title,
        sub: t.status === "done" ? "Terminada" : t.deadline ? `Vence ${formatShort(fromDbDate(t.deadline))}` : "Sin fecha",
        href: "/plan#tareas",
      })),
    },
    {
      key: "gastos",
      label: "Gastos",
      more: `/gastos/buscar?q=${enc}`,
      hits: txs.map((t) => ({
        id: t.id,
        title: t.title || t.note || "Movimiento",
        sub: `${formatShort(fromDbDate(t.date))} · ${t.kind === "income" ? "+" : ""}${t.account.currency === "USD" ? "US$" : "$"} ${Number(t.amount).toLocaleString("es-UY")}`,
        href: `/gastos/buscar?q=${enc}`,
      })),
    },
  ];
  return groups.filter((g) => g.hits.length);
}
