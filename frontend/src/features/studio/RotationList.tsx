import { useEffect, useRef, useState } from "react";
import { Reorder, useDragControls } from "framer-motion";
import type { BgLayer, BgMode, DigestMetric, RGB, SceneStyle, Slide } from "../../lib/types";
import { ago, compactBrl, clock, secs } from "../../lib/format";
import { useServerNow } from "../../hooks/useTicker";
import { IconChevronDown, IconChevronUp, IconClear, IconClock, IconKpi, IconText } from "../../components/icons";
import { Card, btnNeutral } from "../ops/ui";
import {
  BG_MODES,
  CLOCK_COLOR,
  DEFAULT_METRIC_COLOR,
  METRIC_COLORS,
  TODAY_COLOR,
  bg,
  newId,
  rgbCss,
} from "./model";
import { ColorPicker, Toggle } from "./VisualPanel";
import { IconPicker, autoIcon } from "./IconPicker";

export function Spark({ values, rgb, w = 64, h = 18 }: { values?: number[]; rgb: RGB; w?: number; h?: number }) {
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 1 - ((v - min) / span) * (h - 2)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="shrink-0">
      <polyline points={pts} fill="none" stroke={rgbCss(rgb)} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" opacity={0.9} />
    </svg>
  );
}

export interface SlideCtx {
  available: DigestMetric[];
  receivedMinor: number;
  payments: number;
  maxAgeH: number;
  style: SceneStyle;
}

export function slideColor(s: Slide): RGB {
  switch (s.kind) {
    case "clock":
      return CLOCK_COLOR;
    case "today":
      return TODAY_COLOR;
    case "metric":
      return s.color ?? METRIC_COLORS[s.metric] ?? DEFAULT_METRIC_COLOR;
    case "text":
      return s.color ?? [210, 210, 200];
  }
}

export function slideLabel(s: Slide, available: DigestMetric[] = []): string {
  switch (s.kind) {
    case "clock":
      return "Relógio";
    case "today":
      return "Hoje";
    case "metric":
      return available.find((m) => m.metric === s.metric)?.label ?? s.metric;
    case "text":
      return s.label ? `Texto · ${s.label}` : "Texto livre";
  }
}

const DWELLS = [3000, 4000, 5000, 8000, 10000, 12000, 15000];

/** Rotation: ordered slide cards — drag (handle) or keyboard (↑/↓ buttons, Alt+↑/↓). */
export function RotationList({
  slides,
  onChange,
  ctx,
  selected,
  onSelect,
  onAdded,
}: {
  slides: Slide[];
  onChange: (s: Slide[]) => void;
  ctx: SlideCtx;
  selected: string | null;
  onSelect: (id: string | null, index: number) => void;
  onAdded: (index: number) => void;
}) {
  const [focusAfterMove, setFocusAfterMove] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (!focusAfterMove) return;
    listRef.current?.querySelector<HTMLElement>(`[data-move="${focusAfterMove}"]`)?.focus();
    setFocusAfterMove(null);
  }, [focusAfterMove, slides]);

  const move = (id: string, dir: -1 | 1) => {
    const i = slides.findIndex((s) => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= slides.length) return;
    const next = [...slides];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
    onSelect(id, j);
    const target = j === 0 ? "down" : j === slides.length - 1 ? "up" : dir < 0 ? "up" : "down";
    setFocusAfterMove(`${id}:${target}`);
  };
  const patch = (id: string, f: (s: Slide) => Slide) => onChange(slides.map((s) => (s.id === id ? f(s) : s)));
  const remove = (id: string) => onChange(slides.filter((s) => s.id !== id));
  const add = (s: Slide) => {
    onChange([...slides, s]);
    onSelect(s.id, slides.length);
    onAdded(slides.length);
  };

  return (
    <Card
      id="rotation"
      title="Roda"
      aside={<span className="t-meta"><span className="font-mono">{slides.length}</span> {slides.length === 1 ? "tela" : "telas"}</span>}
    >
      <p className="mb-3 flex items-start gap-2 rounded-md bg-surface2/60 px-2.5 py-1.5 text-meta text-muted">
        <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-danger" aria-hidden="true" />
        Incidentes abertos entram sempre primeiro, automaticamente — não precisam estar na roda.
      </p>

      <Reorder.Group
        ref={listRef}
        axis="y"
        values={slides}
        onReorder={onChange}
        className="flex flex-col gap-2"
        aria-label="Telas da roda, em ordem"
      >
        {slides.map((s, i) => (
          <SlideCard
            key={s.id}
            slide={s}
            index={i}
            total={slides.length}
            ctx={ctx}
            open={selected === s.id}
            onSelect={() => onSelect(selected === s.id ? null : s.id, i)}
            onMove={(d) => move(s.id, d)}
            onPatch={(f) => patch(s.id, f)}
            onRemove={() => remove(s.id)}
          />
        ))}
      </Reorder.Group>
      {slides.length === 0 && (
        <div className="rounded-lg border border-dashed border-edge px-3 py-6 text-center text-body text-muted">
          Roda vazia — adicione uma tela abaixo.
        </div>
      )}

      <AddSlide slides={slides} ctx={ctx} onAdd={add} />
    </Card>
  );
}

