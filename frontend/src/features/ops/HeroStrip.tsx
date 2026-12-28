import { LivePanel } from "../../components/LivePanel";
import { useServerNow } from "../../hooks/useTicker";
import { ago, clock, countdown } from "../../lib/format";
import type { Beat, OpsResponse } from "../../lib/types";
import { STATE_META } from "./meta";
import { Chip, Label } from "./ui";
import { activeSceneLabel } from "../studio/schedule";

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** What is physically on screen, in one line + a detail line. */
export function describeBeat(beat: Beat | null): { title: string; detail?: string } {
  if (!beat) return { title: "Sem informação do painel" };
  const p = beat.params ?? {};
  switch (beat.kind) {
    case "digest": {
      const slots = Array.isArray(p.slots) ? (p.slots as Record<string, unknown>[]) : [];
      const parts = slots.map((s) => (s.clock ? "Relógio" : `${str(s.label)} ${str(s.hero)}`.trim()));
      return { title: "Repouso", detail: parts.length ? parts.join(" · ") : undefined };
    }
    case "announcement":
      return {
        title: [str(p.tag), str(p.hero)].filter(Boolean).join(" ") || "Anúncio",
        detail: str(p.context) || undefined,
      };
    case "alarm":
      return { title: str(p.line1) || "Alarme", detail: str(p.line2) || undefined };
    case "kpi_clock":
      return { title: `${str(p.label)} ${str(p.value)}`.trim() || "KPI", detail: str(p.amount) || undefined };
    case "text_fx":
      return { title: `“${str(p.text)}”`, detail: str(p.effect) ? `efeito ${str(p.effect)}` : undefined };
    case "mode":
      return { title: `Animação ${str(p.mode)}`.trim() };
    case "blackout":
      return { title: "Painel apagado" };
    case "static":
      return { title: str(p.summary) || "Imagem estática" };
    default:
      return { title: beat.kind };
  }
}

export function HeroStrip({ ops }: { ops: OpsResponse }) {
  const now = useServerNow();
  const st = STATE_META[ops.state] ?? STATE_META.DIGEST;
  const beat = ops.now?.beat ?? null;
  const onScreen = describeBeat(beat);
  const quietUntil = ops.quiet_until ?? ops.now?.quiet_until ?? null;
  const quietLeft = quietUntil ? quietUntil - now : 0;
  const isAlarm = ops.state === "ALARM";
  const crit = (ops.incidents ?? []).filter((i) => i.status === "open" && i.severity === "critical");

  return (
    <section
      aria-label="Painel agora"
      className="grid gap-5 rounded-xl border border-edge bg-surface p-4 sm:p-5 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,352px)_minmax(0,1fr)]"
    >
      <div className="mx-auto w-full max-w-[352px]">
        <LivePanel />
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        {/* State read-out */}
        <div>
          <Label>{ops.simulated ? "Simulador · 64 × 64" : "Painel USB · 64 × 64"}</Label>
          <div className="mt-1.5 flex items-center gap-3">
            <span
              aria-hidden="true"
              className={`h-3 w-3 shrink-0 rounded-full ${st.dot} ${isAlarm ? "motion-safe:animate-pulse" : ""}`}
            />
            <span
              className={`${crit.length ? "text-title" : "text-[28px] font-semibold leading-9 tracking-[-0.02em]"} ${st.text}`}
            >
              {st.label}
            </span>
          </div>
          {crit.length > 0 && (
            <div className="mt-1 text-body font-medium text-danger">
              {crit.length} {crit.length === 1 ? "crítico" : "críticos"} · {crit[0].system} — {crit[0].headline}
            </div>
          )}
          <div className="mt-0.5 text-body text-muted">{st.hint}</div>
        </div>

        {/* What is on screen */}
        <div className="rounded-lg border border-edge bg-surface2/50 px-3.5 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <Label className="whitespace-nowrap">No painel agora</Label>
            {beat?.started_at ? (
              <span className="whitespace-nowrap font-mono text-meta text-muted ">
                desde {clock(beat.started_at)} · {ago(beat.started_at, now)}
              </span>
            ) : null}
          </div>
          <div className="mt-1 truncate text-label text-ink" title={onScreen.title}>
            {onScreen.title}
          </div>
          {onScreen.detail && (
            <div className="mt-0.5 line-clamp-2 text-meta text-muted" title={onScreen.detail}>
              {onScreen.detail}
            </div>
          )}
        </div>

        {/* Chips */}
        <div className="flex flex-wrap gap-2">
          {ops.scenes?.active && (
            <Chip tone="neutral" title="Cena ativa do repouso">
              Cena · <span className="text-ink">{ops.scenes.active.reason === "incident" ? ops.scenes.active.name : activeSceneLabel(ops.scenes.active)}</span>
            </Chip>
          )}
          {ops.scenes?.active?.reason === "incident" && <Chip tone="danger">cena de incidente</Chip>}
          {ops.night && <Chip tone="night">Noite · só críticos acendem forte</Chip>}
          {quietLeft > 0 && (
            <Chip tone="night" title={`Não perturbe até ${clock(quietUntil!)} — críticos ainda passam`}>
              Não perturbe · <span className="font-mono">{countdown(quietLeft)}</span>
            </Chip>
          )}
          {typeof ops.now?.brightness === "number" && <Chip>Brilho {ops.now.brightness}%</Chip>}
          {ops.pending?.length > 0 &&
            ops.pending.map((p, i) => (
              <Chip key={i} tone="info" title="Anúncio na fila — sai quando o painel liberar">
                fila · {p.summary ?? `${p.type}${p.merged_n > 1 ? ` ×${p.merged_n}` : ""}`}
              </Chip>
            ))}
        </div>

        <BudgetMeter used={ops.budget?.used ?? 0} max={ops.budget?.max ?? 4} windowS={ops.budget?.window_s ?? 600} />
      </div>
    </section>
  );
}

function BudgetMeter({ used, max, windowS }: { used: number; max: number; windowS: number }) {
  const full = used >= max;
  const segs = Array.from({ length: Math.max(1, max) }, (_, i) => i < used);
  return (
    <div className="mt-auto">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <Label className="whitespace-nowrap">Limite de anúncios</Label>
        <span className={`whitespace-nowrap text-meta ${full ? "text-warn" : "text-ink"}`}>
          <span className="font-mono">{used}</span> de <span className="font-mono">{max}</span> anúncios em {Math.round(windowS / 60)} min
        </span>
      </div>
      <div
        role="meter"
        aria-label="Anúncios usados na janela"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={used}
        className="flex gap-1"
      >
        {segs.map((on, i) => (
          <span
            key={i}
            className={`h-2 flex-1 rounded-sm ${on ? (full ? "bg-warn" : "bg-brand/80") : "bg-surface2"}`}
          />
        ))}
      </div>
      {full && (
        <div className="mt-1 text-meta text-warn">
          Limite atingido — novos anúncios esperam na fila.
        </div>
      )}
    </div>
  );
}
