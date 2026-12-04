import { getDashboard } from "@/lib/dashboard";
import { syncGoogleSoon } from "@/lib/gcal";
import { prisma } from "@/lib/prisma";
import { parseValueNotes, VALUES_KEY } from "@/lib/values";
import { MEMENTO_KEY, parseMemento } from "@/lib/memento";
import { wheelDue } from "@/lib/wheels";
import { todayISO } from "@/lib/dates";
import { getRitualData } from "@/lib/ritual";
import { InicioView } from "./inicio-view";

export const dynamic = "force-dynamic";

export const metadata = { title: "Inicio" };

/** Inicio: el día de hoy y la semana con los cuatro módulos juntos. */
export default async function Inicio() {
  // Los eventos de Google Calendar entran a "Plan de hoy" (como mucho cada 5 minutos).
  await syncGoogleSoon();
  const [d, values, memento, wheel, ritual] = await Promise.all([
    getDashboard(),
    prisma.appSetting.findUnique({ where: { key: VALUES_KEY } }),
    prisma.appSetting.findUnique({ where: { key: MEMENTO_KEY } }),
    wheelDue(todayISO()),
    getRitualData(todayISO()),
  ]);
  return (
    <div data-module="inicio" className="min-h-dvh">
      <InicioView d={d} notes={parseValueNotes(values?.value)} memento={parseMemento(memento?.value)} wheelDue={wheel} ritual={ritual} />
    </div>
  );
}
