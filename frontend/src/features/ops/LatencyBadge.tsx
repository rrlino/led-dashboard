import { dur, durCompact, latencyTone } from "../../lib/format";
import type { HistoryEntry } from "../../lib/types";

const CLS = {
  ok: "border-edge text-ink",
  slow: "border-warn/40 bg-warn/10 text-warn",
  late: "border-danger/40 bg-danger/10 text-danger",
  none: "border-transparent text-muted",
} as const;

/** "2m31s" — amber > 60 s, red > 5 min, "—" if the panel never showed it. */
export function LatencyBadge({ e }: { e: Pick<HistoryEntry, "latency_s" | "shown_at" | "type"> }) {
  const never = e.shown_at === null || e.latency_s === null;
  const tone = never ? "none" : latencyTone(e.latency_s);
  const label = never ? "—" : durCompact(e.latency_s);
  const title = never
    ? e.type === "kpi"
      ? "KPI não é anunciado — entra no repouso"
      : "ainda não apareceu no painel"
    : `do fato até o painel: ${dur(e.latency_s)}`;
  return (
    <span
      title={title}
      aria-label={never ? "nunca exibido" : `latência ${dur(e.latency_s)}`}
      className={`inline-flex min-w-[56px] justify-end rounded border px-1.5 py-px font-mono text-meta ${CLS[tone]}`}
    >
      {label}
    </span>
  );
}
