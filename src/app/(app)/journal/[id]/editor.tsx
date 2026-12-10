"use client";

import { useNewIds } from "@/components/motion";
import { pendingActions as pendingActionsNow, usePendingActions } from "@/lib/offline/queue";
import { quiet, useSafeTransition } from "@/components/safe-action";
import { notifyDeleted } from "@/components/undo-toast";
import { useRouter } from "next/navigation";
import { PhotoStrip } from "@/components/photos";
import { useCallback, useEffect, useRef, useState } from "react";
import { CaretDown, CaretLeft, Check, DotsThreeVertical, Plus, Trash, WarningCircle, X } from "@phosphor-icons/react";
import { Button, cx, IconButton, Sheet, type SheetHandle } from "@/components/ui";
import { addDays, formatLong, formatRelative } from "@/lib/dates";
import { DatePicker } from "@/components/date-picker";
import { deleteEntry, discardIfEmpty, saveEntry, type EntryInput } from "@/lib/offline/journal";
import { isDiscardableEntry, MOODS, normalizeTag, TAGS_MAX, TITLE_MAX, wordCount } from "@/lib/journal-logic";
import type { EntryDTO } from "@/lib/journal";
import { tone } from "@/lib/palette";
import { MoodIcon, StarToggle, useWrite } from "../journal-ui";
import { journalReturn } from "../journal-nav";
import { RichBody, setSelection } from "./rich-body";
import { JOURNAL_TEMPLATES, templateBody } from "@/lib/journal-templates";

type Status = "idle" | "pending" | "saving" | "saved" | "local" | "error";

const DEBOUNCE = 900;

/**
 * Guardado automático: cada cambio sube un contador de versión y programa un
 * guardado. Los guardados van en fila (nunca dos a la vez) y siempre mandan el
 * último estado, así no se pisa nada aunque la red tarde.
 */
/** Descartes pendientes por entrada (ver el efecto de salida en `Editor`). */
const leaveTimers = new Map<string, { timer?: ReturnType<typeof setTimeout> }>();

function useAutosave(id: string, initial: EntryInput) {
  const data = useRef(initial);
  const version = useRef(0);
  const saved = useRef(0);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const retry = useRef<() => void>(() => {});

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (version.current === saved.current) return chain.current;
    chain.current = chain.current.then(async () => {
      const v = version.current;
      if (v === saved.current) return;
      setStatus("saving");
      try {
        const r = await saveEntry(id, data.current);
        if (r.ok) {
          saved.current = Math.max(saved.current, v);
          setError(null);
          // Sin señal queda guardado en este aparato y se sube después.
          setStatus(version.current === saved.current ? ("queued" in r ? "local" : "saved") : "pending");
        } else {
          setError(r.error);
          setStatus("error");
        }
      } catch {
        setError("No se pudo guardar. Reintentando…");
        setStatus("error");
        timer.current = setTimeout(() => retry.current(), 5000);
      }
    });
    return chain.current;
  }, [id]);

  useEffect(() => {
    retry.current = () => void flush();
  }, [flush]);

  const update = useCallback(
    (patch: Partial<EntryInput>) => {
      data.current = { ...data.current, ...patch };
      version.current++;
      setStatus("pending");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), DEBOUNCE);
    },
    [flush],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (version.current !== saved.current) {
        void flush();
        e.preventDefault();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", onUnload);
      // Al salir del editor por cualquier lado, lo pendiente se guarda igual.
      void flush();
    };
  }, [flush]);

  return { data, update, flush, status, error };
}

