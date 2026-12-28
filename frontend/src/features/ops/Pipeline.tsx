import { useServerNow } from "../../hooks/useTicker";
import { LATENCY_TEXT, ago, clock, dur, latencyTone } from "../../lib/format";
import type { LatencyBlock, RejectedBlock, SourceHealth } from "../../lib/types";
import { Card, Label } from "./ui";
import { typeLabel } from "./meta";

/** The money pipeline: if it dies, payments stop reaching the panel. */
const CRITICAL_SOURCES = new Set(["poller"]);

export type SourceTone = "ok" | "idle" | "warn" | "down";

export function sourceTone(s: SourceHealth): SourceTone {
  if (s.healthy) return "ok";
  if (!s.interval_s) return "idle"; // no heartbeat contract: just "last seen"
  return CRITICAL_SOURCES.has(s.name) ? "down" : "warn";
}

const DOT: Record<SourceTone, string> = {
  ok: "bg-brand",
  idle: "bg-muted/60",
  warn: "bg-warn",
  down: "bg-danger",
};

const SOURCE_NAMES: Record<string, string> = {
  poller: "Sensor",
  cli: "Terminal",
  "hook:sns": "AWS SNS",
  "hook:alertmanager": "Alertmanager",
  "hook:generic": "Webhook",
  web: "LED Central",
};
export const sourceName = (n: string) => SOURCE_NAMES[n] ?? n;

function sortSources(list: SourceHealth[]) {
  return [...list].sort((a, b) => {
    const pa = a.name === "poller" ? 0 : 1;
    const pb = b.name === "poller" ? 0 : 1;
    return pa - pb || a.name.localeCompare(b.name);
  });
}

export function Pipeline({
  sources,
  latency,
  rejected,
}: {
  sources: SourceHealth[];
  latency: LatencyBlock;
  rejected: RejectedBlock;
}) {
  const now = useServerNow();
  const sorted = sortSources(sources ?? []);
  const bad = sorted.filter((s) => {
    const t = sourceTone(s);
    return t === "warn" || t === "down";
  }).length;

  return (
    <Card
      id="pipeline"
      title="Fontes"
      aside={
        <span className={`text-meta ${bad ? "text-warn" : "text-muted"}`}>
          {bad ? (bad === 1 ? "1 fonte muda" : `${bad} fontes mudas`) : `${sorted.length} fontes`}
        </span>
      }
    >
      {sorted.length === 0 ? (
        <div className="text-body text-muted">Nenhuma fonte enviou nada ainda.</div>
      ) : (
        <ul className="-mx-1 flex flex-col">
          {sorted.map((s) => (
            <SourceRow key={s.name} s={s} now={now} />
          ))}
        </ul>
      )}

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-edge pt-4">
        <Latency block={latency} />
        <Rejected block={rejected} now={now} />
      </div>
    </Card>
  );
}

