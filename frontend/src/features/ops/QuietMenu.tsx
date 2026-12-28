import { useEffect, useRef, useState } from "react";
import { useOpsActions } from "../../hooks/useOps";
import { useServerNow } from "../../hooks/useTicker";
import { clock, countdown } from "../../lib/format";
import { IconMoon } from "../../components/icons";
import { btn } from "./ui";

const OPTIONS = [
  { m: 30, label: "Por 30 min" },
  { m: 60, label: "Por 1 hora" },
  { m: 120, label: "Por 2 horas" },
];

/** Não perturbe (quiet mode): P1 announcements wait in the queue; P0 alarms still break through. */
export function QuietMenu({ quietUntil }: { quietUntil: number | null }) {
  const now = useServerNow();
  const { quiet } = useOpsActions();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const left = quietUntil ? quietUntil - now : 0;
  const active = left > 0;

  const items = [...OPTIONS.map((o) => ({ ...o, off: false })), ...(active ? [{ m: 0, label: "Desligar", off: true }] : [])];

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    requestAnimationFrame(() => wrap.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus());
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const choose = (m: number) => {
    quiet.mutate(m);
    setOpen(false);
    trigger.current?.focus();
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    const els = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      els[(i + 1) % els.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      els[(i - 1 + els.length) % els.length]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={wrap} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${btn} ${
          active
            ? "border-night/45 bg-night/15 text-night hover:bg-night/25"
            : "border-edge bg-surface2 text-ink hover:border-muted"
        }`}
        title={active ? `Não perturbe até ${clock(quietUntil!)}` : "Segura os anúncios por um tempo — críticos ainda passam"}
      >
        <IconMoon className="h-3.5 w-3.5" />
        {active ? (
          <span>
            Não perturbe · <span className="font-mono">{countdown(left)}</span>
          </span>
        ) : (
          "Não perturbe"
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Não perturbe"
          onKeyDown={onMenuKey}
          className="absolute right-0 z-30 mt-1.5 w-64 overflow-hidden rounded-lg border border-edge bg-surface2 p-1 shadow-2xl"
        >
          <p className="px-2.5 pb-1.5 pt-1.5 text-meta leading-snug text-muted">
            Anúncios esperam na fila. Alarmes críticos ainda acendem o painel.
          </p>
          {items.map((o) => (
            <button
              key={o.m}
              type="button"
              role="menuitem"
              onClick={() => choose(o.m)}
              className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-body hover:bg-surface focus-visible:bg-surface ${
                o.off ? "text-muted" : "text-ink"
              }`}
            >
              {o.off ? "Desligar Não perturbe" : o.label}
              {!o.off && (
                <span className="font-mono text-meta text-muted ">até {clock(now + o.m * 60)}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
