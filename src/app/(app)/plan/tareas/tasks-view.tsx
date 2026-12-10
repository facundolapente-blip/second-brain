"use client";

import { notifyTaskItem } from "@/components/notify-menu";
import { leaveThen, useNewIds, useTick } from "@/components/motion";
import { notifyDeleted, notifyError, notifyInfo } from "@/components/undo-toast";
import { haptic } from "@/components/haptics";
import { SwipeRow } from "@/components/swipe-row";
import { useHoldMenu } from "@/components/hold-menu";
import { showContextMenu } from "@/components/context-menu";
import { quiet, useSafeTransition } from "@/components/safe-action";
import { createContext, Fragment, useContext, useOptimistic, useRef, useState, useEffect } from "react";
import { ArrowDown, ArrowUp, CaretDown, Check, Plus, CalendarPlus, CopySimple, NotePencil, PencilSimple, Trash, CalendarDots, ListChecks, Timer } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { reorderTasks, saveTaskColumnOrder, saveTaskColumns, setTaskDeadline, setTaskScheduled, deleteTask, duplicateTask, renameTask, saveTask, setTaskStatus } from "@/lib/offline/plan";
import { ColumnResizers } from "@/components/column-resizers";
import { addDays, formatShort } from "@/lib/dates";
import { applyTaskView, daysLeft, isUrgent, TASKS_FOLD_COOKIE, daysLeftLabel, repeatLabel, TASK_STATUS, TASK_VIEWS, type CategoryDTO, type TaskDTO, type TaskStatus, type TaskView, TASK_COLUMNS, TASK_COLUMN_MAX, TASK_COLUMN_MIN, type TaskColumnKey, type TaskColumnWidths, TASK_COLUMN_DRAG, moveTaskColumn, TASK_DRAG, TASKS_LAYOUT_COOKIE, boardTasks, newClientId, repeatNotice, taskFromForm, moveId, nextTaskSort, sortTasksBy, type TaskSort } from "@/lib/plan-logic";
import { mergeOrder, Sortable, SortableItem } from "@/components/sortable";
import { cx } from "@/components/ui";
import { TintedCard } from "@/components/tinted-card";
import { BlockSheet, type BlockSheetHandle } from "../block-sheet";
import { CategoryTag, categoryMap, PriorityTag, StepBar } from "../plan-ui";
import { tone } from "@/lib/palette";
import { TaskSheet, type TaskSheetActions, type TaskSheetHandle } from "./task-sheet";
import { DatePicker } from "@/components/date-picker";
import { usePlanWeek } from "../plan-context";
import { ghostCard, liftImage, ringWhileMenu } from "../drag-motion";
import { TaskKanban } from "./task-kanban";
import { PillSwitch } from "@/components/pill-switch";

const LIMIT = 6;

/** Orden de los grupos de la tabla (en "Terminadas" hay uno solo). */
const GROUPS: TaskStatus[] = ["doing", "todo", "backlog", "done"];

/**
 * Agrupa por estado y, dentro de cada grupo, el orden de siempre: el arrastrado a
 * mano (desde que se arrastró una vez) o, si no, primero lo que vence antes (sin
 * deadline al final). "Terminadas" queda como viene: de la más reciente a la más vieja.
 * Con una columna elegida en el encabezado (`sort`), se ordena por ella dentro de cada grupo.
 */
function arrange(list: TaskDTO[], view: TaskView, manual = false, sort: TaskSort = null, categoryName: (id: string) => string | undefined = () => undefined): TaskDTO[] {
  const base =
    view === "done"
      ? list
      : list
          .map((t, i) => ({ t, i }))
          .sort(
            (a, b) =>
              GROUPS.indexOf(a.t.status) - GROUPS.indexOf(b.t.status) ||
              (manual ? a.t.order - b.t.order : (a.t.deadline ?? "9999").localeCompare(b.t.deadline ?? "9999")) ||
              a.i - b.i,
          )
          .map((x) => x.t);
  if (!sort) return base;
  const sorted = sortTasksBy(base, sort, categoryName);
  return GROUPS.flatMap((g) => sorted.filter((t) => t.status === g));
}

/** Tareas visibles partidas en grupos de estado, con el total del grupo en la vista. */
function groupsOf(visible: TaskDTO[], matching: TaskDTO[]) {
  return GROUPS.map((status) => ({
    status,
    tasks: visible.filter((t) => t.status === status),
    total: matching.filter((t) => t.status === status).length,
  })).filter((g) => g.tasks.length > 0);
}

/**
 * Tareas arriba de la semana, en la misma página (como el Plan Semanal de
 * Notion): vistas guardadas, tabla en la computadora y lista en el celular.
 * Muestra las primeras 6 y el resto con "Ver todas".
 */
/** Cambiar el deadline desde la fila (lo da `TasksBoard`, que lo muestra enseguida). */
const DeadlineContext = createContext<{ change: (t: TaskDTO, deadline: string | null) => void; today: string }>({ change: () => {}, today: "" });

/**
 * Tocar la fecha abre el selector propio (atajos + calendario chico; cartel en la
 * compu, hoja chica en el celular) y guarda al elegir, al instante.
 */
export function DeadlinePicker({ task, children, className }: { task: TaskDTO; children: React.ReactNode; className?: string }) {
  const { change, today } = useContext(DeadlineContext);
  return (
    <DatePicker
      value={task.deadline}
      today={today}
      onChange={(d) => change(task, d)}
      label={task.deadline ? `Deadline de ${task.title} (${formatShort(task.deadline)})` : `Ponerle deadline a ${task.title}`}
      className={className}
    >
      {children}
    </DatePicker>
  );
}

