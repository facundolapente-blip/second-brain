"use client";

import { MenuButton } from "@/components/shell";
import { formatLong } from "@/lib/dates";
import type { Dashboard } from "@/lib/dashboard";
import { greeting } from "@/lib/journal-logic";
import { NIGHT_HOUR } from "@/lib/ritual-logic";

/**
 * Ritual matutino (diseño 3 "Tablero del día", 2026-11-14): la fila de arriba de Inicio.
 * A la izquierda el saludo y "¿Cómo estás?" (el check-in, que reemplazó a la misión del día);
 * a la derecha "Plan de hoy" (con la prioridad del día adentro desde el 2026-12-10) y el resto.
 */
export function RitualRow({
  d,
  checkin,
  capture,
  plan,
  habits,
  aside,
  summary,
  links,
}: {
  d: Dashboard;
  /** La tarjeta "¿Cómo estás?" (va debajo del saludo, siempre en el mismo lugar del árbol). */
  checkin: React.ReactNode;
  /** "Anotar rápido" (arriba de Plan de hoy). */
  capture: React.ReactNode;
  /** "Plan de hoy" (va a la derecha, debajo de la tarea prioritaria; pedido de Facu 2026-11-14). */
  plan: React.ReactNode;
  /** La tarjeta de Notas (izquierda, al final; se estira y se llena con las notas que entran). */
  habits: React.ReactNode;
  /** Lo que sigue en la columna derecha de la compu, debajo de Plan de hoy. */
  aside: React.ReactNode;
  /** La frase del resumen de siempre ("Llevás 2 de 6 hábitos…"). */
  summary: React.ReactNode;
  /** Las píldoras Revisión semanal / Análisis. */
  links: React.ReactNode;
}) {
  // Desde las 19 h ya es "Buenas noches" (la pregunta de la noche arranca ahí).
  const title = `${d.hour >= NIGHT_HOUR ? "Buenas noches" : greeting(d.hour)}, Facu`;

  // Mismo árbol en todos los estados (saludo y "¿Cómo estás?" a la izquierda, siempre en el
  // mismo lugar): cambiar de estado no vuelve a montar el check-in ni pierde lo que se guarda.
  return (
    <section aria-label="Ritual de la mañana" className="max-lg:contents lg:col-span-12 lg:grid lg:grid-cols-12 lg:items-stretch lg:gap-5">
      {/* Dos columnas en la compu; las dos terminan con una tarjeta que se estira (Notas a la
          izquierda, que se llena con las notas que entran, y Plan de hoy a la derecha), así no
          queda un hueco al lado de la más corta (pedido de Facu, 2026-11-15). En el celular la
          sección y las columnas se disuelven (`contents`) y cada pieza va a la grilla de Inicio
          con su `order`: saludo, ¿Cómo estás?, tarea prioritaria y Plan de hoy arriba (order 1);
          Notas en su lugar de siempre (order 9). */}
      <div className="min-w-0 max-lg:contents lg:col-span-7 lg:flex lg:flex-col lg:gap-5">
        <div
          className="ini-greeting flex min-w-0 flex-col gap-1.5 max-lg:order-1 lg:gap-2 lg:px-1 lg:pt-1.5"
          data-momento={d.hour < 12 ? "manana" : d.hour < NIGHT_HOUR ? "tarde" : "noche"}
        >
          <div className="flex items-center gap-2 max-lg:-ml-0.5">
            <MenuButton />
            <p className="kicker truncate">{formatLong(d.today)}</p>
          </div>
          <h1 className="display text-[32px] leading-[1.02] font-[750] tracking-[-0.04em] lg:text-[36px] xl:text-[44px]">{title}</h1>
          <p className="max-w-[34rem] text-[15px] leading-normal text-pretty text-muted lg:text-[16px]">
            {summary}
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5 lg:mt-2">{links}</div>
        </div>
        <div className="min-w-0 max-lg:order-1 lg:contents">{checkin}</div>
        <div className="min-w-0 max-lg:order-4 lg:contents">{habits}</div>
      </div>
      <div className="min-w-0 max-lg:contents lg:col-span-5 lg:flex lg:flex-col lg:gap-5">
        <div className="min-w-0 max-lg:order-1 lg:contents">{capture}</div>
        <div className="min-w-0 max-lg:order-1 lg:contents">{plan}</div>
        {aside}
      </div>
    </section>
  );
}
