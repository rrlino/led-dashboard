import { memo, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { LedMirror } from "../../mirror/LedMirror";
import type { NowBeat } from "../../mirror/types";
import type { BgLayer, BgMode, RGB, SceneStyle, Transition } from "../../lib/types";
import { Card } from "../ops/ui";
import { secs } from "../../lib/format";
import { BG_MODES, PALETTE, PAYMENT_HERALDS, TRANSITIONS, bg, hexRgb, rgbCss, rgbHex } from "./model";
import type { PaymentHerald } from "../../lib/types";

const T0 = Date.now() / 1000;

/** Animated background thumbnail: a digest beat with only the bg layer. */
export const BgThumb = memo(function BgThumb({ layer }: { layer: BgLayer | null }) {
  const beat = useMemo(
    () =>
      ({
        kind: "digest",
        started_at: T0,
        duration_ms: 0,
        params: { slots: [{ label: "", hero: "", context: "", r: 0, g: 0, b: 0 }], bg: layer, outline: 0 },
      }) as unknown as NowBeat,
    [layer],
  );
  return <LedMirror beat={beat} glow={false} className="!rounded-md !border-0 !p-0 !shadow-none" />;
});

export function Toggle({
  on,
  onChange,
  label,
  hint,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex w-full items-center gap-3 rounded-lg px-1 py-1.5 text-left hover:bg-surface2/50"
    >
      <span
        className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
          on ? "border-brand/50 bg-brand/30" : "border-edge bg-surface"
        }`}
      >
        <span
          className={`absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full transition-[left] ${
            on ? "left-[18px] bg-brand" : "left-[2px] bg-muted"
          }`}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-body text-ink">{label}</span>
        {hint && <span className="t-meta block">{hint}</span>}
      </span>
    </button>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  format,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const id = `sl-${label.replace(/\W+/g, "-")}`;
  return (
    <div className={disabled ? "opacity-40" : undefined}>
      <div className="mb-1 flex items-baseline justify-between">
        <label htmlFor={id} className="t-field">
          {label}
        </label>
        <span className="font-mono text-meta text-ink">{format(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-brand"
      />
    </div>
  );
}

export function ColorPicker({
  value,
  onChange,
  label,
}: {
  value: RGB;
  onChange: (c: RGB) => void;
  label: string;
}) {
  const isCustom = !PALETTE.some((p) => p.rgb.join() === value.join());
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {PALETTE.map((p) => {
        const on = p.rgb.join() === value.join();
        return (
          <button
            key={p.name}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={p.name}
            title={p.name}
            onClick={() => onChange(p.rgb)}
            className={`h-7 w-7 rounded-full border-2 transition-transform hover:scale-110 ${
              on ? "border-ink" : "border-transparent"
            }`}
            style={{ background: rgbCss(p.rgb), boxShadow: on ? `0 0 10px ${rgbCss(p.rgb, 0.55)}` : undefined }}
          />
        );
      })}
      <label
        title="Cor personalizada"
        className={`relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-2 text-meta ${
          isCustom ? "border-ink" : "border-edge"
        }`}
        style={{ background: isCustom ? rgbCss(value) : "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)" }}
      >
        <span className="sr-only">Cor personalizada</span>
        <input
          type="color"
          value={rgbHex(value)}
          onChange={(e) => onChange(hexRgb(e.target.value))}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}

export function TransitionThumb({ t }: { t: Transition }) {
  return (
    <div className={`tr-thumb tr-${t} h-10 w-full rounded-md bg-black`} aria-hidden="true">
      <div className="tr-a flex items-center justify-center bg-[#062a12] font-mono text-body font-semibold text-brand">12</div>
      <div className="tr-b flex items-center justify-center bg-[#071a33] font-mono text-body font-semibold text-info">R$</div>
    </div>
  );
}

/** Layers: background effect, its color/intensity/speed, plates, transition, timing, celebrate. */
export function VisualPanel({ style, onChange }: { style: SceneStyle; onChange: (s: SceneStyle) => void }) {
  const layer = style.bg;
  const mode: BgMode = layer?.mode ?? "none";
  const color: RGB = layer ? [layer.r, layer.g, layer.b] : [0, 255, 70];
  const setBg = (patch: Partial<BgLayer>) => {
    if (!layer) return;
    onChange({ ...style, bg: { ...layer, ...patch } });
  };

  // Thumbnails share the current color/dim so the picker previews *your* look.
  const thumbs = useMemo(
    () => BG_MODES.map((m) => ({ ...m, layer: bg(m.mode, color, Math.max(layer?.dim ?? 40, 30), layer?.speed ?? 100) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [color.join(), layer?.dim, layer?.speed],
  );

  return (
    <Card id="visual" title="Visual">
      <div className="flex flex-col gap-5">
        {/* Background */}
        <fieldset>
          <legend className="t-field mb-2">Fundo animado (atrás da informação)</legend>
          <div role="radiogroup" aria-label="Fundo" className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {thumbs.map((m) => {
              const on = m.mode === mode;
              return (
                <button
                  key={m.mode}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() =>
                    onChange({
                      ...style,
                      bg: m.mode === "none" ? null : { ...(m.layer as BgLayer), dim: layer?.dim ?? 40, speed: layer?.speed ?? 100 },
                    })
                  }
                  className={`group flex flex-col gap-1.5 rounded-lg border p-1.5 text-left transition-colors ${
                    on ? "border-brand/60 bg-brand/[0.06]" : "border-edge hover:border-muted"
                  }`}
                >
                  {m.mode === "none" ? (
                    <div className="flex aspect-square w-full items-center justify-center rounded-md bg-black text-meta text-muted">
                      sem fundo
                    </div>
                  ) : (
                    <BgThumb layer={m.layer} />
                  )}
                  <span className={`px-0.5 text-meta ${on ? "text-ink" : "text-muted"}`}>{m.label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className={`grid gap-4 sm:grid-cols-2 ${layer ? "" : "pointer-events-none opacity-40"}`} aria-disabled={!layer}>
          <div className="sm:col-span-2">
            <div className="t-field mb-2">Cor do fundo</div>
            <ColorPicker label="Cor do fundo" value={color} onChange={(c) => setBg({ r: c[0], g: c[1], b: c[2] })} />
          </div>
          <Slider
            label="Intensidade"
            value={layer?.dim ?? 40}
            min={10}
            max={80}
            format={(v) => `${v}\u202F%`}
            onChange={(v) => setBg({ dim: v })}
            disabled={!layer}
          />
          <Slider
            label="Velocidade"
            value={layer?.speed ?? 100}
            min={25}
            max={300}
            step={5}
            format={(v) => `${v}\u202F%`}
            onChange={(v) => setBg({ speed: v })}
            disabled={!layer}
          />
        </div>

        <Toggle
          on={style.outline}
          onChange={(v) => onChange({ ...style, outline: v })}
          label="Placas atrás do texto"
          hint="Caixas escuras sob os números para ler bem por cima do fundo."
        />

        {/* Transition */}
        <fieldset>
          <legend className="t-field mb-2">Transição entre telas</legend>
          <div role="radiogroup" aria-label="Transição" className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {TRANSITIONS.map((t) => {
              const on = t.t === style.transition;
              return (
                <button
                  key={t.t}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  title={t.hint}
                  onClick={() => onChange({ ...style, transition: t.t })}
                  className={`flex flex-col gap-1.5 rounded-lg border p-1.5 text-left transition-colors ${
                    on ? "border-brand/60 bg-brand/[0.06]" : "border-edge hover:border-muted"
                  }`}
                >
                  <TransitionThumb t={t.t} />
                  <span className={`px-0.5 text-meta ${on ? "text-ink" : "text-muted"}`}>{t.label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Slider
            label="Duração da transição"
            value={style.trans_ms}
            min={150}
            max={1500}
            step={50}
            format={(v) => secs(v)}
            onChange={(v) => onChange({ ...style, trans_ms: v })}
            disabled={style.transition === "cut"}
          />
          <Slider
            label="Tempo por tela"
            value={style.slot_ms}
            min={3000}
            max={15000}
            step={500}
            format={(v) => secs(v)}
            onChange={(v) => onChange({ ...style, slot_ms: v })}
          />
        </div>

        <Toggle
          on={style.celebrate}
          onChange={(v) => onChange({ ...style, celebrate: v })}
          label="Comemorar pagamentos"
          hint="Anúncios de pagamento e cliente novo ganham brilhos na cor deles."
        />

        <HeraldPicker
          value={style.payment_herald ?? "jackpot"}
          onChange={(h) => onChange({ ...style, payment_herald: h })}
        />
      </div>
    </Card>
  );
}

/** Cartão de pagamento de exemplo — o mesmo que o servidor monta (PAGO +140 EXEMPLO). */
function paymentBeat(herald: PaymentHerald, startedAt: number): NowBeat {
  return {
    kind: "announcement",
    started_at: startedAt,
    duration_ms: 9300,
    params: {
      tag: "PAGO", glyph: "R$", hero: "+140", steps: ["+35", "+70", "+105", "+140"],
      steps_ms: [250, 180, 150, 920], context: "EXEMPLO", words: "", r: 0, g: 255, b: 70,
      bar_pct: -1, strobe: 1, hold_ms: 5000, sparkle: 0,
      ...(herald === "classic" ? {} : { herald }),
    },
  } as NowBeat;
}

/** Miniatura que repete só a abertura (0–1,8 s) a cada 2,4 s. */
const HeraldThumb = memo(function HeraldThumb({ herald }: { herald: PaymentHerald }) {
  const [startedAt, setStartedAt] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = window.setInterval(() => setStartedAt(Date.now() / 1000), 2400);
    return () => window.clearInterval(id);
  }, []);
  const beat = useMemo(() => paymentBeat(herald, startedAt), [herald, startedAt]);
  return <LedMirror beat={beat} size={84} glow={false} />;
});

function HeraldPicker({ value, onChange }: { value: PaymentHerald; onChange: (h: PaymentHerald) => void }) {
  const [testing, setTesting] = useState(false);
  const test = async () => {
    setTesting(true);
    try {
      await api.testPayment(value);
      toast.success("Pagamento de teste no painel — não conta no dia");
    } catch (e) {
      toast.error("Não consegui mostrar no painel", { description: e instanceof Error ? e.message : "sem conexão" });
    } finally {
      window.setTimeout(() => setTesting(false), 1200);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <div className="t-field !mb-0">Abertura do pagamento</div>
        <button
          type="button"
          onClick={test}
          disabled={testing}
          className="rounded-md border border-edge px-2.5 py-1 text-meta text-muted transition-colors hover:border-brand/60 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50"
        >
          {testing ? "Mostrando…" : "Testar no painel"}
        </button>
      </div>
      <div role="radiogroup" aria-label="Abertura do pagamento" className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {PAYMENT_HERALDS.map((h) => {
          const on = h.key === value;
          return (
            <button
              key={h.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(h.key)}
              title={h.hint}
              className={`flex min-w-0 flex-col items-center gap-1 rounded-lg border p-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${
                on ? "border-brand/70 bg-brand/10" : "border-edge bg-surface2/50 hover:border-muted/60"
              }`}
            >
              <HeraldThumb herald={h.key} />
              <span className={`text-meta ${on ? "text-ink" : "text-muted"}`}>{h.label}</span>
            </button>
          );
        })}
      </div>
      <div className="text-meta text-muted">
        {PAYMENT_HERALDS.find((h) => h.key === value)?.hint} · os primeiros 1,8 s do cartão de pagamento
      </div>
    </div>
  );
}