/** Vista y "Ver todas" del tablero: viven mientras la app está abierta (cambiar de semana no los pierde). */
const savedBoard: { view: TaskView; all: boolean; widths?: TaskColumnWidths; order?: TaskColumnKey[]; sort?: TaskSort } = { view: "deadline", all: false };

export function TasksBoard({
  tasks,
  categories,
  today,
  manualOrder = false,
  folded: foldedInitial = false,
  columns = {},
  columnOrder,
  layout: initialLayout = "tabla",
}: {
  tasks: TaskDTO[];
  categories: CategoryDTO[];
  today: string;
  /** Si se arrastró alguna vez, las vistas ordenables usan ese orden. */
  manualOrder?: boolean;
  /** En el celular, las tareas se pliegan en una línea de resumen. */
  folded?: boolean;
  /** Anchos de columna guardados (tabla de la compu). */
  columns?: TaskColumnWidths;
  /** Orden de las columnas guardado (se cambia arrastrando los encabezados). */
  columnOrder?: TaskColumnKey[];
  /** Tabla (la de siempre) o Tablero (columnas por estado); se recuerda con una cookie. */
  layout?: "tabla" | "tablero";
}) {
  const [folded, setFolded] = useState(foldedInitial);
  function toggleFold() {
    const next = !folded;
    setFolded(next);
    document.cookie = `${TASKS_FOLD_COOKIE}=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  }
  const open = tasks.filter((t) => t.status !== "done");
  const overdue = open.filter((t) => (daysLeft(t.deadline, today) ?? 0) < 0).length;
  // La vista y "Ver todas" sobreviven al cambio de semana (la página vuelve a montar el tablero).
  const [view, setViewState] = useState<TaskView>(() => savedBoard.view);
  const [all, setAllState] = useState(() => savedBoard.all);
  // Anchos de columna: uno solo para todas las vistas (se guardan al soltar y sobreviven al cambio de vista y de semana).
  const [widths, setWidths] = useState<TaskColumnWidths>(() => savedBoard.widths ?? columns);
  function resize(k: TaskColumnKey, w: number | null, save: boolean) {
    const next = { ...widths };
    if (w === null) delete next[k];
    else next[k] = Math.round(Math.min(TASK_COLUMN_MAX, Math.max(TASK_COLUMN_MIN, w)));
    setWidths(next);
    if (save) quiet(saveTaskColumns(next));
  }
  // Orden de las columnas: arrastrando un encabezado (se guarda al soltar).
  const [order, setOrder] = useState<TaskColumnKey[]>(() => savedBoard.order ?? columnOrder ?? TASK_COLUMNS.map((c) => c.key));
  function reorder(next: TaskColumnKey[]) {
    setOrder(next);
    quiet(saveTaskColumnOrder(next));
  }
  // Cambiar de vista: fundido corto (solo después de tocar, no al cargar).
  const [swapped, setSwapped] = useState(false);
  const setView = (v: TaskView) => {
    setSwapped(true);
    setViewState(v);
  };
  const setAll = setAllState;
  const [layout, setLayoutState] = useState(initialLayout);
  function setLayout(v: "tabla" | "tablero") {
    setSwapped(true);
    setLayoutState(v);
    document.cookie = `${TASKS_LAYOUT_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
  }
  const board = layout === "tablero";
  // Orden por una columna (clic en el encabezado: ascendente, descendente, el de siempre).
  const [sort, setSort] = useState<TaskSort>(() => savedBoard.sort ?? null);
  useEffect(() => {
    savedBoard.view = view;
    savedBoard.all = all;
    savedBoard.widths = widths;
    savedBoard.order = order;
    savedBoard.sort = sort;
  }, [view, all, widths, order, sort]);
  const sheet = useRef<TaskSheetHandle>(null);
  const blockSheet = useRef<BlockSheetHandle>(null);
  const cats = categoryMap(categories);
  // Desde que se arrastra una fila, el orden de siempre es el arrastrado (también antes de que vuelva el servidor).
  const [manual, setManual] = useState(manualOrder);
  // Todo lo que se cambia desde acá se ve enseguida (si falla, vuelve solo): el deadline,
  // lo guardado en la hoja, una tarea nueva (con el id que le pone el aparato, el mismo
  // que va a tener guardada), una borrada, terminar deslizando.
  const [optimisticTasks, applyTask] = useOptimistic(tasks, (list: TaskDTO[], m: (Partial<TaskDTO> & { id: string }) | { add: TaskDTO; after?: string } | { remove: string } | { reorder: string[] }) =>
    "reorder" in m
      ? list.map((t) => {
          const i = m.reorder.indexOf(t.id);
          return i < 0 ? t : { ...t, order: i };
        })
      : "add" in m
      ? list.some((t) => t.id === m.add.id)
        ? list.map((t) => (t.id === m.add.id ? m.add : t))
        : m.after && list.some((t) => t.id === m.after)
          ? list.flatMap((t) => (t.id === m.after ? [t, m.add] : [t]))
          : [m.add, ...list]
      : "remove" in m
        ? list.filter((t) => t.id !== m.remove)
        : list.map((t) => (t.id === m.id ? { ...t, ...m } : t)),
  );
  const [, startDeadline] = useSafeTransition();
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const changeDeadline = (t: TaskDTO, deadline: string | null) => {
    if (deadline === t.deadline) return;
    startDeadline(async () => {
      applyTask({ id: t.id, deadline });
      await setTaskDeadline(t.id, deadline);
    });
  };
  const sheetActions: TaskSheetActions = {
    save(fd, task) {
      const id = task?.id ?? newClientId();
      if (!task) {
        fd.set("clientId", id);
        setJustCreated(id);
      }
      const next = taskFromForm(fd, task ?? null, id);
      const notice = task && task.status !== "done" && next?.status === "done" ? repeatNotice(next) : null;
      if (notice) notifyInfo(notice);
      startDeadline(async () => {
        if (next) applyTask(task ? next : { add: next });
        const r = await saveTask(null, fd);
        if (r && !r.ok) notifyError(`No se guardó: ${r.error}`);
      });
    },
    duplicate(task) {
      const copyId = newClientId();
      startDeadline(async () => {
        // La copia queda debajo de la original, con los pasos sin tildar y sin agendar.
        const subtasks = task.subtasks.map((x, i) => ({ ...x, id: `tmp-${copyId}-${i}`, done: false }));
        applyTask({
          add: { ...task, id: copyId, subtasks, progress: subtasks.length ? 0 : task.progress, scheduled: false, blockCount: 0, status: task.status === "done" ? "todo" : task.status, doneAt: null },
          after: task.id,
        });
        await duplicateTask(task.id, copyId);
      });
    },
    remove(task) {
      leaveThen(`[data-task="${task.id}"]`, () =>
        startDeadline(async () => {
          applyTask({ remove: task.id });
          await deleteTask(task.id);
        }),
      );
    },
  };
  /** Deslizar en el celular: Hecho (pasa a Terminado) o +1 semana (corre el deadline 7 días). */
  function swipeDone(t: TaskDTO) {
    haptic("success");
    leaveThen(`[data-task="${t.id}"]`, () =>
      startDeadline(async () => {
        applyTask({ id: t.id, status: "done", doneAt: new Date().toISOString() });
        await setTaskStatus(t.id, "done");
      }),
    );
    notifyInfo(repeatNotice(t) ?? `"${t.title}" terminada`);
  }
  function swipeWeek(t: TaskDTO) {
    const d = addDays(t.deadline ?? today, 7);
    changeDeadline(t, d);
    notifyInfo(`"${t.title}" vence el ${formatShort(d)}`);
  }
  const ordered = optimisticTasks;
  const categoryName = (id: string) => cats.get(id)?.name;
  const matching = arrange(applyTaskView(ordered, view, manual), view, manual, sort, categoryName);
  // Arrastrar una fila arriba o abajo de otra del mismo grupo (solo en el orden de siempre).
  const canReorder = !sort && view !== "done";
  function reorderRow(movedId: string, targetId: string, after: boolean) {
    const moved = ordered.find((t) => t.id === movedId);
    const target = ordered.find((t) => t.id === targetId);
    if (!moved || !target || moved.status !== target.status || movedId === targetId) return;
    const group = moveId(matching.filter((t) => t.status === moved.status).map((t) => t.id), movedId, targetId, after);
    // Todas las tareas en el orden de siempre, con el grupo movido en sus mismos lugares.
    const ids = mergeOrder(arrange(ordered, "deadline", manual).map((t) => t.id), group);
    haptic("select");
    // Fuera de la transición: si no, el orden propio recién se usaría cuando vuelve el servidor.
    setManual(true);
    startDeadline(async () => {
      applyTask({ reorder: ids });
      await reorderTasks(ids);
    });
  }
  // Una tarea recién creada que quedaría escondida después de las primeras 6: se muestran todas (si no, parecía que no se creó).
  const showAll = all || (!!justCreated && matching.slice(LIMIT).some((t) => t.id === justCreated));
  const visible = showAll ? matching : matching.slice(0, LIMIT);
  const groups = groupsOf(visible, matching);
  const fresh = useNewIds(visible.map((t) => t.id));
  const hidden = matching.length - visible.length;
  // Clic derecho en una tarea (tabla de la compu).
  const [, startMenu] = useSafeTransition();
  const router = useRouter();
  function taskMenu(e: React.MouseEvent, t: TaskDTO) {
    // La fila queda marcada mientras el menú está abierto.
    ringWhileMenu(e.currentTarget as HTMLElement);
    showContextMenu(
      e,
      [
        {
          label: "Cambiar nombre",
          icon: <PencilSimple size={15} />,
          rename: { value: t.title, onSave: (title) => startMenu(() => renameTask(t.id, title)) },
        },
        { label: "Duplicar", icon: <CopySimple size={15} />, onSelect: () => sheetActions.duplicate(t) },
        { label: "Editar", icon: <NotePencil size={15} />, onSelect: () => sheet.current?.open(t) },
        ...(t.status !== "done" ? [{ label: "Agendar en la semana", icon: <CalendarPlus size={15} />, onSelect: () => schedule(t) }] : []),
        // Arranca el temporizador de Enfoque con esta tarea.
        ...(t.status !== "done" ? [notifyTaskItem(t)] : []),
        ...(t.status !== "done" ? [{ label: "Enfocarme", icon: <Timer size={15} />, onSelect: () => router.push(`/enfoque?tarea=${encodeURIComponent(t.id)}`) }] : []),
        {
          label: "Borrar",
          icon: <Trash size={15} />,
          danger: true,
          onSelect: () => {
            sheetActions.remove(t);
            notifyDeleted("Tarea borrada");
          },
        },
      ],
      t.title,
    );
  }
  // "Agendar en la semana": la hoja de bloque de la semana (así el bloque se ve al instante ahí).
  const week = usePlanWeek();
  const schedule = (t: TaskDTO) =>
    (week ? week.openBlock : (d: Parameters<BlockSheetHandle["open"]>[0]) => blockSheet.current?.open(d))({
      date: today,
      title: t.title,
      categoryId: t.categoryId,
      priority: t.priority,
      taskId: t.id,
    });

  return (
    <DeadlineContext value={{ change: changeDeadline, today }}>
    <TintedCard
      id="tareas"
      icon={ListChecks}
      title="Tareas"
      className="mt-3 scroll-mt-24 lg:mt-5"
      bodyClassName="p-0! gap-0!"
      // Las vencidas primero: si no entra todo en el celular, lo que se corta es lo menos importante.
      meta={
        <>
          {overdue > 0 && <span className="font-semibold text-[var(--st-fail-fg)]">{overdue === 1 ? "1 vencida" : `${overdue} vencidas`} · </span>}
          {open.length} abiertas
        </>
      }
      action={
        <span className="flex items-center gap-1.5">
          {/* En el celular solo el +: así entra el resumen completo ("5 vencidas · 19 abiertas"). */}
          <button type="button" className="tcard-pill press max-sm:size-9 max-sm:justify-center max-sm:px-0!" aria-label="Nueva tarea" onClick={() => sheet.current?.open()}>
            <Plus size={14} weight="bold" aria-hidden /> <span className="max-sm:hidden">Nueva tarea</span>
          </button>
          {/* En el celular las tareas se pliegan en una línea (la cabecera con el resumen). */}
          <button
            type="button"
            onClick={toggleFold}
            aria-expanded={!folded}
            aria-controls="tareas-cuerpo"
            aria-label={folded ? "Mostrar las tareas" : "Plegar las tareas"}
            className="tcard-pill press size-9 justify-center px-0! lg:hidden!"
          >
            <CaretDown size={15} weight="bold" aria-hidden className={cx("transition-transform duration-[var(--dur-state)] ease-[var(--ease-out)]", folded && "-rotate-90")} />
          </button>
        </span>
      }
    >
      {/* En el celular se pliega con el alto animado (en la compu siempre se ve). */}
      <div id="tareas-cuerpo" className="fold fold-mobile" data-closed={folded || undefined}>
      <div>
      <div className="px-[18px] pt-3 pb-[18px] lg:px-0 lg:pb-3">
      <div
        role="tablist"
        aria-label="Vistas"
        // Celular: tira que se corre de costado (llega al borde). Compu: si no entran, bajan de renglón.
        className="-mx-[18px] flex gap-1.5 overflow-x-auto px-[18px] pt-1 pb-3.5 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-5 [&::-webkit-scrollbar]:hidden"
      >
        {TASK_VIEWS.map((v) => {
          const n = board ? boardTasks(ordered, v.id, today).length : applyTaskView(ordered, v.id, manual).length;
          const on = v.id === view;
          return (
            <button
              key={v.id}
              role="tab"
              aria-selected={on}
              onClick={() => {
                setView(v.id);
                setAll(false);
                setJustCreated(null);
              }}
              className={cx(
                "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] transition-colors",
                on ? "border-ink bg-ink font-medium text-on-ink" : "border-line-strong text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              {v.label}
              <span className={cx("font-mono text-[11px] tabular", on ? "text-on-ink" : "text-muted")}>{n}</span>
            </button>
          );
        })}
        <PillSwitch
          label="Cómo ver las tareas"
          className="ml-auto shrink-0"
          value={layout}
          onChange={setLayout}
          options={[
            { value: "tabla", label: "Tabla" },
            { value: "tablero", label: "Tablero" },
          ]}
        />
      </div>

      <div key={`${view}-${layout}`} className={swapped ? "swap" : undefined}>
      {board ? (
        <div className="lg:px-5 lg:pb-2">
          <TaskKanban
            tasks={boardTasks(ordered, view, today)}
            categories={categories}
            today={today}
            onOpen={(t) => sheet.current?.open(t)}
            onNew={(status) => sheet.current?.open(undefined, { status })}
            onDeadline={changeDeadline}
            onMenu={taskMenu}
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="grid justify-items-start gap-3 rounded-2xl border border-dashed border-line-strong px-5 py-6 lg:mx-5 lg:mb-2">
          <p className="text-[15px] text-muted">
            {view === "done" ? "Todavía no terminaste ninguna tarea." : "No hay tareas en esta vista."}
          </p>
          {view !== "done" && (
            <button type="button" onClick={() => sheet.current?.open()} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line-strong px-3.5 text-[13.5px] font-medium hover:bg-surface-2">
              <Plus size={14} weight="bold" aria-hidden /> Nueva tarea
            </button>
          )}
        </div>
      ) : (
        <>
          <TaskTable
            groups={groups}
            fresh={fresh}
            cats={cats}
            today={today}
            onOpen={(t) => sheet.current?.open(t)}
            onMenu={taskMenu}
            widths={widths}
            onResize={resize}
            order={order}
            onReorder={reorder}
            sort={sort}
            onSort={(k) => setSort((cur) => nextTaskSort(cur, k))}
            onRowReorder={canReorder ? reorderRow : undefined}
          />
          {/* Celular: la misma agrupación, con la fecha a la izquierda. */}
          <ul className="grid border-t border-line lg:hidden">
            {groups.map((g) => (
              <Fragment key={g.status}>
                <li>
                  <GroupLabel status={g.status} total={g.total} className="border-b border-line px-1 py-2.5" />
                </li>
                {/* Mantener apretado y mover ordena dentro del grupo (como en la compu); sin mover, el menú. */}
                <Sortable
                  ids={g.tasks.map((t) => t.id)}
                  disabled={!canReorder}
                  onReorder={(next, { id, to }) => {
                    const after = to === next.length - 1;
                    reorderRow(id, after ? next[to - 1] : next[to + 1], after);
                  }}
                >
                  {g.tasks.map((t) => (
                    <SortableItem key={t.id} id={t.id} className="border-b border-line" disabled={!canReorder}>
                      <TaskRow
                        fresh={fresh.has(t.id)}
                        task={t}
                        category={t.categoryId ? cats.get(t.categoryId) : null}
                        today={today}
                        onOpen={() => sheet.current?.open(t)}
                        onDone={() => swipeDone(t)}
                        onWeek={() => swipeWeek(t)}
                        onMenu={(e) => taskMenu(e, t)}
                      />
                    </SortableItem>
                  ))}
                </Sortable>
              </Fragment>
            ))}
          </ul>
        </>
      )}
      {!board && (hidden > 0 || (showAll && matching.length > LIMIT)) && (
        <button
          type="button"
          onClick={() => {
            setJustCreated(null);
            setAll(!showAll);
          }}
          className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-[13.5px] font-medium text-accent-fg hover:bg-surface-2 lg:mx-2"
        >
          {showAll ? "Ver menos" : `Ver todas (${hidden} más)`}
        </button>
      )}
      </div>
      </div>
      </div>
      </div>

      <TaskSheet ref={sheet} categories={categories} onSchedule={schedule} actions={sheetActions} />
      {!week && <BlockSheet ref={blockSheet} categories={categories} tasks={tasks.map((t) => ({ id: t.id, title: t.title, status: t.status }))} />}
    </TintedCard>
    </DeadlineContext>
  );
}

function TaskRow({
  task: t,
  category,
  today,
  onOpen,
  onDone,
  onWeek,
  onMenu,
  fresh,
}: {
  task: TaskDTO;
  /** Mantener apretado (o clic derecho): Cambiar nombre, Duplicar, Editar, Agendar en la semana, Borrar. */
  onMenu: (e: React.MouseEvent) => void;
  category?: CategoryDTO | null;
  today: string;
  onOpen: () => void;
  /** Deslizar a la derecha: Terminado. */
  onDone: () => void;
  /** Deslizar a la izquierda: el deadline una semana después. */
  onWeek: () => void;
  /** Recién aparecida ("Ver todas", nueva): entra con un fundido. */
  fresh?: boolean;
}) {
  const left = daysLeft(t.deadline, today);
  const done = t.status === "done";
  // Mantener apretada la tarea abre su menú (pedido de Facu, 2026-11-09).
  const hold = useHoldMenu(onMenu);
  return (
    <div data-task={t.id} {...hold} className={cx(fresh && "reveal")}>
      <SwipeRow
        left={done ? undefined : { label: "Hecho", icon: <Check size={20} weight="bold" />, tone: "done", onAction: onDone }}
        right={done ? undefined : { label: "+1 semana", icon: <CalendarDots size={20} weight="bold" />, tone: "accent", onAction: onWeek }}
      >
      <div className={cx("bg-surface", isUrgent(t, done) && "urgent-row")}>
      <div className="tap-tint flex items-start gap-3 px-1 py-3">
        <DeadlinePicker task={t}>
          <DateBlock deadline={t.deadline} left={left} done={done} />
        </DeadlinePicker>
      <button type="button" onClick={onOpen} className="press flex min-w-0 flex-1 items-start text-left">
        <span className="grid min-w-0 flex-1 gap-1">
          <span className={cx("text-[15.5px] leading-snug font-medium", done && "text-muted line-through decoration-faint")}>{t.title}</span>
          <TaskMeta t={t} done={done} />
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <CategoryTag category={category} />
            <PriorityTag n={t.priority} />
            <DueLabel left={left} done={done} />
          </span>
        </span>
      </button>
      </div>
      {t.subtasks.length > 0 && (
        <div className="flex items-center gap-2 pr-1 pb-3 pl-[3.75rem]">
          <Steps task={t} />
        </div>
      )}
      </div>
      </SwipeRow>
    </div>
  );
}

/** Encabezado de un grupo de estado: cuadradito del color del estado, nombre y cuántas hay. */
function GroupLabel({ status, total, className }: { status: TaskStatus; total: number; className?: string }) {
  const st = TASK_STATUS[status];
  return (
    <span className={cx("flex items-center gap-2 text-[12.5px] font-semibold", className)}>
      <span aria-hidden style={tone(st.tone)} className="size-2 rounded-[3px] bg-[var(--tone-chip)]" />
      {st.label}
      <span className="font-mono text-[12px] font-normal text-muted tabular">{total}</span>
    </span>
  );
}

/**
 * La fecha del deadline como un calendario chico (día grande, mes abajo):
 * en rojo si venció, en amarillo si vence en 2 días o menos.
 */
function DateBlock({ deadline, left, done }: { deadline: string | null; left: number | null; done: boolean }) {
  if (!deadline) {
    return (
      <span className="grid h-[42px] w-11 shrink-0 place-items-center rounded-lg bg-surface-2 text-[13px] text-faint" aria-label="Sin deadline">
        –
      </span>
    );
  }
  const [day, month] = formatShort(deadline).split(" ");
  const late = !done && left !== null && left < 0;
  const near = !done && left !== null && left >= 0 && left <= 2;
  return (
    <span
      title={`${formatShort(deadline)} ${deadline.slice(0, 4)}`}
      className={cx(
        "grid h-[42px] w-11 shrink-0 content-center justify-items-center gap-0.5 rounded-lg leading-none",
        late ? "bg-[var(--st-fail-bg)] text-[var(--st-fail-fg)]" : near ? "bg-[var(--st-skip-bg)] text-[var(--st-skip-fg)]" : "bg-surface-2",
      )}
    >
      <span className="text-[16px] font-semibold tracking-[-0.02em] tabular">{day}</span>
      <span className={cx("font-mono text-[9.5px] tracking-[0.06em] uppercase", !late && !near && "text-muted")}>{month}</span>
    </span>
  );
}

/** Cuánto falta o cuánto pasó ("ayer", "en 16 días"), en rojo si venció. */
function DueLabel({ left, done }: { left: number | null; done: boolean }) {
  if (done || left === null) return null;
  return (
    <span className={cx("inline-block font-mono text-[12px] tabular first-letter:lowercase", left < 0 ? "text-danger" : left <= 2 ? "text-[var(--st-skip-fg)]" : "text-muted")}>
      {daysLeftLabel(left)}
    </span>
  );
}

/** Progreso = pasos tildados de la tarea, en segmentos (uno por paso; con más de 10, barra). */
function Steps({ task }: { task: TaskDTO }) {
  const goal = task.subtasks.length;
  const n = task.subtasks.filter((s) => s.done).length;
  const tick = useTick(n);
  // Ocupa todo el ancho de la columna (Facu: sobraba espacio); hasta 10 pasos, un segmento por paso
  // (al tildar, el segmento se llena y el número cambia con un corrimiento corto).
  return (
    <span className="flex w-full min-w-0 items-center gap-2.5" aria-label={`Avance: ${n} de ${goal} pasos`}>
      <StepBar done={n} total={goal} />
      <span className="shrink-0 font-mono text-[12.5px] text-muted tabular" aria-hidden>
        <span key={tick.key} className={tick.className}>{n}</span>/{goal}
      </span>
    </span>
  );
}

/** Celdas de la planilla: líneas finas entre columnas. */
const CELL = "border-l border-line first:border-l-0";
/**
 * Columnas que en la tabla compacta (menos de 1440 px) pasan debajo del nombre.
 * Se achican a 0 en vez de ocultarse: una celda con display:none corre a las de al lado de columna.
 */
const WIDE_ONLY = "max-[90rem]:invisible max-[90rem]:overflow-hidden max-[90rem]:border-l-0 max-[90rem]:px-0";
/** Anchos de la tabla compacta (pisan los guardados): la tarea toma lo que sobra. */
const COMPACT_COL: Record<TaskColumnKey, string> = {
  date: "max-[90rem]:w-[4.5rem]!",
  title: "max-[90rem]:w-auto!",
  category: "max-[90rem]:w-0!",
  priority: "max-[90rem]:w-0!",
  deadline: "max-[90rem]:w-[7.5rem]!",
  progress: "max-[90rem]:w-[10.5rem]!",
  scheduled: "max-[90rem]:w-[6rem]!",
};
const COMPACT_HIDDEN = new Set<TaskColumnKey>(["category", "priority"]);

/**
 * En la computadora, una planilla agrupada por estado (como los grupos de
 * Notion): la fecha del deadline adelante, filas bajas con rayado suave y
 * líneas finas. Hasta 1440 px, Categoría y Prioridad van debajo del nombre.
 */
function TaskTable({
  groups,
  cats,
  today,
  onOpen,
  onMenu,
  fresh,
  widths,
  onResize: resize,
  order,
  onReorder,
  sort,
  onSort,
  onRowReorder,
}: {
  /** Columna por la que se ordena (o null: el orden de siempre). */
  sort: TaskSort;
  onSort: (k: TaskColumnKey) => void;
  /** Soltar una fila arriba o abajo de otra del mismo grupo (solo con el orden de siempre). */
  onRowReorder?: (moved: string, target: string, after: boolean) => void;
  groups: ReturnType<typeof groupsOf>;
  /** Orden de las columnas; se cambia arrastrando un encabezado. */
  order: TaskColumnKey[];
  onReorder: (order: TaskColumnKey[]) => void;
  /** Anchos guardados (los mismos en todas las vistas); se cambian arrastrando el borde del encabezado. */
  widths: TaskColumnWidths;
  onResize: (k: TaskColumnKey, w: number | null, save: boolean) => void;
  /** Filas recién aparecidas: entran con un fundido. */
  fresh?: Set<string>;
  cats: Map<string, CategoryDTO>;
  today: string;
  onOpen: (t: TaskDTO) => void;
  onMenu: (e: React.MouseEvent, t: TaskDTO) => void;
}) {
  const widthOf = (k: TaskColumnKey) => widths[k] ?? TASK_COLUMNS.find((c) => c.key === k)!.width;
  // Cada columna tiene su ancho y la tabla mide la suma: arrastrar un borde cambia solo esa
  // columna y el borde sigue al mouse (lo de la derecha se corre, como en Notion). Ninguna se estira sola.
  const total = TASK_COLUMNS.reduce((a, c) => a + widthOf(c.key), 0);
  const cols = order;
  // Columna que se arrastra y dónde caería (antes o después de cuál), para la línea de color.
  const [colDrag, setColDrag] = useState<TaskColumnKey | null>(null);
  const [colTarget, setColTarget] = useState<{ key: TaskColumnKey; after: boolean } | null>(null);
  const dropAt = colDrag && colTarget ? moveTaskColumn(cols, colDrag, colTarget.key, colTarget.after) : null;
  // Sin cambio real (soltar en su mismo lugar), no se marca nada.
  const willMove = !!dropAt && dropAt.join() !== cols.join();
  function endColDrag() {
    setColDrag(null);
    setColTarget(null);
  }
  // Soltar en el encabezado o en cualquier celda de una columna: cae antes o después según la mitad.
  const colDrop = (k: TaskColumnKey) => ({
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (!colDrag || !e.dataTransfer.types.includes(TASK_COLUMN_DRAG)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const box = e.currentTarget.getBoundingClientRect();
      const after = e.clientX > box.left + box.width / 2;
      if (colTarget?.key !== k || colTarget.after !== after) setColTarget({ key: k, after });
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      if (!colDrag || !e.dataTransfer.types.includes(TASK_COLUMN_DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      if (willMove && dropAt) onReorder(dropAt);
      endColDrag();
    },
  });
  // Línea de color a todo el alto en el borde donde caería la columna.
  const dropLine = (k: TaskColumnKey) =>
    willMove && colTarget?.key === k ? (colTarget.after ? "shadow-[inset_-3px_0_0_var(--accent)]" : "shadow-[inset_3px_0_0_var(--accent)]") : null;
  const head = (k: TaskColumnKey) => ({ label: TASK_COLUMNS.find((c) => c.key === k)!.label });
  // La fila que se arrastra a un día queda apagada en su lugar mientras tanto.
  const [dragging, setDragging] = useState<string | null>(null);
  // Dónde caería la fila que se arrastra (arriba o abajo de cuál), para la línea de color.
  const [rowTarget, setRowTarget] = useState<{ id: string; after: boolean } | null>(null);
  const statusOf = (id: string) => groups.find((g) => g.tasks.some((t) => t.id === id))?.status;
  return (
    // Si los anchos guardados suman más que la pantalla, la tabla se corre de costado.
    <div className="hidden max-w-full overflow-x-auto overflow-y-hidden rounded-xl border border-line-strong bg-surface lg:block lg:w-fit lg:rounded-none lg:border-x-0 max-[90rem]:w-auto">
      <div className="relative w-max max-[90rem]:w-full">
      <table className="table-fixed border-collapse text-left text-[13.5px] max-[90rem]:w-full! max-[90rem]:min-w-0!" style={{ width: total, minWidth: total }}>
        <colgroup>
          {cols.map((k) => (
            <col key={k} style={{ width: widthOf(k) }} className={COMPACT_COL[k]} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-line-strong bg-surface-2 text-[11px] tracking-[0.06em] text-muted uppercase">
            {cols.map((k, i) => (
              <th
                key={k}
                // Arrastrar el encabezado cambia el orden de las columnas (como en Notion).
                draggable
                tabIndex={0}
                title="Clic: ordenar por esta columna (ascendente, descendente, el de siempre). Arrastrá para moverla."
                aria-label={`${head(k).label}. Clic para ordenar; arrastrá o usá Alt y las flechas para moverla`}
                aria-sort={sort?.key === k ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                onClick={() => onSort(k)}
                onDragStart={(e) => {
                  e.dataTransfer.setData(TASK_COLUMN_DRAG, k);
                  e.dataTransfer.effectAllowed = "move";
                  liftImage(e, e.currentTarget, ghostCard(head(k).label, "Soltala donde va"));
                  setColDrag(k);
                }}
                {...colDrop(k)}
                onDragEnd={endColDrag}
                onKeyDown={(e) => {
                  if (!e.altKey && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    onSort(k);
                    return;
                  }
                  if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                  e.preventDefault();
                  const to = cols[i + (e.key === "ArrowRight" ? 1 : -1)];
                  if (to) onReorder(moveTaskColumn(cols, k, to, e.key === "ArrowRight"));
                }}
                className={cx(
                  CELL,
                  "relative cursor-grab py-2.5 font-medium transition-[opacity,background-color] duration-[var(--dur-quick)] outline-none select-none hover:bg-surface-3 focus-visible:bg-surface-3 active:cursor-grabbing",
                  k === "scheduled" ? "px-2 text-center" : "px-3",
                  COMPACT_HIDDEN.has(k) && WIDE_ONLY,
                  colDrag === k && "opacity-40",
                  dropLine(k),
                )}
              >
                <span className={cx("flex min-w-0 items-center gap-1", k === "scheduled" && "justify-center", sort?.key === k && "text-fg")}>
                  <span className="truncate">{head(k).label}</span>
                  {sort?.key === k &&
                    (sort.dir === "asc" ? <ArrowUp size={11} weight="bold" className="shrink-0" aria-hidden /> : <ArrowDown size={11} weight="bold" className="shrink-0" aria-hidden />)}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.status}>
              <tr className="border-b border-line-strong bg-surface-2">
                <td colSpan={7} className="px-4 py-2">
                  <GroupLabel status={g.status} total={g.total} />
                </td>
              </tr>
              {g.tasks.map((t, i) => {
                const left = daysLeft(t.deadline, today);
                const done = t.status === "done";
                return (
                  <tr
                    key={t.id}
                    data-task={t.id}
                    onContextMenu={(e) => onMenu(e, t)}
                    // Toda la fila se arrastra a un día de la semana (Lista o Por horas) y ahí se crea el bloque.
                    draggable={!done}
                    onDragStart={(e) => {
                      if (done) return;
                      e.dataTransfer.setData(TASK_DRAG, t.id);
                      e.dataTransfer.effectAllowed = "copy";
                      // Lo que sigue al mouse: una tarjeta chica con el nombre (la fila suelta se ve rota).
                      const cat = t.categoryId ? cats.get(t.categoryId)?.name : undefined;
                      liftImage(e, e.currentTarget, ghostCard(t.title, cat ? `${cat} · soltala en un día` : "Soltala en un día"));
                      setDragging(t.id);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setRowTarget(null);
                    }}
                    // Soltar arriba o abajo de otra fila del mismo grupo la deja ahí (orden propio).
                    onDragOver={(e) => {
                      if (!onRowReorder || !dragging || dragging === t.id || statusOf(dragging) !== t.status || !e.dataTransfer.types.includes(TASK_DRAG)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "copy";
                      const box = e.currentTarget.getBoundingClientRect();
                      const after = e.clientY > box.top + box.height / 2;
                      if (rowTarget?.id !== t.id || rowTarget.after !== after) setRowTarget({ id: t.id, after });
                    }}
                    onDragLeave={(e) => {
                      if (rowTarget?.id === t.id && !e.currentTarget.contains(e.relatedTarget as Node | null)) setRowTarget(null);
                    }}
                    onDrop={(e) => {
                      if (!onRowReorder || !dragging || !rowTarget || rowTarget.id !== t.id) return;
                      e.preventDefault();
                      onRowReorder(dragging, t.id, rowTarget.after);
                      setRowTarget(null);
                      setDragging(null);
                    }}
                    className={cx(
                      "group border-b border-line transition-colors last:border-b-0 hover:bg-surface-2 active:bg-surface-2",
                      rowTarget?.id === t.id && (rowTarget.after ? "shadow-[inset_0_-3px_0_var(--accent)]" : "shadow-[inset_0_3px_0_var(--accent)]"),
                      !done && "cursor-grab active:cursor-grabbing",
                      i % 2 === 1 && "bg-[color-mix(in_oklab,var(--surface-2)_45%,var(--surface))]",
                      isUrgent(t, done) && "urgent-row",
                      fresh?.has(t.id) && "reveal",
                      dragging === t.id && "plan-drag-source",
                    )}
                  >
                    {cols.map((k) => {
                      const cell: Record<TaskColumnKey, [string, React.ReactNode]> = {
                        date: [
                          "px-3 py-1.5",
                          <DeadlinePicker key="d" task={t}>
                            <DateBlock deadline={t.deadline} left={left} done={done} />
                          </DeadlinePicker>,
                        ],
                        title: [
                          "py-1 pr-3 pl-1.5",
                          <div key="t" className="flex items-center">
                            {!done && (
                              // Pista de que la fila se arrastra a un día de la semana.
                              <span
                                aria-hidden
                                title="Arrastrala a un día de la semana para agendarla, o arriba o abajo de otra para ordenarla"
                                className="inline-flex size-8 shrink-0 cursor-grab items-center justify-center rounded-md text-faint transition-colors group-hover:text-muted hover:bg-surface-2 hover:text-fg active:cursor-grabbing"
                              >
                                <CalendarPlus size={16} aria-hidden />
                              </span>
                            )}
                            <button type="button" onClick={() => onOpen(t)} className={cx("grid min-h-11 w-full min-w-0 content-center gap-0.5 rounded-lg px-2 text-left", done && "pl-10")}>
                              <span className={cx("leading-snug font-medium", done && "text-muted line-through decoration-faint")}>{t.title}</span>
                              <TaskMeta t={t} done={done} hideScheduled />
                              {/* Tabla compacta: categoría y prioridad debajo del nombre. */}
                              {(t.categoryId || t.priority > 0) && (
                                <span className="mt-1 flex flex-wrap items-center gap-1.5 min-[90rem]:hidden">
                                  <CategoryTag category={t.categoryId ? cats.get(t.categoryId) : null} />
                                  <PriorityTag n={t.priority} />
                                </span>
                              )}
                            </button>
                          </div>,
                        ],
                        category: [cx("px-3", WIDE_ONLY), <CategoryTag key="c" category={t.categoryId ? cats.get(t.categoryId) : null} />],
                        priority: [cx("px-3", WIDE_ONLY), <PriorityTag key="p" n={t.priority} />],
                        deadline: [
                          "px-3",
                          <DeadlinePicker key="v" task={t} className="-mx-1.5">
                            <span className="inline-flex min-h-9 items-center rounded-md px-1.5 hover:bg-surface-2">
                              {done || left === null ? <span className="text-faint" aria-label="Sin deadline">–</span> : <DueLabel left={left} done={done} />}
                            </span>
                          </DeadlinePicker>,
                        ],
                        progress: [
                          "px-3",
                          t.subtasks.length > 0 ? (
                            <Steps key="s" task={t} />
                          ) : (
                            <span key="s" className="text-faint" aria-label="Sin progreso">
                              –
                            </span>
                          ),
                        ],
                        scheduled: ["px-2 text-center", <ScheduledBox key="a" task={t} />],
                      };
                      return (
                        <td key={k} {...colDrop(k)} className={cx(CELL, cell[k][0], colDrag === k && "opacity-40", dropLine(k))}>
                          {cell[k][1]}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
      {/* Bordes para cambiar el ancho, como en Notion: uno por columna, a todo el alto de la tabla. */}
      <ColumnResizers
        cols={cols.map((k) => ({ key: k, label: head(k).label, width: widthOf(k) }))}
        onResize={(k, w, save) => resize(k, w, save)}
        className="max-[90rem]:hidden"
      />
      </div>
    </div>
  );
}

/** Casilla "Agendada" (se tilda en la tabla, como en Notion). */
function ScheduledBox({ task }: { task: TaskDTO }) {
  const [on, setOn] = useOptimistic(task.scheduled);
  const [, start] = useSafeTransition();
  const [tapped, setTapped] = useState(false);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={`${task.title}: ${on ? "agendada" : "sin agendar"}`}
      onClick={() => {
        setTapped(true);
        start(async () => {
          setOn(!on);
          await setTaskScheduled(task.id, !on);
        });
      }}
      className="inline-flex size-11 items-center justify-center rounded-full"
    >
      <span
        className={cx(
          "inline-flex size-[22px] items-center justify-center rounded-[4px] border-[1.5px] transition-colors",
          on ? "border-[var(--st-done-line)] bg-[var(--st-done-line)] text-on-accent" : "border-fg/45 hover:border-fg/70",
        )}
      >
        {on && <Check size={14} weight="bold" className={tapped ? "mark-pop" : undefined} />}
      </span>
    </button>
  );
}

/** Debajo del título: si se repite, cuántos links y si está agendada (en la tabla, eso va en su columna). */
function TaskMeta({ t, done, hideScheduled }: { t: TaskDTO; done: boolean; hideScheduled?: boolean }) {
  const rep = repeatLabel(t.repeat, t.repeatEvery);
  const links = t.links.length ? (t.links.length === 1 ? "1 link" : `${t.links.length} links`) : null;
  const parts = [rep && `se repite ${rep.toLowerCase()}`, links, t.scheduled && !done && !hideScheduled ? "agendada" : null].filter(Boolean);
  if (!parts.length) return null;
  return <span className="text-[12px] text-muted first-letter:uppercase">{parts.join(" · ")}</span>;
}
