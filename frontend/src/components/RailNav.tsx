import type { ComponentType, SVGProps } from "react";
import { SECTION_LABEL, TABS, useUI, type TabKey, type TabSection } from "../lib/store";
import { useOps } from "../hooks/useOps";
import {
  IconCargo,
  IconClock,
  IconDraw,
  IconHistory,
  IconImage,
  IconKpi,
  IconLogs,
  IconMode,
  IconPalette,
  IconPulse,
  IconQr,
  IconQueue,
  IconText,
} from "./icons";

const ICONS: Record<TabKey, ComponentType<SVGProps<SVGSVGElement>>> = {
  ops: IconPulse,
  studio: IconPalette,
  history: IconHistory,
  logs: IconLogs,
  kpi_wall: IconKpi,
  bc_status: IconCargo,
  text: IconText,
  image: IconImage,
  draw: IconDraw,
  qr: IconQr,
  queue: IconQueue,
  kpi_clock: IconClock,
  mode: IconMode,
};

const SECTIONS: TabSection[] = ["operacao", "conteudo"];

/**
 * Slim left icon rail in two groups — Operação (watch the panel) and
 * Conteúdo (push things to it). Digits 1-9 map to rail order (handled by
 * the global keydown in App); tooltips carry the label + key hint.
 */
export function RailNav() {
  const tab = useUI((s) => s.tab);
  const setTab = useUI((s) => s.setTab);
  const { data } = useOps();
  const critical = data?.incidents.some((i) => i.status === "open" && i.severity === "critical") ?? false;

  return (
    <nav
      aria-label="Seções"
      className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-edge bg-panel py-3 sm:w-16"
    >
      {SECTIONS.map((sec, si) => (
        <div key={sec} role="group" aria-label={SECTION_LABEL[sec]} className="flex flex-col items-center gap-1">
          {si > 0 && <div className="my-2 h-px w-8 bg-edge" aria-hidden="true" />}
          {TABS.filter((t) => t.section === sec).map((t) => {
            const i = TABS.indexOf(t);
            const Icon = ICONS[t.key];
            const active = t.key === tab;
            return (
              <div key={t.key} className="group relative">
                <button
                  type="button"
                  onClick={() => setTab(t.key)}
                  aria-current={active ? "page" : undefined}
                  aria-label={t.label}
                  className={`relative flex h-11 w-11 items-center justify-center rounded-lg transition-colors ${
                    active ? "bg-surface2 text-ink" : "text-muted hover:bg-surface2/60 hover:text-ink"
                  }`}
                >
                  {active && (
                    <span className="absolute -left-1.5 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-brand sm:-left-2.5" />
                  )}
                  <Icon className="h-[19px] w-[19px]" />
                  {t.key === "ops" && critical && (
                    <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-danger ring-2 ring-panel">
                      <span className="sr-only">incidente crítico aberto</span>
                    </span>
                  )}
                </button>
                <RailTooltip label={t.label} digit={i < 9 ? String(i + 1) : undefined} />
              </div>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function RailTooltip({ label, digit }: { label: string; digit?: string }) {
  return (
    <span className="pointer-events-none absolute left-full top-1/2 z-40 ml-3 flex -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-md border border-edge bg-surface2 px-2.5 py-1.5 text-meta text-ink opacity-0 shadow-lg transition-opacity duration-100 group-hover:opacity-100 group-focus-within:opacity-100">
      {label}
      {digit && (
        <kbd className="rounded border border-edge bg-surface px-1.5 py-px font-mono text-meta text-muted">
          {digit}
        </kbd>
      )}
    </span>
  );
}
