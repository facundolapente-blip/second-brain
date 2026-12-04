import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BOT_REPLY_PREFIX, handleBotMessage, handleReplyCommand } from "@/lib/bot/bot";
import { isSkipMessage, SKIP_REPLY } from "@/lib/bot/parse";
import { saveMediaNote, saveTextNote, type IncomingMedia } from "@/lib/bot/notes";
import { AUDIO_MAX, transcribe, transcriptionReady } from "@/lib/transcribe";
import { FILE_MAX_BYTES } from "@/lib/photos";

export const dynamic = "force-dynamic";
// Un audio largo se baja y se transcribe antes de contestar.
export const maxDuration = 60;

/**
 * Webhook del bot de WhatsApp (API de WhatsApp Cloud de Meta). No pasa por la sesión (ver
 * `proxy.ts`): se protege solo.
 * - GET: Meta verifica el webhook con `hub.verify_token` (= `WHATSAPP_VERIFY_TOKEN`) y espera
 *   de vuelta `hub.challenge`.
 * - POST: cada mensaje llega firmado con `X-Hub-Signature-256` (HMAC SHA-256 del cuerpo con
 *   `WHATSAPP_APP_SECRET`); solo se atiende el número de Facu (`WHATSAPP_ALLOWED_NUMBER`).
 *   Cualquier otra cosa recibe un 200 vacío y no se hace nada. Siempre 200: si no, Meta reintenta.
 * Responde con la Graph API (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`), en texto plano.
 */

const GRAPH = "https://graph.facebook.com/v21.0";
const OK = () => new Response(null, { status: 200 });

/** Comparación de tiempo constante (con hash, así los largos distintos no se notan). */
function same(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const digits = (s: string) => s.replace(/\D/g, "");

/** Con un token que empieza con "test" (pruebas locales) no se llama a Meta: se loguea. */
const isTestToken = (token: string) => token.startsWith("test") && process.env.NODE_ENV !== "production";

export async function GET(req: Request) {
  const verify = process.env.WHATSAPP_VERIFY_TOKEN;
  const url = new URL(req.url);
  if (verify && url.searchParams.get("hub.mode") === "subscribe" && same(url.searchParams.get("hub.verify_token"), verify)) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain" } });
  }
  return new Response(null, { status: 403 });
}

/**
 * `origin` = id del mensaje de Facu al que se contesta: se anota qué respuesta del bot
 * corresponde a qué mensaje, así responderle al bot con un comando ("JJ", "TT"…) mueve
 * la nota de ese mensaje igual que responderle al propio (`handleReplyCommand`).
 */