export function Editor({ entry, allTags, today }: { entry: EntryDTO; allTags: string[]; today: string }) {
  const router = useRouter();
  const [date, setDate] = useState(entry.date);
  const [title, setTitle] = useState(entry.title ?? "");
  const [body, setBody] = useState(entry.body);
  const [mood, setMood] = useState<number | null>(entry.mood);
  const [tags, setTags] = useState<string[]>(entry.tags);
  // Con fotos la entrada no está vacía aunque no tenga texto.
  const photoCount = useRef(entry.photos.length);
  const onPhotos = useCallback((n: number) => {
    photoCount.current = n;
  }, []);
  const { data, update, flush, status, error } = useAutosave(entry.id, {
    date: entry.date,
    title: entry.title ?? "",
    body: entry.body,
    mood: entry.mood,
    tags: entry.tags,
  });
  const moreSheet = useRef<SheetHandle>(null);
  const confirmSheet = useRef<SheetHandle>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // La plantilla recién puesta, sin contestar: se guarda como vacía.
  const template = useRef<string | null>(null);
  const [leaving, startLeaving] = useSafeTransition();
  const [deleting, startDelete] = useSafeTransition();
  const { write } = useWrite();

  // Si quedó texto sin subir de cuando no había señal, se retoma ese (es el más nuevo).
  const pending = usePendingActions();
  const pendingSave = pending.findLast((o) => o.name === "journal.saveEntry" && o.args[0] === entry.id);
  const [restoredFrom, setRestoredFrom] = useState<string | null>(null);
  if (pendingSave && restoredFrom === null) {
    // Ajuste de estado al dibujar (una sola vez): el texto pendiente reemplaza al del servidor.
    setRestoredFrom(pendingSave.id);
    const d = pendingSave.args[1] as Partial<EntryInput>;
    if (typeof d.title === "string") setTitle(d.title);
    if (typeof d.body === "string") setBody(d.body);
    if (d.mood !== undefined) setMood(d.mood ?? null);
    if (Array.isArray(d.tags)) setTags(d.tags);
    if (typeof d.date === "string") setDate(d.date);
  }
  // Y el autoguardado parte de ese texto (si no, el próximo guardado mandaría el viejo).
  useEffect(() => {
    if (!restoredFrom) return;
    const op = pendingActionsNow().find((o) => o.id === restoredFrom);
    if (op) update(op.args[1] as Partial<EntryInput>);
  }, [restoredFrom, update]);

  // Entrada nueva: directo a escribir.
  useEffect(() => {
    if (!entry.body && !entry.title) bodyRef.current?.focus();
  }, [entry.body, entry.title]);

  // Al salir por cualquier lado (Atrás del navegador, el menú, otro enlace), una
  // entrada vacía y sin ánimo se descarta. Con un retraso corto: el modo estricto de React
  // desmonta y vuelve a montar al abrir, y eso no es salir (el nuevo montaje lo cancela).
  // Y recién cuando terminó la fila de guardados: si no, con red lenta se borraba
  // antes de que llegara el último guardado.
  useEffect(() => {
    const id = entry.id;
    const pendingLeave = leaveTimers.get(id);
    if (pendingLeave) {
      clearTimeout(pendingLeave.timer);
      leaveTimers.delete(id);
    }
    const current = data;
    const photos = photoCount;
    return () => {
      const empty = isDiscardableEntry({ ...current.current, title: current.current.title || null }) && photos.current === 0;
      if (!empty) return;
      const job: { timer?: ReturnType<typeof setTimeout> } = {};
      job.timer = setTimeout(() => {
        void flush().then(() => {
          // Si mientras tanto se volvió a abrir esta entrada, no se descarta.
          if (leaveTimers.get(id) !== job) return;
          leaveTimers.delete(id);
          void quiet(discardIfEmpty(id));
        });
      }, 400);
      leaveTimers.set(id, job);
    };
  }, [entry.id, data, flush]);

  /** Vuelve a la lista de donde se vino (con sus filtros y posición) o a /journal si se abrió directo. */
  const leave = useCallback(() => {
    const to = journalReturn();
    if (to.back) router.back();
    else router.push(to.href);
  }, [router]);

  function goBack() {
    startLeaving(async () => {
      await flush();
      if (isDiscardableEntry({ ...data.current, title: data.current.title || null }) && photoCount.current === 0) await discardIfEmpty(entry.id);
      leave();
    });
  }

  const words = wordCount(body) + wordCount(title);

  return (
    <>
      <header className="sticky top-0 z-20 bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[42rem] items-center gap-1 border-b border-line px-2 lg:h-20 lg:px-4">
          <IconButton label="Volver a entradas" onClick={goBack} disabled={leaving} className="size-11 text-fg">
            <CaretLeft size={22} weight="bold" />
          </IconButton>

          {/* La fecha se cambia con el selector propio (Hoy, Ayer, Anteayer y un calendario):
              el del sistema en Android a veces se abría dos veces y el segundo volvía a hoy. */}
          <DatePicker
            value={date}
            today={today}
            clearable={false}
            shortcuts={[
              { label: "Hoy", date: today },
              { label: "Ayer", date: addDays(today, -1) },
              { label: "Anteayer", date: addDays(today, -2) },
            ]}
            label="Fecha de la entrada"
            className="min-w-0 shrink"
            triggerClassName="inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-[4px] px-2 text-left hover:bg-surface-2"
            onChange={(d) => {
              if (!d || d === date) return;
              setDate(d);
              update({ date: d });
              // Se guarda enseguida: si se sale apurado, la fecha nueva ya está.
              void flush();
            }}
          >
            {/* En el celular una fecha larga ("miércoles, 7 de octubre de 2025") pasa a dos renglones en vez de cortarse. */}
            <span className="display line-clamp-2 text-[19px] leading-[1.1] first-letter:uppercase min-[420px]:text-[21px]">
              {formatRelative(date, today)}
            </span>
            <CaretDown size={14} weight="bold" className="shrink-0 text-muted" />
          </DatePicker>

          <SaveStatus status={status} />
          <StarToggle id={entry.id} starred={entry.starred} />
          <IconButton label="Más opciones" onClick={() => moreSheet.current?.open()} className="size-11">
            <DotsThreeVertical size={22} weight="bold" />
          </IconButton>
        </div>
        {error && (
          <p className="mx-auto max-w-[42rem] px-5 pb-2 text-[13px] text-danger lg:px-8" role="alert">
            {error}
          </p>
        )}
      </header>

      {/* data-journal-editor: la franja de "sin conexión" no se muestra acá (journal.css): empujaba el texto. */}
      <main data-journal-editor className="mx-auto grid max-w-[42rem] gap-7 px-5 pt-5 pb-16 lg:px-8 lg:pt-10">
        <MoodPicker
          value={mood}
          onChange={(m) => {
            setMood(m);
            update({ mood: m });
          }}
        />

        <div className="grid gap-3">
          <textarea spellCheck lang="es"
            rows={1}
            value={title}
            maxLength={TITLE_MAX}
            onChange={(e) => {
              // Un título es una sola línea aunque se pegue texto con saltos.
              const v = e.target.value.replace(/\n+/g, " ");
              setTitle(v);
              update({ title: v });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                bodyRef.current?.focus();
              }
            }}
            placeholder="Título (opcional)"
            aria-label="Título"
            className="display autogrow w-full resize-none bg-transparent text-[32px] leading-[1.12] text-wrap outline-none! placeholder:text-faint lg:text-[40px]"
          />
          {!body.trim() && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Preguntas para arrancar">
              <span className="kicker mr-1">Preguntas para arrancar</span>
              {JOURNAL_TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    const { body: b, caret } = templateBody(t);
                    template.current = b;
                    setBody(b);
                    // Las preguntas solas no cuentan como escrito: se guarda vacío hasta que contestes algo.
                    requestAnimationFrame(() => {
                      const el = bodyRef.current;
                      if (!el) return;
                      el.focus();
                      setSelection(el, caret, caret);
                    });
                  }}
                  className="press inline-flex min-h-9 items-center rounded-full border border-line-strong px-3 text-[13px] font-medium text-fg/85 hover:bg-surface-2"
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          <RichBody
            ref={bodyRef}
            value={body}
            onChange={(v) => {
              setBody(v);
              update({ body: v === template.current ? "" : v });
            }}
            placeholder="Contá cómo estuvo tu día."
            label="Texto de la entrada"
            className="jr-rich prose-serif min-h-[50dvh] w-full bg-transparent text-[19px] leading-[1.75] whitespace-pre-wrap text-wrap! text-fg outline-none! lg:text-[21px]"
          />
        </div>

        <PhotoStrip photos={entry.photos} owner={{ journalEntryId: entry.id }} onCountChange={onPhotos} />

        <TagEditor
          tags={tags}
          allTags={allTags}
          onChange={(t) => {
            setTags(t);
            update({ tags: t });
          }}
        />

        <p className="kicker tabular">
          {words === 1 ? "1 palabra" : `${words.toLocaleString("es-UY")} palabras`} · {formatLong(date)}
        </p>
      </main>

      <Sheet ref={moreSheet} title="Entrada">
        <div className="grid gap-1 pb-1">
          <button
            type="button"
            onClick={() => {
              moreSheet.current?.close();
              startLeaving(async () => {
                await flush();
                write(date, true);
              });
            }}
            className="flex h-12 items-center gap-3 rounded-[4px] px-2 text-left text-[15px] hover:bg-surface-2"
          >
            <Plus size={20} className="text-muted" /> Otra entrada para este día
          </button>
          <button
            type="button"
            onClick={() => {
              moreSheet.current?.close();
              confirmSheet.current?.open();
            }}
            className="flex h-12 items-center gap-3 rounded-[4px] px-2 text-left text-[15px] text-danger hover:bg-[var(--st-fail-bg)]"
          >
            <Trash size={20} /> Borrar entrada
          </button>
        </div>
      </Sheet>

      <Sheet ref={confirmSheet} title="¿Borrar esta entrada?">
        <div className="grid gap-5">
          <p className="text-[15px] leading-relaxed text-muted">
            Se borra la entrada del {formatLong(date)} con todo lo que escribiste. Va a la papelera: se puede deshacer enseguida o recuperar desde Historial durante 30 días.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => confirmSheet.current?.close()}>
              Cancelar
            </Button>
            <Button
              className="bg-danger! text-on-accent!"
              disabled={deleting}
              onClick={() => {
                startDelete(async () => {
                  await deleteEntry(entry.id);
                  // El aviso recién cuando la entrada está en la papelera: Deshacer restaura lo último que entró.
                  notifyDeleted("Entrada borrada");
                  confirmSheet.current?.close();
                  leave();
                });
              }}
            >
              <Trash size={16} weight="bold" /> Borrar
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}

