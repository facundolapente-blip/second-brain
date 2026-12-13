import "server-only";
import { prisma } from "./prisma";
import { todayISO, toDbDate } from "./dates";
import { hourInMontevideo } from "./reminders";
import { getTasks, getWeek } from "./plan";
import { accessToken } from "./gcal";
import { PLAN_MAIL_HOUR, PLAN_MAIL_SUBJECT, planMailText, rawMail } from "./plan-mail-logic";

/** A quién va: el mail de la cuenta (el primero de la lista blanca). */
function mailTo(): string | null {
  return (process.env.PLAN_MAIL_TO ?? process.env.ALLOWED_EMAILS ?? "").split(",")[0]?.replace(/["']/g, "").trim() || null;
}

export async function buildPlanMail(today = todayISO()) {
  const [week, tasks, categories, ritual] = await Promise.all([
    getWeek(today, today),
    getTasks(),
    prisma.planCategory.findMany({ select: { id: true, name: true } }),
    prisma.dailyRitual.findUnique({ where: { day: toDbDate(today) }, select: { frogBlockId: true } }),
  ]);
  return planMailText({
    today,
    start: today,
    blocks: week.blocks,
    tasks,
    categories: new Map(categories.map((c) => [c.id, c.name])),
    priorityBlockId: ritual?.frogBlockId ?? null,
  });
}

export async function sendPlanMail(today = todayISO()): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
  const to = mailTo();
  if (!to) return { ok: false, error: "Falta a quién mandarlo (ALLOWED_EMAILS)." };
  const text = await buildPlanMail(today);
  let token: string;
  try {
    token = await accessToken();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Google no está conectado" };
  }
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ raw: rawMail(to, PLAN_MAIL_SUBJECT, text) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) {
    const body = (await r.text()).slice(0, 300);
    if (r.status === 403 && /insufficient|scope/i.test(body)) return { ok: false, error: "Falta el permiso de Gmail: volvé a conectar Google en Datos." };
    if (r.status === 403 && /has not been used|disabled/i.test(body)) return { ok: false, error: "La API de Gmail no está activada en el proyecto de Google Cloud." };
    return { ok: false, error: `Gmail respondió ${r.status}: ${body}` };
  }
  return { ok: true, to };
}

/** Desde el cron de cada hora: una vez por día, a partir de las 7 de Montevideo. */
export async function sendPlanMailIfDue(): Promise<string | null> {
  const today = todayISO();
  if (hourInMontevideo() < PLAN_MAIL_HOUR) return null;
  const id = `mail-plan-${today}`;
  try {
    await prisma.actionReceipt.create({ data: { id, name: "mail-plan" } });
  } catch {
    return null; // Ya salió hoy (o está saliendo).
  }
  const r = await sendPlanMail(today);
  if (!r.ok) await prisma.actionReceipt.delete({ where: { id } }).catch(() => {});
  return r.ok ? `mail del plan a ${r.to}` : `mail del plan: ${r.error}`;
}