function SourceRow({ s, now }: { s: SourceHealth; now: number }) {
  const tone = sourceTone(s);
  const silent = tone === "warn" || tone === "down";
  // silent_s is server-computed at poll time; keep it ticking locally.
  const seenAgo = ago(s.last_seen, now);
  return (
    <li
      className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-1 py-2 ${
        silent ? "bg-warn/[0.04]" : ""
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-2.5 w-2.5 rounded-full ${DOT[tone]} ${tone === "ok" ? "shadow-[0_0_6px_rgba(76,223,122,0.5)]" : ""}`}
      />
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-body font-medium text-ink">{sourceName(s.name)}</span>
          {sourceName(s.name) !== s.name && <span className="t-code truncate text-muted">{s.name}</span>}
          <span className="sr-only">
            {tone === "ok" ? "saudável" : tone === "idle" ? "sem intervalo combinado" : "muda"}
          </span>
        </div>
        <div className={`text-meta ${silent ? (tone === "down" ? "text-danger" : "text-warn") : "text-muted"}`}>
          {silent ? `muda ${seenAgo}` : `visto ${seenAgo}`}
          {" · "}
          {s.interval_s ? `a cada ${dur(s.interval_s)}` : "sem intervalo combinado"}
          {s.last_type ? <span className="hidden sm:inline"> · último: {typeLabel(s.last_type)}</span> : null}
        </div>
      </div>
      <div className="text-right">
        <div className="font-mono text-body text-ink">{s.events_today}</div>
        <div className="text-meta text-muted">hoje</div>
      </div>
    </li>
  );
}

/** Duration as a big number: digits large, units small ("4 min 42 s"). */
function DurValue({ s }: { s: number | null }) {
  if (s === null) return <>—</>;
  const parts = dur(s).split(/(\d+)/).filter(Boolean);
  return (
    <>
      {parts.map((p, i) =>
        /^\d+$/.test(p) ? (
          <span key={i}>{p}</span>
        ) : (
          <span key={i} className="font-sans text-[0.55em] font-normal opacity-75">
            {p}
          </span>
        ),
      )}
    </>
  );
}

function Latency({ block }: { block: LatencyBlock }) {
  const stats: { k: string; v: number | null }[] = [
    { k: "p50", v: block?.p50_s ?? null },
    { k: "p95", v: block?.p95_s ?? null },
    { k: "máx", v: block?.max_s ?? null },
  ];
  const worst = [...(block?.samples ?? [])].sort((a, b) => b.latency_s - a.latency_s)[0];

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <Label>Latência hoje · fato → painel</Label>
        <span className="whitespace-nowrap text-meta text-muted">{block?.n ?? 0} amostras</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {stats.map((s) => (
          <div key={s.k} className="min-w-0 rounded-lg border border-edge bg-surface2/50 px-2.5 py-2 sm:px-3">
            <div className="t-eyebrow text-muted">{s.k}</div>
            <div className={`t-value whitespace-nowrap ${LATENCY_TEXT[latencyTone(s.v)]}`}>
              <DurValue s={s.v} />
            </div>
          </div>
        ))}
      </div>
      <LatencyStrip block={block} />
      {worst && worst.latency_s > 60 && (
        <div className="mt-1.5 truncate text-meta text-muted" title={worst.summary}>
          pior: <span className="text-ink">{worst.summary}</span> · {clock(worst.ts)} ·{" "}
          <span className={LATENCY_TEXT[latencyTone(worst.latency_s)]}>{dur(worst.latency_s)}</span>
        </div>
      )}
    </div>
  );
}

/** One bar per sample (time order), log height, 1 min and 5 min guides. */
function LatencyStrip({ block }: { block: LatencyBlock }) {
  const samples = [...(block?.samples ?? [])].sort((a, b) => a.ts - b.ts);
  if (samples.length === 0) {
    return <div className="mt-2 text-meta text-muted">Nada exibido hoje ainda.</div>;
  }
  const H = 36;
  const W = 300;
  const top = Math.log10(1 + Math.max(600, ...samples.map((s) => s.latency_s)));
  const y = (s: number) => H - (Math.log10(1 + s) / top) * H;
  const step = W / samples.length;
  const bw = Math.max(2, Math.min(10, step - 2));
  const color = { ok: "var(--brand)", slow: "var(--warn)", late: "var(--danger)", none: "#8b93a1" };

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="mt-2.5 h-9 w-full"
      role="img"
      aria-label={`Latência de ${samples.length} exibições hoje`}
    >
      {[60, 300].map((g) => (
        <line key={g} x1={0} x2={W} y1={y(g)} y2={y(g)} stroke="#2a2f37" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      ))}
      {samples.map((s, i) => {
        const yy = y(s.latency_s);
        return (
          <rect
            key={s.id}
            x={i * step + (step - bw) / 2}
            y={yy}
            width={bw}
            height={Math.max(1.5, H - yy)}
            rx={1}
            fill={color[latencyTone(s.latency_s)]}
            opacity={0.85}
          >
            <title>{`${clock(s.ts)} · ${s.summary} · ${dur(s.latency_s)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

function Rejected({ block, now }: { block: RejectedBlock; now: number }) {
  const n = block?.today ?? 0;
  const last = block?.last ?? null;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
      <div className="min-w-[88px]">
        <Label>Rejeitados hoje</Label>
        <div className={`t-value ${n > 0 ? "text-warn" : "text-ink"}`}>{n}</div>
      </div>
      <div className="min-w-0 flex-1 pt-0.5">
        {last ? (
          <details className="group rounded-md border border-edge bg-surface2/40 px-2.5 py-1.5">
            <summary className="cursor-pointer list-none text-meta text-muted [&::-webkit-details-marker]:hidden">
              <span>Último rejeitado · {ago(last.ts, now)}</span>
              <div className="break-words text-body text-ink">{last.reason}</div>
            </summary>
            <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-meta">
              <dt className="text-muted">quando</dt>
              <dd className="font-mono text-ink">{clock(last.ts, true)}</dd>
              <dt className="text-muted">resposta</dt>
              <dd className="font-mono text-ink">HTTP {last.status}</dd>
              {last.field && (
                <>
                  <dt className="text-muted">campo</dt>
                  <dd className="truncate t-code text-ink">{last.field}</dd>
                </>
              )}
              {last.source && (
                <>
                  <dt className="text-muted">fonte</dt>
                  <dd className="truncate t-code text-ink">{last.source}</dd>
                </>
              )}
            </dl>
          </details>
        ) : (
          <div className="pt-4 text-meta text-muted">Nenhum evento rejeitado hoje.</div>
        )}
      </div>
    </div>
  );
}