/**
 * Estado del autoguardado: una palabra chica, también en el celular. "Guardando" →
 * "Guardado" con la tilde que se dibuja, y a los 1,5 s se apaga (fundido; el lugar
 * queda, así la fecha no se reacomoda). Sin señal: "Guardado en el aparato" (queda
 * a la vista: es lo que hay que saber). Si falla, "Sin guardar" en rojo.
 */
function SaveStatus({ status }: { status: Status }) {
  const busy = status === "saving" || status === "pending";
  // Antes de escribir nada no ocupa lugar (si no, le cortaba la fecha en el celular).
  if (status === "idle") return <span aria-live="polite" className="ml-auto" />;
  return (
    <span
      aria-live="polite"
      className={cx(
        "ml-auto inline-flex shrink-0 items-center gap-1.5 px-2 font-mono text-[11px] tracking-[0.04em] uppercase",
        status === "error" ? "text-danger" : status === "local" ? "text-[var(--st-skip-fg)]" : "text-muted",
      )}
    >
      <span key={busy ? "busy" : status} className={cx("inline-flex items-center gap-1.5", status === "saved" && "jr-save-fade")}>
        {status === "error" ? (
          <WarningCircle size={14} weight="bold" aria-hidden />
        ) : busy ? (
          <span aria-hidden className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" />
        ) : (
          // La tilde se dibuja al terminar de guardar (siempre llega después de escribir, nunca al abrir).
          <Check size={13} weight="bold" aria-hidden className="check-draw" />
        )}
        {busy ? (
          "Guardando"
        ) : status === "error" ? (
          "Sin guardar"
        ) : status === "local" ? (
          // En pantallas angostas, más corto: la fecha necesita el lugar.
          <>
            <span className="max-[419px]:sr-only">Guardado en el aparato</span>
            <span aria-hidden className="min-[420px]:hidden">En el aparato</span>
          </>
        ) : (
          "Guardado"
        )}
      </span>
    </span>
  );
}