async function send(to: string, text: string, origin?: string | null) {
  const token = process.env.WHATSAPP_TOKEN!;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID!;
  const body = { messaging_product: "whatsapp", to, type: "text", text: { body: text.slice(0, 4000), preview_url: false } };
  if (isTestToken(token)) {
    console.log("[whatsapp] respuesta simulada:", JSON.stringify(body));
    return;
  }
  await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
    .then(async (r) => {
      if (!r.ok) return console.error("[whatsapp] Meta respondió", r.status, (await r.text()).slice(0, 300));
      if (!origin) return;
      const out = ((await r.json().catch(() => null)) as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
      if (typeof out === "string" && out)
        await prisma.actionReceipt
          .create({ data: { id: `${BOT_REPLY_PREFIX}${out.slice(0, 120)}`, name: "whatsapp-respuesta", result: { origin } } })
          .catch(() => {});
    })
    .catch((e) => console.error("[whatsapp] no se pudo responder:", e instanceof Error ? e.message : e));
}

/** Responde. En las pruebas locales la respuesta vuelve también en el cuerpo, para verla con curl. */
async function reply(to: string, text: string, origin?: string | null) {
  await send(to, text, origin);
  return isTestToken(process.env.WHATSAPP_TOKEN ?? "") ? Response.json({ reply: text }) : OK();
}

type MediaPart = { id?: unknown; mime_type?: unknown; caption?: unknown; filename?: unknown };
type Incoming = {
  id?: unknown;
  from?: unknown;
  type?: unknown;
  text?: { body?: unknown };
  image?: MediaPart;
  document?: MediaPart;
  video?: MediaPart;
  audio?: MediaPart;
  /** Si es una respuesta a otro mensaje: el id del citado. */
  context?: { id?: unknown };
};

const MEDIA_KINDS = ["image", "document", "video", "audio"] as const;
const IMAGE_MAX = 8 * 1024 * 1024;

/**
 * Baja un archivo de WhatsApp (dos pasos: la URL del archivo y después el archivo, los dos
 * con el token). Fotos hasta 8 MB; audios hasta lo que acepta la transcripción.
 */
async function downloadMedia(mediaId: string, mime: string, kind: "image" | "audio" | "file", name = "archivo"): Promise<File | null> {
  const token = process.env.WHATSAPP_TOKEN!;
  if (isTestToken(token)) return null;
  const max = kind === "image" ? IMAGE_MAX : kind === "file" ? FILE_MAX_BYTES : AUDIO_MAX;
  try {
    const info = await fetch(`${GRAPH}/${encodeURIComponent(mediaId)}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8_000),
    }).then((r) => (r.ok ? (r.json() as Promise<{ url?: string; mime_type?: string; file_size?: number }>) : null));
    if (!info?.url || (info.file_size ?? 0) > max) return null;
    const res = await fetch(info.url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > max) return null;
    const type = (info.mime_type || mime || (kind === "image" ? "image/jpeg" : kind === "file" ? "application/octet-stream" : "audio/ogg")).split(";")[0].trim();
    if (kind === "file") return new File([buf], name, { type });
    const ext =
      kind === "image"
        ? type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg"
        : ({ "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "m4a", "audio/amr": "amr", "audio/wav": "wav", "audio/webm": "webm" } as Record<string, string>)[type] ?? "ogg";
    return new File([buf], `whatsapp.${ext}`, { type });
  } catch (e) {
    console.error(`[whatsapp] no se pudo bajar ${kind === "image" ? "la foto" : "el audio"}:`, e instanceof Error ? e.message : e);
    return null;
  }
}

/** Nombre para un archivo que llega sin nombre (los videos y audios no lo traen). */
function fallbackName(kind: string, mime: string | null): string {
  const ext = (mime ?? "").split("/")[1]?.split(";")[0]?.replace("quicktime", "mov").replace("mpeg", "mp3") || "bin";
  const what = kind === "video" ? "Video" : kind === "audio" ? "Audio" : "Archivo";
  return `${what} de WhatsApp.${ext}`;
}

/** Un audio → su texto en Notas (como si lo hubiera escrito). Null si no se pudo transcribir. */
async function saveAudioNote(part: MediaPart, msgId: string | null): Promise<string | null> {
  if (!transcriptionReady() || typeof part.id !== "string" || !part.id) return null;
  const file = await downloadMedia(part.id, typeof part.mime_type === "string" ? part.mime_type : "audio/ogg", "audio");
  if (!file) return null;
  const text = await transcribe(file);
  if (!text) return null;
  const saved = await saveTextNote(text, msgId, { audio: true });
  const shown = text.length > 600 ? `${text.slice(0, 599).trimEnd()}…` : text;
  return `${saved}\n\n"${shown}"`;
}

type Payload = { entry?: { changes?: { value?: { messages?: Incoming[] } }[] }[] };

export async function POST(req: Request) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !process.env.WHATSAPP_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) return OK();

  const raw = await req.text().catch(() => "");
  if (raw.length > 200_000) return OK();
  const expected = "sha256=" + createHmac("sha256", secret).update(raw, "utf8").digest("hex");
  if (!same(req.headers.get("x-hub-signature-256"), expected)) return OK();

  let payload: Payload;
  try {
    payload = JSON.parse(raw) as Payload;
  } catch {
    return OK();
  }
  // Solo mensajes entrantes (los avisos de "entregado"/"leído" llegan como statuses y se ignoran).
  const msg = payload?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (!msg || typeof msg.from !== "string") return OK();
  const from = digits(msg.from);

  const allowed = digits(process.env.WHATSAPP_ALLOWED_NUMBER ?? "");
  if (!allowed) {
    // Solo para la puesta en marcha: con la firma buena y sin número configurado.
    return reply(from, `Tu número es ${from}: cargalo en WHATSAPP_ALLOWED_NUMBER`);
  }
  if (from !== allowed) return OK();

  const text = msg.type === "text" && typeof msg.text?.body === "string" ? msg.text.body : "";
  const mediaKind = MEDIA_KINDS.find((k) => msg.type === k);
  if (!text && !mediaKind) return reply(from, "Eso no lo puedo guardar todavía (stickers, ubicaciones, contactos). Mandá texto, links o fotos.");

  // Meta puede mandar el mismo mensaje dos veces: un recibo por id evita cargar el gasto repetido.
  if (typeof msg.id === "string" && msg.id) {
    try {
      await prisma.actionReceipt.create({ data: { id: `wa-${msg.id.slice(0, 120)}`, name: "whatsapp" } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return OK();
      throw e;
    }
  }

  const msgId = typeof msg.id === "string" && msg.id ? msg.id.slice(0, 120) : null;
  const quotedId = typeof msg.context?.id === "string" && msg.context.id ? msg.context.id : null;
  let answer: string;
  try {
    const caption = mediaKind ? msg[mediaKind]?.caption : null;
    // Una foto o un archivo con "NO" adelante en el texto tampoco se guarda.
    // Respondiendo a un mensaje propio con un comando: lo que guardó se pasa adonde diga.
    const asReply = text && quotedId ? await handleReplyCommand(text, quotedId) : null;
    // Un audio se transcribe y se guarda como texto (si no se puede, queda anotado en Archivos).
    const heard = !asReply && mediaKind === "audio" ? await saveAudioNote(msg.audio ?? {}, msgId) : null;
    if (asReply) answer = asReply;
    else if (heard) answer = heard;
    else if (mediaKind && isSkipMessage(typeof caption === "string" ? caption : null)) answer = SKIP_REPLY;
    else if (mediaKind) {
      // Fotos, documentos, videos y audios sin transcribir van a Notas → Archivos con el archivo.
      const part = msg[mediaKind] ?? {};
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      const media: IncomingMedia = {
        kind: mediaKind,
        caption: str(part.caption),
        filename: str(part.filename),
        file: !str(part.id)
          ? null
          : mediaKind === "image"
            ? await downloadMedia(str(part.id)!, str(part.mime_type) ?? "image/jpeg", "image")
            : await downloadMedia(str(part.id)!, str(part.mime_type) ?? "", "file", str(part.filename) ?? fallbackName(mediaKind, str(part.mime_type))),
      };
      answer = await saveMediaNote(media, msgId);
    } else answer = await handleBotMessage(text, msgId);
  } catch (e) {
    console.error("[whatsapp]", e);
    answer = "Algo falló. Fijate en la app si quedó guardado antes de mandarlo de nuevo.";
  }
  return reply(from, answer, msgId);
}
