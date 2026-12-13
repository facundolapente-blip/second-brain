"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { cx } from "./ui";
import { notifyError } from "./undo-toast";
import { searchAll } from "@/lib/offline/search";
import type { SearchGroup } from "@/lib/search-actions";

const EVENT = "sb:buscar";
/** Abre el buscador de toda la app (también Ctrl+K). */
export function openSearch() {
  window.dispatchEvent(new Event(EVENT));
}

/** Buscador de toda la app: journal, notas, tareas y gastos a la vez (pedido de Facu, 2026-12-13). */
export function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [groups, setGroups] = useState<SearchGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const show = () => setOpen(true);
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener(EVENT, show);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener(EVENT, show);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus());
  }, [open]);
  // Cada cambio del texto busca a los 250 ms (lo que llega tarde de una búsqueda vieja se ignora).
  const search = (value: string) => {
    setQ(value);
    const term = value.trim();
    const n = ++seq.current;
    clearTimeout(timer.current);
    if (term.length < 2) {
      setGroups(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      let r: SearchGroup[] = [];
      try {
        r = await searchAll(term);
      } catch {
        notifyError("No se pudo buscar. Probá de nuevo.");
      }
      if (n !== seq.current) return;
      setGroups(r);
      setActive(0);
      setLoading(false);
    }, 250);
  };

  const close = () => {
    setOpen(false);
    search("");
  };
  const flat = (groups ?? []).flatMap((g) => g.hits);
  const go = (href: string) => {
    close();
    router.push(href);
  };
  if (!open) return null;
  let i = -1;
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-[rgb(0_0_0/0.35)] px-3 pt-[max(12px,env(safe-area-inset-top))] lg:pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal aria-label="Buscar en toda la app" className="menu-in flex max-h-[80dvh] w-full max-w-xl flex-col overflow-hidden rounded-[22px] border border-line bg-surface shadow-[0_24px_60px_-20px_rgba(0,0,0,0.45)]">
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <MagnifyingGlass size={19} className="shrink-0 text-muted" aria-hidden />
          <input
            ref={input}
            value={q}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, flat.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter" && flat[active]) go(flat[active].href);
            }}
            placeholder="Buscar en journal, notas, tareas y gastos"
            aria-label="Buscar"
            spellCheck={false}
            className="h-14 min-w-0 flex-1 bg-transparent text-[16px] outline-none! placeholder:text-faint"
          />
          <button type="button" onClick={close} aria-label="Cerrar" className="inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-surface-2">
            <X size={17} />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain p-2">
          {!groups ? (
            <p className="px-3 py-6 text-center text-[13.5px] text-muted">{loading ? "Buscando…" : "Escribí al menos dos letras. En la compu se abre con Ctrl+K."}</p>
          ) : groups.length === 0 ? (
            <p className="px-3 py-6 text-center text-[13.5px] text-muted">{loading ? "Buscando…" : `Nada con "${q.trim()}".`}</p>
          ) : (
            groups.map((g) => (
              <section key={g.key} className="pb-1.5">
                <div className="flex items-baseline justify-between px-3 pt-2 pb-1">
                  <span className="kicker">{g.label}</span>
                  <button type="button" onClick={() => go(g.more)} className="text-[12.5px] font-medium text-muted hover:text-fg">
                    Ver todo
                  </button>
                </div>
                <ul>
                  {g.hits.map((h) => {
                    i++;
                    const idx = i;
                    return (
                      <li key={h.id}>
                        <button
                          type="button"
                          onClick={() => go(h.href)}
                          onMouseEnter={() => setActive(idx)}
                          className={cx("grid w-full gap-0.5 rounded-xl px-3 py-2 text-left", idx === active ? "bg-surface-2" : "hover:bg-surface-2")}
                        >
                          <span className="truncate text-[14.5px] text-fg">{h.title}</span>
                          <span className="truncate text-[12.5px] text-muted">{h.sub}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
