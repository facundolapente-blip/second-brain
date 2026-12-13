"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, Lightning } from "@phosphor-icons/react";
import { TintedCard } from "@/components/tinted-card";
import { useSafeTransition } from "@/components/safe-action";
import { notifyError } from "@/components/undo-toast";
import { haptic } from "@/components/haptics";
import { cx } from "@/components/ui";
import { captureQuick } from "@/lib/offline/capture";
import type { CaptureKind } from "@/lib/capture-actions";

const KINDS: { id: CaptureKind; label: string; hint: string }[] = [
  { id: "gasto", label: "Gasto", hint: "350 almuerzo itau" },
  { id: "tarea", label: "Tarea", hint: "Llamar al contador viernes p3" },
  { id: "nota", label: "Nota", hint: "Una idea, un link, un dato" },
  { id: "journal", label: "Journal", hint: "Algo que pasó hoy" },
];

/** Si empieza con un monto, es un gasto; si no, se queda en lo que elegiste. */
function guess(text: string): CaptureKind | null {
  return /^\s*(?:[+-]|\$|usd\s*)?\d/i.test(text) ? "gasto" : null;
}

/** "Anotar rápido": una línea a Gastos, Tareas, Notas o el journal de hoy (como los comandos de WhatsApp). */
export function QuickCapture({ className }: { className?: string }) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<CaptureKind>("nota");
  const [picked, setPicked] = useState(false);
  const [done, setDone] = useState<{ message: string; href: string } | null>(null);
  const [pending, start] = useSafeTransition();
  const input = useRef<HTMLInputElement>(null);
  const current = picked ? kind : (guess(text) ?? kind);
  const send = () => {
    const t = text.trim();
    if (!t || pending) return;
    start(async () => {
      const r = await captureQuick(current, t);
      if ("queued" in r && r.queued) {
        setDone({ message: "Guardado en el aparato: se sube cuando vuelva la señal", href: "#" });
      } else if (!r.ok) {
        notifyError(r.error);
        return;
      } else {
        haptic("success");
        setDone({ message: r.message, href: r.href });
      }
      setText("");
      setPicked(false);
      input.current?.focus();
    });
  };
  return (
    <TintedCard tone="inicio" icon={Lightning} title="Anotar rápido" meta="Gasto, tarea, nota o journal" className={className}>
      <div className="grid gap-2.5">
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Adónde va">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              role="radio"
              aria-checked={current === k.id}
              onClick={() => {
                setKind(k.id);
                setPicked(true);
                input.current?.focus();
              }}
              className={cx(
                "press inline-flex h-8 items-center rounded-full px-3 text-[13px] font-medium transition-colors",
                current === k.id ? "bg-ink text-on-ink" : "border border-line-strong text-fg/80 hover:bg-surface-2",
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          className="flex items-center gap-2 rounded-full border border-line-strong bg-surface py-1 pr-1 pl-4 focus-within:border-[var(--head-fg)]"
        >
          <input
            ref={input}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setDone(null);
            }}
            placeholder={KINDS.find((k) => k.id === current)!.hint}
            aria-label="Qué anotar"
            enterKeyHint="send"
            spellCheck
            lang="es"
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[16px] outline-none placeholder:text-faint pointer-fine:text-[15px]"
          />
          <button
            type="submit"
            disabled={!text.trim() || pending}
            aria-label="Guardar"
            className="press inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink disabled:opacity-40"
          >
            <ArrowUp size={17} weight="bold" className={pending ? "motion-safe:animate-pulse" : undefined} />
          </button>
        </form>
        {done && (
          <p className="reveal text-[13px] text-muted" role="status">
            ✓ {done.message}
            {done.href !== "#" && (
              <>
                {" · "}
                <Link href={done.href} className="font-medium text-fg underline underline-offset-4">
                  Ver
                </Link>
              </>
            )}
          </p>
        )}
      </div>
    </TintedCard>
  );
}
