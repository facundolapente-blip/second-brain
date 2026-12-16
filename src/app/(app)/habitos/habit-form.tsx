"use client";

import { safeForm, useSafeTransition } from "@/components/safe-action";
import { forwardRef, useActionState, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import { Flag } from "@phosphor-icons/react";
import { saveHabit, startNewTrack } from "@/lib/offline/habit";
import { notifyInfo } from "@/components/undo-toast";
import { WEEKDAY_SHORT, type Frequency, type LogMap } from "@/lib/habit-logic";
import { HabitAvatar } from "@/lib/habit-icons";
import { tone } from "@/lib/palette";
import type { CategoryDTO, HabitDTO } from "@/lib/habits";
import { Button, ConfirmButton, cx, Field, Input, inputClass, Segmented, Sheet, type SheetHandle } from "@/components/ui";
import { daysText, LADDER_DEFAULT_WEEKS, planSteps, planTarget, replanLadder, stepConfig, stepTitle, type Ladder, type LadderStep } from "@/lib/habit-ladder";
import { ladderEditChanged, ladderEditOf, LadderEditSection, LadderPlanner, type LadderEdit } from "./ladder";
import { draftsOf, newPartDraft, PartsEditor, partsPayload, type PartDraft } from "./parts";

/** `hasHistory`: si el hábito ya tiene marcas (cambiar la meta ofrece empezar una pista nueva). */
export type HabitFormHandle = { create: () => void; edit: (h: HabitDTO, hasHistory?: boolean) => void };

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export type Draft = {
  id?: string;
  name: string;
  description: string;
  isQuit: boolean;
  categoryId: string;
  frequency: Frequency;
  weekdays: number[];
  timesPerWeek: number;
  weekStart: number;
  kind: "check" | "count" | "parts";
  target: number;
  unit: string;
  priority: number;
  startDate: string;
  /** Ya está en construcción: en vez de "¿Lo querés construir de a poco?" va su plan. */
  inLadder?: boolean;
  ladder?: Ladder | null;
  /** Por partes: las partes como se editan. */
  parts?: PartDraft[];
};

function emptyDraft(today: string): Draft {
  return {
    name: "",
    description: "",
    isQuit: false,
    categoryId: "",
    frequency: "daily",
    weekdays: [],
    timesPerWeek: 3,
    weekStart: 1,
    kind: "check",
    target: 1,
    unit: "",
    priority: 1,
    startDate: today,
  };
}

/** ¿Tiene marcas en la pista actual? (Para ofrecer una pista nueva al cambiar la meta.) */
export function hasMarks(logs: LogMap | undefined, startDate: string) {
  return Object.entries(logs ?? {}).some(([d, l]) => d >= startDate && l.s !== "none");
}

export function fromHabit(h: HabitDTO): Draft {
  return {
    id: h.id,
    name: h.name,
    description: h.description ?? "",
    isQuit: h.isQuit,
    categoryId: h.categoryId ?? "",
    frequency: h.frequency,
    weekdays: h.weekdays,
    timesPerWeek: h.timesPerWeek,
    weekStart: h.weekStart,
    kind: h.parts?.length ? "parts" : h.target > 1 || h.unit ? "count" : "check",
    target: h.target,
    unit: h.unit ?? "",
    priority: h.priority,
    startDate: h.startDate,
    inLadder: !!h.ladder,
    ladder: h.ladder,
    parts: draftsOf(h.parts),
  };
}

export const HabitForm = forwardRef<HabitFormHandle, { categories: CategoryDTO[]; today: string }>(
  function HabitForm({ categories, today }, ref) {
    const sheet = useRef<SheetHandle>(null);
    const [initial, setInitial] = useState<Draft>(() => emptyDraft(today));
    const [formKey, setFormKey] = useState(0);
    const [hasHistory, setHasHistory] = useState(false);

    useImperativeHandle(ref, () => ({
      create() {
        setInitial(emptyDraft(today));
        setHasHistory(false);
        setFormKey((k) => k + 1);
        sheet.current?.open();
      },
      edit(h, history = true) {
        setInitial(fromHabit(h));
        setHasHistory(history);
        setFormKey((k) => k + 1);
        sheet.current?.open();
      },
    }));

    return (
      <Sheet ref={sheet} title={initial.id ? "Editar hábito" : "Nuevo hábito"}>
        <HabitFormBody
          key={formKey}
          initial={initial}
          categories={categories}
          today={today}
          hasHistory={hasHistory}
          onSaved={() => sheet.current?.close()}
        />
      </Sheet>
    );
  },
);

/** El formulario en sí: va dentro de la hoja o directo en la pestaña Editar. */
export function HabitFormBody({
  initial,
  categories,
  today,
  hasHistory = false,
  onSaved,
  showReset = true,
}: {
  initial: Draft;
  categories: CategoryDTO[];
  today: string;
  /** El hábito ya tiene marcas en la pista actual. */
  hasHistory?: boolean;
  onSaved?: () => void;
  /** "Reiniciar" arriba de Guardar (en el detalle ya está la tarjeta Pistas). */
  showReset?: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [state, action, pending] = useActionState(safeForm(saveHabit), null);

  // Solo cuando llega una respuesta nueva, no cada vez que cambia onSaved.
  const notifySaved = useEffectEvent(() => onSaved?.());
  useEffect(() => {
    if (state?.ok) notifySaved();
  }, [state]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  // "De a poco": de cuántos días por semana a cuántos. Hasta que se toque, se llega a lo
  // que pide el hábito (sigue a la frecuencia de arriba).
  const isNew = !draft.id;
  const [mode, setMode] = useState<"full" | "ladder">("full");
  const [pickedFrom, setFrom] = useState(1);
  const [pickedTo, setTo] = useState<number | null>(null);
  const [planWeeks, setPlanWeeks] = useState(LADDER_DEFAULT_WEEKS);
  const [neverTwice, setNeverTwice] = useState(true);
  const planTo = pickedTo ?? planTarget(draft);
  const planFrom = Math.min(pickedFrom, planTo - 1);
  const canLadder = isNew || !draft.inLadder;
  const ladderMode = canLadder && mode === "ladder";
  // Ya en construcción: cambiar hasta dónde llegar y cada cuántas semanas subir, o sacarla.
  const editLadder = !isNew && draft.inLadder && draft.ladder ? draft.ladder : null;
  const [ladderEdit, setLadderEdit] = useState<LadderEdit | null>(() => (editLadder ? ladderEditOf(editLadder) : null));
  const [endingLadder, setEndingLadder] = useState(false);
  // El paso con el que queda la construcción (empezarla o cambiarle el plan): también
  // cambia cuándo toca el hábito (`stepConfig`), así que entra en la pregunta de la pista.
  const ladderStep: LadderStep | null = ladderMode
    ? planSteps(planFrom, planTo, planWeeks)[0]
    : editLadder && ladderEdit && !endingLadder && ladderEditChanged(editLadder, ladderEdit)
      ? (() => {
          const l = replanLadder(editLadder, ladderEdit, today);
          return l.steps[l.current];
        })()
      : null;
  const final = withStep(draft, ladderStep);
  const manualChange = rulesDiffer(initial, draft);
  // Cambiar cuándo toca o la meta reescribiría cómo se leen los días ya marcados
  // (un "hecho" pasaría a "a medias"): antes de guardar se elige desde cuándo vale.
  const askTrack = !!draft.id && hasHistory && initial.startDate < today && rulesDiffer(initial, final);

  return (
    <form action={action} className="grid gap-5">
      {draft.id && <input type="hidden" name="id" value={draft.id} />}
      {draft.kind === "parts" && <input type="hidden" name="parts" value={partsPayload(draft.parts ?? [])} />}
      {ladderMode && <input type="hidden" name="ladder" value={JSON.stringify({ goal: stepTitle(planTo), steps: planSteps(planFrom, planTo, planWeeks) })} />}
      {(isNew || ladderMode) && <input type="hidden" name="neverTwice" value={ladderMode && neverTwice ? "1" : "0"} />}

      <Field label="Nombre">
        <Input
          name="name"
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          placeholder="Leer, meditar, no fumar..."
          autoFocus={!draft.id}
          required
          maxLength={80}
        />
      </Field>

      <div className="grid gap-1.5">
        <span className="kicker">Categoría</span>
        <input type="hidden" name="categoryId" value={draft.categoryId} />
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => {
            const active = draft.categoryId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => set("categoryId", active ? "" : c.id)}
                style={tone(c.color)}
                className={cx(
                  "inline-flex h-9 items-center gap-2 rounded-[4px] border pr-3 pl-1 text-[13px] transition-colors",
                  active ? "border-tone-solid bg-tone font-medium text-tone-fg" : "border-line text-muted hover:bg-surface-2",
                )}
              >
                <HabitAvatar icon={c.icon} color={c.color} size={26} />
                {c.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-2">
        <span className="kicker">Frecuencia</span>
        <Segmented
          name="frequency"
          value={draft.frequency}
          onChange={(v) => set("frequency", v)}
          options={[
            { value: "daily", label: "Todos los días" },
            { value: "weekdays", label: "Días" },
            { value: "weekly", label: "Por semana" },
          ]}
        />
        {draft.frequency === "weekdays" && (
          <div className="reveal grid grid-cols-7 gap-1.5 pt-1">
            {WEEK_ORDER.map((d) => {
              const on = draft.weekdays.includes(d);
              return (
                <label
                  key={d}
                  className={cx(
                    "flex aspect-square cursor-pointer items-center justify-center rounded-full border text-[12px] font-medium transition-colors select-none",
                    on ? "border-accent bg-accent-soft text-accent-fg" : "border-line text-muted hover:bg-surface-2",
                  )}
                >
                  <input
                    type="checkbox"
                    name="weekdays"
                    value={d}
                    checked={on}
                    onChange={() =>
                      set("weekdays", on ? draft.weekdays.filter((x) => x !== d) : [...draft.weekdays, d])
                    }
                    className="sr-only"
                  />
                  {WEEKDAY_SHORT[d]}
                </label>
              );
            })}
          </div>
        )}
        {draft.frequency === "weekly" && (
          <div className="reveal flex items-center gap-3 pt-1">
            <Stepper
              name="timesPerWeek"
              value={draft.timesPerWeek}
              min={1}
              max={7}
              onChange={(v) => set("timesPerWeek", v)}
            />
            <span className="text-sm text-muted">{draft.timesPerWeek === 1 ? "vez" : "veces"} por semana</span>
          </div>
        )}
        {/* Va siempre, con lo que tenía el hábito: sin esto, al guardar un diario las veces
            por semana pasaban a 1. */}
        {draft.frequency !== "weekly" && <input type="hidden" name="timesPerWeek" value={draft.timesPerWeek} />}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-1">
          <span className="text-[13px] text-muted">La semana empieza el</span>
          <Segmented
            name="weekStart"
            value={String(draft.weekStart) as "1" | "0"}
            onChange={(v) => set("weekStart", Number(v))}
            options={[
              { value: "1", label: "Lunes" },
              { value: "0", label: "Domingo" },
            ]}
          />
        </div>
      </div>

      <div className="grid gap-2">
        <span className="kicker">Cómo se mide</span>
        <Segmented
          name="kind"
          value={draft.kind}
          onChange={(v) => {
            set("kind", v);
            // Al pasar a "Por partes" sin ninguna, arranca con una vacía.
            if (v === "parts" && !draft.parts?.length) set("parts", [newPartDraft()]);
          }}
          options={[
            { value: "check", label: "Sí o no" },
            { value: "count", label: "Cantidad" },
            { value: "parts", label: "Por partes" },
          ]}
        />
        {draft.kind === "count" && (
          <div className="reveal grid grid-cols-[auto_1fr] items-center gap-3 pt-1">
            <Stepper name="target" value={draft.target} min={1} max={100000} onChange={(v) => set("target", v)} />
            <Input
              name="unit"
              value={draft.unit}
              onChange={(e) => set("unit", e.target.value)}
              placeholder="Unidad (frutas, páginas, vasos)"
              aria-label="Unidad"
              maxLength={30}
            />
          </div>
        )}
        {draft.kind === "parts" && (
          <div className="pt-1">
            <PartsEditor drafts={draft.parts ?? []} onChange={(d) => set("parts", d)} />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="grid gap-1.5">
          <span className="kicker">Prioridad</span>
          <input type="hidden" name="priority" value={draft.priority} />
          <div className="flex h-11 items-center gap-0.5">
            {[1, 2, 3, 4, 5].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => set("priority", p)}
                aria-label={`Prioridad ${p}`}
                className={cx(
                  "inline-flex h-11 w-8 items-center justify-center rounded-[4px] transition-colors",
                  p <= draft.priority ? "text-accent" : "text-faint hover:text-muted",
                )}
              >
                <Flag size={17} weight={p <= draft.priority ? "fill" : "regular"} />
              </button>
            ))}
          </div>
        </div>
        <Field label="Empieza el">
          <Input
            type="date"
            name="startDate"
            value={draft.startDate}
            onChange={(e) => set("startDate", e.target.value)}
            required
          />
        </Field>
      </div>

      <label className="flex min-h-11 items-center gap-2.5 text-[14px]">
          <input
            type="checkbox"
            name="isQuit"
            checked={draft.isQuit}
            onChange={(e) => set("isQuit", e.target.checked)}
            className="size-4 accent-[var(--accent)]"
          />
          Es para dejar algo (muestra los días limpios)
        </label>

        <Field label="Nota (opcional)">
        <textarea spellCheck lang="es"
          name="description"
          value={draft.description}
          onChange={(e) => set("description", e.target.value)}
          rows={2}
          maxLength={500}
          className={cx(inputClass, "h-auto py-2")}
          placeholder="Por qué lo hacés, cómo, cuándo..."
        />
      </Field>

      {canLadder && (
        <div className="grid gap-2">
          <span className="kicker">{isNew ? "¿Cómo querés empezar?" : "¿Lo querés construir de a poco?"}</span>
          <Segmented
            value={mode}
            onChange={(v) => setMode(v)}
            options={[
              { value: "full", label: isNew ? "Ya, completo" : "Como está" },
              { value: "ladder", label: "Construir de a poco" },
            ]}
          />
          {ladderMode && (
            <div className="reveal pt-1">
              <LadderPlanner
                name={draft.name}
                from={planFrom}
                to={planTo}
                weeks={planWeeks}
                onFrom={setFrom}
                onTo={setTo}
                onWeeks={setPlanWeeks}
                neverTwice={neverTwice}
                onNeverTwice={setNeverTwice}
              />
            </div>
          )}
        </div>
      )}

      {editLadder && (
        <LadderEditSection
          ladder={editLadder}
          edit={ladderEdit ?? { from: 1, current: 1, to: 1, weeks: LADDER_DEFAULT_WEEKS }}
          onEdit={setLadderEdit}
          today={today}
          ending={endingLadder}
          onEnding={setEndingLadder}
        />
      )}

      {showReset && draft.id && !askTrack && <ResetTrack habitId={draft.id} today={today} onDone={onSaved} />}

      {state && !state.ok && <p className="reveal text-sm text-danger">{state.error}</p>}

      {askTrack ? (
        <div role="group" aria-labelledby="pista-titulo" className="reveal grid gap-3 rounded-2xl border border-line-strong bg-surface-2 p-4">
          <div className="grid gap-1">
            <p id="pista-titulo" className="text-[14.5px] font-medium">
              {manualChange ? "Cambiaste cuándo toca o la meta." : `Con este paso pasa a ${daysText(ladderStep?.perWeek ?? 7)}.`} ¿Desde cuándo vale?
            </p>
            <p className="text-[13px] leading-relaxed text-muted">
              {manualChange
                ? <>Aplicado al historial, los días ya marcados se leen con la regla nueva (un hecho puede pasar a &quot;a medias&quot; y cambiar la racha).</>
                : "Unido a la pista actual, los días ya marcados se leen con la frecuencia nueva y la racha y el puntaje pueden cambiar."}
            </p>
          </div>
          <Button type="submit" name="desde" value="hoy" variant="accent" disabled={pending} className="h-auto min-h-11 py-2 whitespace-normal">
            <span className="grid text-center leading-tight">
              Empezar una pista nueva desde hoy
              <span className="text-[12px] font-normal opacity-75">Recomendado: el historial queda como estaba</span>
            </span>
          </Button>
          <Button type="submit" name="desde" value="siempre" variant="outline" disabled={pending}>
            {manualChange ? "Aplicar también al historial" : "Unirlo a la pista actual"}
          </Button>
        </div>
      ) : (
        <Button type="submit" variant="accent" disabled={pending} className="w-full">
          {pending ? "Guardando..." : ladderMode ? `${draft.id ? "Guardar y empezar" : "Empezar"} con ${daysText(planFrom)}` : endingLadder ? "Guardar y sacar la construcción" : draft.id ? "Guardar cambios" : "Crear hábito"}
        </Button>
      )}
    </form>
  );
}

/** Reiniciar = pista nueva: racha y puntaje desde cero, el historial queda guardado. */
function ResetTrack({ habitId, today, onDone }: { habitId: string; today: string; onDone?: () => void }) {
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useSafeTransition();
  return (
    <div className="grid gap-2">
      <span className="kicker">Reiniciar el hábito</span>
      <p className="text-[13px] leading-relaxed text-muted">
        Arranca una pista nueva: la racha y el puntaje vuelven a cero. No se borra nada; lo anterior se sigue viendo en Estadísticas.
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <input
          type="date"
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
          aria-label="Desde qué día se reinicia"
          className={cx(inputClass, "min-w-0")}
        />
        <ConfirmButton
          disabled={pending}
          className="border border-line-strong"
          confirmLabel="Tocá de nuevo para reiniciar"
          onConfirm={() => {
            setError(null);
            startTransition(async () => {
              const r = await startNewTrack(habitId, date);
              if (!r.ok) return setError(r.error);
              notifyInfo(date === today ? "Listo: el hábito arranca de cero desde hoy" : "Listo: el hábito arranca de cero en una pista nueva");
              onDone?.();
            });
          }}
        >
          Reiniciar
        </ConfirmButton>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}

/** El borrador con lo que le pone el paso de la construcción (lo mismo que hace `writeLadder`). */
function withStep(d: Draft, step: LadderStep | null): Draft {
  if (!step) return d;
  const c = stepConfig(step, { frequency: d.frequency, timesPerWeek: d.timesPerWeek, target: effectiveTarget(d), unit: d.kind === "count" ? d.unit : null, weekdays: d.weekdays });
  if (!c) return d;
  return { ...d, ...c, kind: c.target ? "count" : d.kind };
}

function effectiveTarget(d: Draft) {
  return d.kind === "count" ? d.target : 1;
}

/** ¿Cambió algo que hace leer distinto los días ya marcados? (Lo mismo que mira el servidor.) */
function rulesDiffer(a: Draft, b: Draft) {
  const days = (d: Draft) => [...d.weekdays].sort().join();
  return (
    a.frequency !== b.frequency ||
    effectiveTarget(a) !== effectiveTarget(b) ||
    (b.frequency === "weekdays" && days(a) !== days(b)) ||
    (b.frequency === "weekly" && (a.timesPerWeek !== b.timesPerWeek || a.weekStart !== b.weekStart))
  );
}

function Stepper({
  name,
  value,
  min,
  max,
  onChange,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex h-11 items-center rounded-[4px] border border-line-strong">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        className="h-full w-10 text-lg text-muted hover:text-fg"
        aria-label="Menos"
      >
        −
      </button>
      <input
        name={name}
        type="number"
        inputMode="numeric"
        value={value}
        min={min}
        max={max}
        onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))}
        className="tabular h-full w-12 bg-transparent text-center text-sm font-medium outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        className="h-full w-10 text-lg text-muted hover:text-fg"
        aria-label="Más"
      >
        +
      </button>
    </div>
  );
}
