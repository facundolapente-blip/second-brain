"use client";

import { useState } from "react";
import { ArrowsClockwise, Sparkle } from "@phosphor-icons/react";
import { TintedCard } from "@/components/tinted-card";
import { useSafeTransition } from "@/components/safe-action";
import { notifyError } from "@/components/undo-toast";
import { readMonth } from "@/lib/offline/journal";
import type { MonthReading } from "@/lib/journal-reading";

/** "Lectura del mes": la IA lee las entradas del mes (Groq) y arma temas, ánimo y lo que se repite. */
export function ReadingCard({ month, monthName, initial, entries, ready }: { month: string; monthName: string; initial: MonthReading | null; entries: number; ready: boolean }) {
  const [reading, setReading] = useState(initial);
  const [pending, start] = useSafeTransition();
  const run = () =>
    start(async () => {
      const r = await readMonth(month);
      if (r.ok) setReading(r.reading);
      else notifyError(r.error);
    });
  const enough = entries >= 2;
  return (
    <TintedCard
      icon={Sparkle}
      title="Lectura del mes"
      meta={reading ? `${monthName} · ${reading.entradas} entradas leídas` : monthName}
      className="lg:col-span-12"
      action={
        reading && ready ? (
          <button type="button" onClick={run} disabled={pending} className="tcard-pill inline-flex items-center gap-1.5">
            <ArrowsClockwise size={14} aria-hidden className={pending ? "motion-safe:animate-spin" : undefined} />
            {pending ? "Leyendo…" : "Volver a leer"}
          </button>
        ) : undefined
      }
    >
      {!reading ? (
        <div className="grid justify-items-start gap-3">
          <p className="max-w-[60ch] text-[14.5px] leading-relaxed text-muted">
            {!ready
              ? "Falta configurar la clave de la IA en el servidor."
              : enough
                ? "Lee lo que escribiste este mes y te arma los temas, cómo estuvo tu ánimo y lo que se repite. Tus entradas se mandan a la IA (Groq) solo cuando tocás el botón."
                : "Hacen falta al menos 2 entradas en el mes para leerlo."}
          </p>
          {ready && enough && (
            <button type="button" onClick={run} disabled={pending} className="press inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[14px] font-medium text-on-ink disabled:opacity-60">
              <Sparkle size={16} weight="fill" aria-hidden className={pending ? "motion-safe:animate-pulse" : undefined} />
              {pending ? "Leyendo el mes…" : "Leer el mes"}
            </button>
          )}
        </div>
      ) : (
        <div className={pending ? "grid gap-5 opacity-55 transition-opacity" : "grid gap-5"}>
          <p className="max-w-[70ch] text-[16px] leading-relaxed text-fg">{reading.resumen}</p>
          {reading.temas.length > 0 && (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {reading.temas.map((t, i) => (
                <div key={i} className="grid content-start gap-1 rounded-2xl bg-surface-2 p-4">
                  <b className="text-[14.5px] font-semibold">{t.titulo}</b>
                  <span className="text-[13.5px] leading-relaxed text-muted">{t.detalle}</span>
                </div>
              ))}
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            {reading.animo && (
              <div className="grid gap-1">
                <span className="kicker">Tu ánimo</span>
                <p className="text-[14.5px] leading-relaxed">{reading.animo}</p>
              </div>
            )}
            {reading.seRepite.length > 0 && (
              <div className="grid gap-1">
                <span className="kicker">Lo que se repite</span>
                <ul className="grid list-disc gap-0.5 pl-5 text-[14.5px] leading-relaxed">
                  {reading.seRepite.map((x, i) => (
                    <li key={i}>{x}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {reading.pregunta && (
            <p className="rounded-2xl border-l-[3px] border-[var(--head-chip)] bg-[var(--head-bg)] px-4 py-3 text-[15px] leading-relaxed">
              <span className="kicker block pb-1 text-[var(--head-fg)]!">Para el mes que viene</span>
              {reading.pregunta}
            </p>
          )}
        </div>
      )}
    </TintedCard>
  );
}