function MoodPicker({ value, onChange }: { value: number | null; onChange: (m: number | null) => void }) {
  // La cara elegida aparece con un golpe corto, solo tras tocarla (al abrir la entrada, quieta).
  const [tapped, setTapped] = useState<number | null>(null);
  return (
    <div role="radiogroup" aria-label="Ánimo del día" className="flex items-center gap-1">
      {MOODS.map((m) => {
        const on = value === m.value;
        return (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={m.label}
            title={m.label}
            onClick={() => {
              setTapped(on ? null : m.value);
              onChange(on ? null : m.value);
            }}
            style={tone(m.color)}
            className={cx(
              "inline-flex size-11 items-center justify-center rounded-full border transition-[background-color,color,transform,border-color] duration-200 active:scale-90 motion-reduce:active:scale-100",
              on ? "border-[var(--tone-solid)] bg-tone text-tone-fg" : "border-transparent text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            <span key={on ? "on" : "off"} className={cx("inline-flex", on && tapped === m.value && "mark-pop")}>
              <MoodIcon mood={m.value} size={on ? 28 : 26} weight={on ? "duotone" : "regular"} />
            </span>
          </button>
        );
      })}
      <span className="kicker ml-2">
        {value ? MOODS.find((m) => m.value === value)!.label : "Ánimo"}
      </span>
    </div>
  );
}

function TagEditor({
  tags,
  allTags,
  onChange,
}: {
  tags: string[];
  allTags: string[];
  onChange: (t: string[]) => void;
}) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const q = normalizeTag(text);
  const freshTags = useNewIds(tags);
  const suggestions = allTags.filter((t) => !tags.includes(t) && (!q || t.includes(q))).slice(0, 8);

  /** Agrega una o varias (pegadas con coma o saltos de línea) de una sola vez. */
  function add(...raws: string[]) {
    setText("");
    const next = [...tags];
    for (const raw of raws) {
      const t = normalizeTag(raw);
      if (t && !next.includes(t) && next.length < TAGS_MAX) next.push(t);
    }
    if (next.length !== tags.length) onChange(next);
  }

  return (
    <div className="grid gap-2.5 border-t border-line pt-5">
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((t) => (
          <span key={t} className={cx("inline-flex h-9 items-center gap-0.5 rounded-full border border-line-strong pr-1 pl-3 text-[13px] text-accent-fg", freshTags.has(t) && "reveal")}>
            #{t}
            <button
              type="button"
              aria-label={`Quitar ${t}`}
              onClick={() => onChange(tags.filter((x) => x !== t))}
              className="relative inline-flex size-7 items-center justify-center rounded-full text-muted before:absolute before:-inset-2 before:content-[''] hover:bg-surface-2 hover:text-fg"
            >
              <X size={12} weight="bold" />
            </button>
          </span>
        ))}
        <input
          value={text}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,\n]/.test(v)) {
              const parts = v.split(/[,\n]/);
              add(...parts.slice(0, -1));
              setText(parts.at(-1) ?? "");
            } else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text && tags.length) {
              onChange(tags.slice(0, -1));
            }
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (text.trim()) add(text);
          }}
          placeholder={tags.length ? "Otra etiqueta" : "Agregar etiqueta"}
          aria-label="Agregar etiqueta"
          enterKeyHint="done"
          autoCapitalize="none"
          className="h-11 min-w-[9rem] flex-1 bg-transparent px-1 text-[15px] outline-none! placeholder:text-faint"
        />
      </div>
      {focused && suggestions.length > 0 && (
        <div className="reveal flex flex-wrap gap-1.5">
          {suggestions.map((t) => (
            <button
              key={t}
              type="button"
              // mousedown para que no se pierda el foco antes del click
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(t)}
              className="h-9 rounded-full border border-dashed border-line-strong px-3 text-[12.5px] text-muted hover:border-solid hover:text-fg"
            >
              #{t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
