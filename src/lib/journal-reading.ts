import "server-only";
import { prisma } from "./prisma";
import { fromDbDate, monthBounds, toDbDate } from "./dates";
import { MOODS } from "./journal-logic";
import { stripFormat } from "./journal-format";
import { NOT_EMPTY } from "./journal";
import { REVIEW_TAG, QUARTER_REVIEW_TAG } from "./review-logic";

/**
 * Lectura del mes con IA (pedido de Facu, 2026-12-10): lee las entradas de un mes y
 * arma temas, cómo estuvo el ánimo y lo que se repite. Usa Groq (la misma clave que
 * transcribe los audios de WhatsApp). Se guarda en `AppSetting "journal_lectura_<mes>"`
 * para no volver a pedirla cada vez.
 */

export type MonthReading = {
  resumen: string;
  temas: { titulo: string; detalle: string }[];
  animo: string;
  seRepite: string[];
  pregunta: string;
  entradas: number;
  hecha: string;
};

const KEY = (month: string) => `journal_lectura_${month}`;
const MODEL = "openai/gpt-oss-120b";
/** Tope de texto que se manda (el plan gratis de Groq limita los tokens por minuto). */
const MAX_CHARS = 22_000;

export async function getReading(month: string): Promise<MonthReading | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY(month) } });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as MonthReading;
  } catch {
    return null;
  }
}

export function readingReady() {
  return !!process.env.GROQ_API_KEY?.trim();
}

export async function makeReading(month: string): Promise<{ ok: true; reading: MonthReading } | { ok: false; error: string }> {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) return { ok: false, error: "Falta la clave de Groq en el servidor." };
  const { from, to } = monthBounds(month);
  const rows = await prisma.journalEntry.findMany({
    where: { AND: [NOT_EMPTY, { date: { gte: toDbDate(from), lte: toDbDate(to) } }, { NOT: { tags: { hasSome: [REVIEW_TAG, QUARTER_REVIEW_TAG] } } }] },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    select: { date: true, title: true, body: true, mood: true },
  });
  if (rows.length < 2) return { ok: false, error: "Hacen falta al menos 2 entradas en el mes." };

  // Cada entrada recortada parejo para que entren todas.
  const per = Math.max(400, Math.floor(MAX_CHARS / rows.length));
  const text = rows
    .map((e) => {
      const mood = MOODS.find((m) => m.value === e.mood)?.label;
      const body = stripFormat(e.body).replace(/\s+/g, " ").trim();
      return `## ${fromDbDate(e.date)}${e.title ? ` · ${e.title}` : ""}${mood ? ` · ánimo: ${mood}` : ""}\n${body.length > per ? `${body.slice(0, per)}…` : body}`;
    })
    .join("\n\n")
    .slice(0, MAX_CHARS + 2000);

  const prompt = `Sos un lector atento del diario personal de Facu, un uruguayo de 27 años. Leé sus entradas de este mes y devolvé SOLO un JSON con esta forma:
{"resumen": "2 o 3 oraciones sobre cómo fue el mes", "temas": [{"titulo": "2 a 4 palabras", "detalle": "1 oración concreta, con algo que él escribió"}], "animo": "1 o 2 oraciones sobre cómo estuvo su ánimo y qué parecía moverlo", "seRepite": ["cosas que aparecen varias veces: personas, preocupaciones, hábitos; frases cortas"], "pregunta": "una pregunta para que se haga, que le sirva para el mes que viene"}
Entre 3 y 5 temas y entre 2 y 4 cosas que se repiten. Escribí en español de Uruguay, tuteando con "vos" (contaste, escribiste), cálido y directo, sin frases hechas ni consejos de autoayuda. No inventes nada que no esté en las entradas.

${text}`;

  let res: Response;
  try {
    res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: MODEL, temperature: 0.4, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] }),
      signal: AbortSignal.timeout(50_000),
    });
  } catch {
    return { ok: false, error: "No se pudo conectar. Probá de nuevo en un rato." };
  }
  if (res.status === 429 || res.status === 413) return { ok: false, error: "El mes es largo para el plan gratis: probá de nuevo en un minuto." };
  if (!res.ok) return { ok: false, error: `La lectura falló (${res.status}).` };
  const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
  let parsed: Partial<MonthReading> = {};
  try {
    parsed = JSON.parse(data?.choices?.[0]?.message?.content ?? "{}");
  } catch {
    return { ok: false, error: "La respuesta vino rota. Probá de nuevo." };
  }
  const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 600) : "");
  const reading: MonthReading = {
    resumen: str(parsed.resumen),
    temas: (Array.isArray(parsed.temas) ? parsed.temas : [])
      .map((t) => ({ titulo: str(t?.titulo).slice(0, 60), detalle: str(t?.detalle) }))
      .filter((t) => t.titulo)
      .slice(0, 5),
    animo: str(parsed.animo),
    seRepite: (Array.isArray(parsed.seRepite) ? parsed.seRepite : []).map(str).filter(Boolean).slice(0, 4),
    pregunta: str(parsed.pregunta),
    entradas: rows.length,
    hecha: new Date().toISOString(),
  };
  if (!reading.resumen) return { ok: false, error: "La lectura vino vacía. Probá de nuevo." };
  await prisma.appSetting.upsert({ where: { key: KEY(month) }, create: { key: KEY(month), value: JSON.stringify(reading) }, update: { value: JSON.stringify(reading) } });
  return { ok: true, reading };
}
