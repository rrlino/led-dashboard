import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LATENCY_TEXT, clock, dayLabel, dur, latencyTone, startOfDay } from "../../lib/format";
import type { HistoryEntry } from "../../lib/types";
import { factTime, typeMeta, type FeedGroup } from "./meta";

const DAY = 86_400;
const NIGHT_END_H = 8;
const NIGHT_START_H = 22;
const LANES: FeedGroup[] = ["money", "customer", "alert", "other"];
const LANE_H = 15;
const PAD_T = 8;
const PAD_X = 10;
const PLOT_H = LANES.length * LANE_H;
const AXIS_Y = PAD_T + PLOT_H + 4;
const H = AXIS_Y + 18;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setW(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

interface Point {
  e: HistoryEntry;
  x: number;
  y: number;
  xs: number | null;
  clipped: boolean;
  fill: string;
}

/** Today 00–24 h: night band, "now" cursor, one dot per event, delay tails. */
export function Timeline({ events, now }: { events: HistoryEntry[]; now: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const day0 = startOfDay(now);
  const innerW = Math.max(0, w - PAD_X * 2);
  const x = (t: number) => PAD_X + Math.min(1, Math.max(0, (t - day0) / DAY)) * innerW;

  const points: Point[] = useMemo(() => {
    const inDay = (t: number | null) => t !== null && t >= day0 && t < day0 + DAY;
    return events
      .filter((e) => e.type !== "kpi" && (inDay(e.occurred_at) || inDay(e.shown_at) || inDay(e.ts)))
      .map((e) => {
        const m = typeMeta(e);
        const fact = factTime(e);
        const lane = LANES.indexOf(m.group);
        const delayed = e.shown_at !== null && e.shown_at - fact > 60;
        return {
          e,
          x: x(fact),
          y: PAD_T + lane * LANE_H + LANE_H / 2,
          xs: delayed ? x(e.shown_at!) : null,
          clipped: fact < day0,
          fill: m.fill,
        };
      })
      .sort((a, b) => a.x - b.x);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, day0, innerW]);

  useEffect(() => {
    if (active !== null && active >= points.length) setActive(null);
  }, [points.length, active]);

  const ticks = w < 520 ? [0, 6, 12, 18, 24] : [0, 3, 6, 9, 12, 15, 18, 21, 24];
  const nowX = x(now);

  const onMove = (ev: React.MouseEvent<SVGSVGElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const mx = ev.clientX - r.left;
    const my = ev.clientY - r.top;
    let best: number | null = null;
    let bestD = 16 * 16;
    points.forEach((p, i) => {
      const d = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setActive(best);
  };

  const onKey = (ev: React.KeyboardEvent<SVGSVGElement>) => {
    if (!points.length) return;
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
      ev.preventDefault();
      const dir = ev.key === "ArrowRight" ? 1 : -1;
      setActive((a) => (a === null ? (dir > 0 ? 0 : points.length - 1) : (a + dir + points.length) % points.length));
    } else if (ev.key === "Escape") {
      setActive(null);
    } else if (ev.key === "Home") {
      setActive(0);
    } else if (ev.key === "End") {
      setActive(points.length - 1);
    }
  };

  const ap = active !== null ? points[active] : null;

  return (
    <div>
      <div ref={ref} className="relative w-full">
        {w > 0 && (
          <svg
            width={w}
            height={H}
            role="group"
            tabIndex={0}
            aria-label={`Linha do tempo de hoje: ${points.length} eventos. Use as setas para percorrer.`}
            onMouseMove={onMove}
            onMouseLeave={() => setActive(null)}
            onKeyDown={onKey}
            onBlur={() => setActive(null)}
            className="block rounded-md"
          >
            {/* plot background */}
            <rect x={PAD_X} y={PAD_T - 4} width={innerW} height={PLOT_H + 8} rx={4} fill="#1c2026" opacity={0.55} />
            {/* night bands */}
            {[
              [0, NIGHT_END_H],
              [NIGHT_START_H, 24],
            ].map(([a, b]) => (
              <rect
                key={a}
                x={x(day0 + a * 3600)}
                y={PAD_T - 4}
                width={x(day0 + b * 3600) - x(day0 + a * 3600)}
                height={PLOT_H + 8}
                fill="var(--night)"
                opacity={0.08}
              />
            ))}
            {/* lane guides */}
            {LANES.map((_, i) => (
              <line
                key={i}
                x1={PAD_X}
                x2={PAD_X + innerW}
                y1={PAD_T + i * LANE_H + LANE_H / 2}
                y2={PAD_T + i * LANE_H + LANE_H / 2}
                stroke="#2a2f37"
                strokeWidth={1}
                opacity={0.6}
              />
            ))}
            {/* future = dimmed */}
            <rect x={nowX} y={PAD_T - 4} width={Math.max(0, PAD_X + innerW - nowX)} height={PLOT_H + 8} fill="#0d0f12" opacity={0.45} />

            {/* ticks */}
            {ticks.map((h) => (
              <g key={h}>
                <line x1={x(day0 + h * 3600)} x2={x(day0 + h * 3600)} y1={AXIS_Y - 3} y2={AXIS_Y} stroke="#2a2f37" />
                <text
                  x={x(day0 + h * 3600)}
                  y={AXIS_Y + 12}
                  textAnchor={h === 0 ? "start" : h === 24 ? "end" : "middle"}
                  className="fill-muted font-mono"
                  fontSize={11}
                >
                  {String(h).padStart(2, "0")}h
                </text>
              </g>
            ))}

            {/* delay tails: fact → shown */}
            {points.map((p) =>
              p.xs !== null ? (
                <line
                  key={`t${p.e.id}`}
                  x1={p.x}
                  x2={p.xs}
                  y1={p.y}
                  y2={p.y}
                  stroke={p.fill}
                  strokeWidth={2}
                  strokeLinecap="round"
                  opacity={0.35}
                />
              ) : null,
            )}
            {points.map((p) =>
              p.xs !== null ? (
                <line key={`s${p.e.id}`} x1={p.xs} x2={p.xs} y1={p.y - 4} y2={p.y + 4} stroke={p.fill} strokeWidth={1.5} opacity={0.7} />
              ) : null,
            )}

            {/* now cursor */}
            <line x1={nowX} x2={nowX} y1={PAD_T - 6} y2={AXIS_Y} stroke="#e6e9ef" strokeWidth={1.25} opacity={0.7} />
            <circle cx={nowX} cy={PAD_T - 6} r={2.5} fill="#e6e9ef" />

            {/* dots */}
            {points.map((p, i) => {
              const never = p.e.shown_at === null;
              const on = i === active;
              return (
                <g key={p.e.id}>
                  {on && <circle cx={p.x} cy={p.y} r={8} fill="none" stroke="#e6e9ef" strokeWidth={1.5} />}
                  {p.clipped ? (
                    <path d={`M${p.x + 1} ${p.y - 5} L${p.x - 4} ${p.y} L${p.x + 1} ${p.y + 5} Z`} fill={p.fill} />
                  ) : (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={on ? 5 : 4}
                      fill={never ? "#15181d" : p.fill}
                      stroke={p.fill}
                      strokeWidth={never ? 1.5 : 0}
                    />
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {w === 0 && <div style={{ height: H }} />}

        {ap && <Tip p={ap} w={w} />}
      </div>

      <Legend />
    </div>
  );
}

function Tip({ p, w }: { p: Point; w: number }) {
  const m = typeMeta(p.e);
  const fact = factTime(p.e);
  const left = Math.min(Math.max(p.x, 110), Math.max(110, w - 110));
  const tone = latencyTone(p.e.latency_s);
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 w-[220px] -translate-x-1/2 -translate-y-full rounded-lg border border-edge bg-surface2 px-3 py-2 shadow-xl"
      style={{ left, top: p.y - 10 }}
    >
      <div className="flex items-center gap-1.5 t-eyebrow text-muted">
        <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
        {m.label} · {p.clipped ? dayLabel(fact) + " " : ""}
        {clock(fact)}
      </div>
      <div className="mt-0.5 truncate text-body text-ink">{p.e.summary || "—"}</div>
      <div className="mt-0.5 text-meta text-muted">
        {p.e.shown_at ? (
          <>
            exibido {clock(p.e.shown_at)} · <span className={LATENCY_TEXT[tone]}>{dur(p.e.latency_s)}</span>
          </>
        ) : (
          "nunca exibido"
        )}
      </div>
    </div>
  );
}

function Legend() {
  const items = [
    { c: "bg-brand", l: "Pagamento" },
    { c: "bg-info", l: "Cliente" },
    { c: "bg-warn", l: "Alerta" },
    { c: "bg-night", l: "Lembrete" },
  ];
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-2.5 text-meta text-muted">
      {items.map((i) => (
        <span key={i.l} className="flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${i.c}`} />
          {i.l}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="h-[2px] w-4 rounded bg-muted/60" />
        atraso até exibir
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-3 rounded-sm bg-night/25" />
        noite
      </span>
    </div>
  );
}