function SlideCard({
  slide,
  index,
  total,
  ctx,
  open,
  onSelect,
  onMove,
  onPatch,
  onRemove,
}: {
  slide: Slide;
  index: number;
  total: number;
  ctx: SlideCtx;
  open: boolean;
  onSelect: () => void;
  onMove: (d: -1 | 1) => void;
  onPatch: (f: (s: Slide) => Slide) => void;
  onRemove: () => void;
}) {
  const controls = useDragControls();
  const now = useServerNow();
  const rgb = slideColor(slide);
  const metric = slide.kind === "metric" ? ctx.available.find((m) => m.metric === slide.metric) : undefined;
  const stale = metric ? metric.stale || !metric.ts || now - metric.ts > ctx.maxAgeH * 3600 : false;

  const value =
    slide.kind === "clock"
      ? clock(now)
      : slide.kind === "today"
        ? compactBrl(ctx.receivedMinor)
        : slide.kind === "metric"
          ? (metric?.display ?? "—")
          : slide.text || "—";
  const sub =
    slide.kind === "clock"
      ? "data + hora + barra do minuto"
      : slide.kind === "today"
        ? ctx.payments
          ? `${ctx.payments} pagamentos hoje`
          : "oculto enquanto não houver pagamento"
        : slide.kind === "metric"
          ? metric?.ts
            ? `atualizado ${ago(metric.ts, now)}`
            : "sem valor"
          : slide.context || "";

  const Icon = slide.kind === "clock" ? IconClock : slide.kind === "metric" ? IconKpi : slide.kind === "text" ? IconText : null;
  const dwell = slide.ms ?? ctx.style.slot_ms;

  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      onMove(e.key === "ArrowUp" ? -1 : 1);
    }
  };

  return (
    <Reorder.Item
      value={slide}
      dragListener={false}
      dragControls={controls}
      layout="position"
      onKeyDown={onKey}
      className={`relative rounded-lg border bg-surface2/50 ${open ? "border-brand/45 bg-surface2/80" : "border-edge"}`}
      whileDrag={{ scale: 1.02, boxShadow: "0 12px 30px rgba(0,0,0,0.45)", zIndex: 10 }}
    >
      <span aria-hidden="true" className="absolute inset-y-2 left-0 w-[3px] rounded-r" style={{ background: rgbCss(rgb, 0.9) }} />
      <div className="flex items-center gap-2 py-2 pl-2 pr-1.5">
        <button
          type="button"
          aria-label={`Arrastar ${slideLabel(slide, ctx.available)}`}
          title="Arrastar para reordenar"
          onPointerDown={(e) => controls.start(e)}
          className="flex h-10 w-6 shrink-0 cursor-grab sm:h-8 sm:w-5 touch-none items-center justify-center rounded text-muted hover:text-ink active:cursor-grabbing"
        >
          <svg width="8" height="14" viewBox="0 0 8 14" aria-hidden="true">
            {[1, 5, 9, 13].map((y) => (
              <g key={y}>
                <circle cx="2" cy={y} r="1.1" fill="currentColor" />
                <circle cx="6" cy={y} r="1.1" fill="currentColor" />
              </g>
            ))}
          </svg>
        </button>
        <span className="hidden w-4 shrink-0 text-center font-mono text-meta text-muted sm:inline">{index + 1}</span>

        <button
          type="button"
          onClick={onSelect}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-0.5 text-left"
        >
          <span
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-meta font-semibold sm:flex"
            style={{ background: rgbCss(rgb, 0.12), color: rgbCss(rgb) }}
            aria-hidden="true"
          >
            {Icon ? <Icon className="h-4 w-4" /> : "R$"}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-col sm:flex-row sm:items-baseline sm:gap-2">
              <span className="truncate text-body text-ink">{slideLabel(slide, ctx.available)}</span>
              <span className="truncate font-mono text-body font-semibold" style={{ color: rgbCss(rgb) }}>
                {value}
              </span>
            </span>
            <span className={`${stale ? "flex" : "hidden sm:flex"} min-w-0 items-center gap-1.5 text-meta text-muted`}>
              <span className="hidden truncate sm:inline">{sub}</span>
              {stale && (
                <span className="shrink-0 whitespace-nowrap rounded border border-warn/35 bg-warn/10 px-1.5 text-meta text-warn">
                  desatualizado · fora da roda
                </span>
              )}
            </span>
          </span>
          {slide.kind === "metric" && slide.spark && (
            <span className="hidden sm:block">
              <Spark values={metric?.spark} rgb={rgb} w={44} />
            </span>
          )}
          <span className="hidden shrink-0 font-mono text-meta text-muted sm:inline">{secs(dwell)}</span>
          {slide.bg !== undefined && (
            <span className="hidden shrink-0 rounded border border-night/35 px-1 text-meta text-night sm:inline" title="Fundo próprio">
              {slide.bg ? BG_MODES.find((b) => b.mode === slide.bg!.mode)?.label : "sem fundo"}
            </span>
          )}
        </button>

        <div className="flex shrink-0">
          <button
            type="button"
            data-move={`${slide.id}:up`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
            aria-label={`Subir ${slideLabel(slide, ctx.available)}`}
            className="flex h-10 w-9 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink sm:h-8 sm:w-7 disabled:opacity-25"
          >
            <IconChevronUp className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-move={`${slide.id}:down`}
            disabled={index === total - 1}
            onClick={() => onMove(1)}
            aria-label={`Descer ${slideLabel(slide, ctx.available)}`}
            className="flex h-10 w-9 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink sm:h-8 sm:w-7 disabled:opacity-25"
          >
            <IconChevronDown className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remover ${slideLabel(slide, ctx.available)}`}
            className="flex h-10 w-9 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink sm:h-8 sm:w-7"
          >
            <IconClear className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {open && <SlideEditor slide={slide} ctx={ctx} onPatch={onPatch} />}
    </Reorder.Item>
  );
}

const fieldCls =
  "w-full rounded-md border border-edge bg-surface px-2 py-1.5 font-mono text-body uppercase text-ink placeholder:normal-case placeholder:text-muted";

function SlideEditor({ slide, ctx, onPatch }: { slide: Slide; ctx: SlideCtx; onPatch: (f: (s: Slide) => Slide) => void }) {
  const bgValue = slide.bg === undefined ? "inherit" : slide.bg === null ? "none" : slide.bg.mode;
  const setBgOverride = (v: string) =>
    onPatch((s) => {
      const next = { ...s } as Slide;
      if (v === "inherit") delete next.bg;
      else if (v === "none") next.bg = null;
      else {
        const base: BgLayer = ctx.style.bg ?? (bg("matrix", [0, 255, 70], 40) as BgLayer);
        next.bg = { ...base, mode: v as BgMode };
      }
      return next;
    });

  return (
    <div className="flex flex-col gap-3 border-t border-edge px-3 pb-3 pt-3">
      {slide.kind === "text" && (
        <div className="grid grid-cols-3 gap-2">
          <label className="t-field">
            Rótulo
            <input
              className={fieldCls}
              maxLength={10}
              value={slide.label}
              placeholder="META"
              onChange={(e) => onPatch((s) => ({ ...(s as typeof slide), label: e.target.value.toUpperCase() }))}
            />
          </label>
          <label className="t-field">
            Texto
            <input
              className={fieldCls}
              maxLength={11}
              value={slide.text}
              placeholder="100K"
              onChange={(e) => onPatch((s) => ({ ...(s as typeof slide), text: e.target.value.toUpperCase() }))}
            />
          </label>
          <label className="t-field">
            Contexto
            <input
              className={fieldCls}
              maxLength={10}
              value={slide.context ?? ""}
              placeholder="META"
              onChange={(e) => onPatch((s) => ({ ...(s as typeof slide), context: e.target.value.toUpperCase() }))}
            />
          </label>
        </div>
      )}

      {slide.kind !== "clock" && (
        <div>
          <div className="mb-1.5 text-meta text-muted">Ícone no painel</div>
          <IconPicker
            value={slide.icon}
            auto={autoIcon(slide.kind, slide.kind === "metric" ? slide.metric : undefined)}
            rgb={slideColor(slide)}
            onChange={(icon) =>
              onPatch((s) => {
                const next = { ...s };
                if (icon) next.icon = icon;
                else delete next.icon;
                return next;
              })
            }
          />
        </div>
      )}

      {(slide.kind === "metric" || slide.kind === "text") && (
        <div>
          <div className="mb-1.5 text-meta text-muted">Cor</div>
          <ColorPicker
            label="Cor da tela"
            value={slideColor(slide)}
            onChange={(c) => onPatch((s) => ({ ...(s as typeof slide), color: c }))}
          />
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="t-field">
          Tempo nesta tela
          <select
            value={slide.ms ?? ""}
            onChange={(e) =>
              onPatch((s) => {
                const next = { ...s };
                if (e.target.value) next.ms = Number(e.target.value);
                else delete next.ms;
                return next;
              })
            }
            className="mt-0.5 w-full rounded-md border border-edge bg-surface px-2 py-1.5 text-body text-ink"
          >
            <option value="">Padrão ({secs(ctx.style.slot_ms)})</option>
            {DWELLS.map((d) => (
              <option key={d} value={d}>
                {secs(d)}
              </option>
            ))}
          </select>
        </label>
        <label className="t-field">
          Fundo desta tela
          <select
            value={bgValue}
            onChange={(e) => setBgOverride(e.target.value)}
            className="mt-0.5 w-full rounded-md border border-edge bg-surface px-2 py-1.5 text-body text-ink"
          >
            <option value="inherit">Igual à cena</option>
            <option value="none">Sem fundo</option>
            {BG_MODES.filter((b) => b.mode !== "none").map((b) => (
              <option key={b.mode} value={b.mode}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {slide.kind === "metric" && <GoalField slide={slide} ctx={ctx} onPatch={onPatch} />}

      {slide.kind === "metric" && (
        <Toggle
          on={!!slide.spark && !slide.goal}
          onChange={(v) => onPatch((s) => ({ ...(s as typeof slide), spark: v }))}
          label="Gráfico"
          hint={slide.goal ? "Com meta definida, o painel mostra a barra da meta." : "Linha com os últimos valores no lugar da barra."}
        />
      )}
    </div>
  );
}

/** Meta da métrica: em reais para moeda (o servidor guarda centavos). */
function GoalField({ slide, ctx, onPatch }: {
  slide: Extract<Slide, { kind: "metric" }>;
  ctx: SlideCtx;
  onPatch: (f: (s: Slide) => Slide) => void;
}) {
  const m = ctx.available.find((a) => a.metric === slide.metric);
  const money = m?.unit === "currency";
  const shown = slide.goal ? (money ? slide.goal / 100 : slide.goal) : "";
  const value = typeof m?.value === "number" ? m.value : null;
  const pct = slide.goal && value !== null ? Math.floor((value * 100) / slide.goal) : null;
  return (
    <label className="t-field block">
      Meta {money ? "(R$)" : ""}
      <div className="mt-1 flex items-center gap-2">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          className="w-36 rounded-md border border-edge bg-surface px-2 py-1.5 font-mono text-body text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
          placeholder={money ? "100000" : "—"}
          value={shown}
          onChange={(e) =>
            onPatch((s) => {
              const next = { ...(s as typeof slide) };
              const n = Number(e.target.value);
              if (!e.target.value || !Number.isFinite(n) || n <= 0) delete next.goal;
              else next.goal = Math.round(money ? n * 100 : n);
              return next;
            })
          }
        />
        {pct !== null && (
          <span className="text-meta text-ink">
            <span className="font-mono">{pct}%</span> <span className="text-muted">· o painel comemora a cada 10% a partir de 50%</span>
          </span>
        )}
      </div>
    </label>
  );
}

function AddSlide({ slides, ctx, onAdd }: { slides: Slide[]; ctx: SlideCtx; onAdd: (s: Slide) => void }) {
  const now = useServerNow();
  const [metricsOpen, setMetricsOpen] = useState(false);
  const hasClock = slides.some((s) => s.kind === "clock");
  const hasToday = slides.some((s) => s.kind === "today");
  const used = new Set(slides.filter((s) => s.kind === "metric").map((s) => (s as { metric: string }).metric));

  return (
    <div className="mt-3 border-t border-edge pt-3">
      <div className="t-field mb-2">Adicionar tela</div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnNeutral} disabled={hasClock} title={hasClock ? "já está na roda" : undefined} onClick={() => onAdd({ id: newId(), kind: "clock" })}>
          <IconClock className="h-3.5 w-3.5" /> Relógio
        </button>
        <button type="button" className={btnNeutral} disabled={hasToday} title={hasToday ? "já está na roda" : undefined} onClick={() => onAdd({ id: newId(), kind: "today" })}>
          <span className="text-meta font-semibold">R$</span> Hoje
        </button>
        <button
          type="button"
          className={`${btnNeutral} ${metricsOpen ? "border-brand/50" : ""}`}
          aria-expanded={metricsOpen}
          aria-controls="add-metric-list"
          onClick={() => setMetricsOpen((v) => !v)}
        >
          <IconKpi className="h-3.5 w-3.5" /> Métrica {metricsOpen ? "▾" : "▸"}
        </button>
        <button
          type="button"
          className={btnNeutral}
          onClick={() => onAdd({ id: newId(), kind: "text", label: "META", text: "100K", context: "META" })}
        >
          <IconText className="h-3.5 w-3.5" /> Texto livre
        </button>
      </div>

      {metricsOpen && (
        <ul id="add-metric-list" className="mt-2 flex flex-col gap-1 rounded-lg border border-edge bg-surface2/40 p-1.5">
          {ctx.available.map((m) => {
            const inUse = used.has(m.metric);
            const stale = m.stale || !m.ts || now - m.ts > ctx.maxAgeH * 3600;
            const rgb = METRIC_COLORS[m.metric] ?? DEFAULT_METRIC_COLOR;
            return (
              <li key={m.metric}>
                <button
                  type="button"
                  disabled={inUse}
                  onClick={() => {
                    onAdd({ id: newId(), kind: "metric", metric: m.metric, spark: !!m.spark?.length });
                    setMetricsOpen(false);
                  }}
                  className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate text-body text-ink">{m.label}</span>
                      <span className="font-mono text-body font-semibold" style={{ color: rgbCss(rgb) }}>
                        {m.display}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 text-meta text-muted">
                      {m.ts ? `atualizado ${ago(m.ts, now)}` : "sem valor"}
                      {stale && <span className="text-warn">· desatualizado</span>}
                      {inUse && <span>· na roda</span>}
                    </span>
                  </span>
                  <Spark values={m.spark} rgb={rgb} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
