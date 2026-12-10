"use server";

import { exigirSesion } from "./session";
import { isMonthKey } from "./plan-logic";
import { makeReading } from "./journal-reading";

/** Lee el mes con IA (botón "Leer el mes" en Estadísticas del Journal). */
export async function readMonth(month: string) {
  await exigirSesion();
  if (!isMonthKey(month)) return { ok: false as const, error: "Mes inválido." };
  return makeReading(month);
}
