import "server-only";
import { prisma } from "./prisma";
import { fromDbDate, toDbDate } from "./dates";
import { ritualWeek, type RitualDTO } from "./ritual-logic";

type RitualRow = NonNullable<Awaited<ReturnType<typeof prisma.dailyRitual.findFirst>>>;

export function ritualDTO(r: RitualRow): RitualDTO {
  return {
    day: fromDbDate(r.day),
    frogTaskId: r.frogTaskId,
    frogBlockId: r.frogBlockId,
    frogTitle: r.frogTitle,
    frogDoneAt: r.frogDoneAt?.toISOString() ?? null,
    skipped: r.skipped,
    completedAt: r.completedAt?.toISOString() ?? null,
  };
}

/**
 * Lo del ritual matutino para Inicio: el de hoy, las candidatas a tarea prioritaria y la
 * racha de rituales (lo demás sale de `getDashboard`).
 */
export async function getRitualData(today: string) {
  // Solo la prioridad elegida hoy: desde el 2026-12-10 se elige dentro de "Plan de hoy"
  // (las candidatas y la racha de la tarjeta vieja ya no se muestran).
  const row = await prisma.dailyRitual.findUnique({ where: { day: toDbDate(today) } });
  return { ritual: row ? ritualDTO(row) : null };
}

export type RitualData = Awaited<ReturnType<typeof getRitualData>>;

/** Para la Revisión semanal: tareas prioritarias elegidas y hechas de lunes a domingo. */
export async function getRitualWeek(monday: string, sunday: string) {
  const rows = await prisma.dailyRitual.findMany({ where: { day: { gte: toDbDate(monday), lte: toDbDate(sunday) } } });
  return ritualWeek(rows.map(ritualDTO));
}
