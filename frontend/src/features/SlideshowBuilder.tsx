import { useState } from "react";
import { useSend } from "../hooks/useSend";
import { api } from "../lib/api";
import { ANIMATION_MODES, COLOR_PRESETS, type AnimationMode, type ColorPreset } from "../lib/types";
import { ANIM_LABEL, COLOR_LABEL } from "../components/pickers";
import { inputCls } from "../components/fields";
import { dur } from "../lib/format";
import { IconChevronDown, IconChevronUp, IconClear } from "../components/icons";
import { PageHeader, btnNeutral, btnSend } from "./ops/ui";

type SlideType = "text" | "kpi" | "mode" | "image";

interface Slide {
  id: string;
  type: SlideType;
  data: Record<string, unknown>;
  duration: number;
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const TYPE_LABEL: Record<SlideType, string> = {
  text: "Texto",
  kpi: "Número",
  mode: "Animação",
  image: "Imagem",
};

const TEMPLATES: { label: string; slide: Omit<Slide, "id"> }[] = [
  { label: "Texto", slide: { type: "text", data: { text: "OLÁ", color: [255, 255, 255] }, duration: 10 } },
  { label: "Número", slide: { type: "kpi", data: { label: "TOTAL", value: "100", color: "green" }, duration: 10 } },
  { label: "Animação", slide: { type: "mode", data: { mode: "rainbow", speed: 0.05 }, duration: 15 } },
];

const STARTER: Slide[] = [
  { id: uid(), type: "text", data: { text: "BOM DIA", color: [255, 220, 80] }, duration: 8 },
  { id: uid(), type: "kpi", data: { label: "HUMOR", value: "+10", color: "green" }, duration: 8 },
  { id: uid(), type: "mode", data: { mode: "fire", speed: 0.05 }, duration: 10 },
];

export function SlideshowBuilder() {
  const [slides, setSlides] = useState<Slide[]>(STARTER);
  const [intervalSec, setIntervalSec] = useState(10);
  const [loop, setLoop] = useState(true);

  const addSlide = (tpl: Omit<Slide, "id">) => setSlides((cur) => [...cur, { ...tpl, id: uid() }]);
  const removeSlide = (id: string) => setSlides((cur) => cur.filter((s) => s.id !== id));
  const move = (idx: number, dir: -1 | 1) =>
    setSlides((cur) => {
      const next = [...cur];
      const j = idx + dir;
      if (j < 0 || j >= next.length) return cur;
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  const patch = (id: string, fn: (s: Slide) => Slide) =>
    setSlides((cur) => cur.map((s) => (s.id === id ? fn(s) : s)));

  const startMutation = useSend(() =>
      api.queue({
        items: slides.map((s) => ({ type: s.type, data: s.data, duration: s.duration })),
        interval: intervalSec,
        loop,
      }), { ok: "Sequência no painel" });

  return (
    <div>
      <PageHeader title="Sequência" subtitle="Vários itens em seguida no painel, cada um pelo tempo que você escolher — uma vez ou em loop." />
      <section className="flex flex-col gap-4 rounded-xl border border-edge bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap gap-2">
          {TEMPLATES.map((t) => (
            <button key={t.label} type="button" onClick={() => addSlide(t.slide)} className={`${btnNeutral} min-h-[40px] sm:min-h-0`}>
              + {t.label}
            </button>
          ))}
        </div>

        <TimelineStrip slides={slides} total={slides.reduce((a, s) => a + s.duration, 0)} />

        <ol className="flex flex-col gap-2" aria-label="Itens da sequência">
          {slides.length === 0 && (
            <li className="rounded-lg border border-dashed border-edge px-3 py-6 text-center text-body text-muted">Vazia — adicione um item acima.</li>
          )}
          {slides.map((s, idx) => (
            <SlideRow
              key={s.id}
              slide={s}
              index={idx}
              total={slides.length}
              onRemove={() => removeSlide(s.id)}
              onMove={(d) => move(idx, d)}
              onPatch={(fn) => patch(s.id, fn)}
            />
          ))}
        </ol>

        <div className="flex flex-wrap items-end gap-5 border-t border-edge pt-4">
          <label className="flex flex-col gap-1">
            <span className="t-field">Intervalo padrão</span>
            <span className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                value={intervalSec}
                onChange={(e) => setIntervalSec(Math.max(1, Number(e.target.value) || 1))}
                className={`${inputCls} !w-20 text-right font-mono`}
              />
              <span className="t-meta">s</span>
            </span>
          </label>
          <label className="flex min-h-[40px] items-center gap-2 text-body text-ink">
            <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} className="h-4 w-4 accent-brand" />
            Repetir sem parar
          </label>
        </div>
        <button
          type="button"
          onClick={() => startMutation.send()}
          disabled={slides.length === 0}
          className={btnSend}
          title="Começa a sequência no painel agora (substitui o que estiver passando)"
        >
          {startMutation.flashing ? "✓ Iniciada" : `Iniciar no painel (${slides.length} ${slides.length === 1 ? "item" : "itens"})`}
        </button>
      </section>
    </div>
  );
}

const iconBtn =
  "flex h-10 w-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-25 sm:h-8 sm:w-8";

function SlideRow({
  slide,
  index,
  total,
  onRemove,
  onMove,
  onPatch,
}: {
  slide: Slide;
  index: number;
  total: number;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onPatch: (fn: (s: Slide) => Slide) => void;
}) {
  const name = `${TYPE_LABEL[slide.type]} ${index + 1}`;
  return (
    <li className="flex flex-col gap-2.5 rounded-lg border border-edge bg-surface2/50 p-3">
      <div className="flex items-center gap-2">
        <span className="w-5 font-mono text-meta text-muted">{index + 1}</span>
        <span className="text-body font-medium text-ink">{TYPE_LABEL[slide.type]}</span>
        <div className="ml-auto flex">
          <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Subir ${name}`} className={iconBtn}>
            <IconChevronUp className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => onMove(1)} disabled={index === total - 1} aria-label={`Descer ${name}`} className={iconBtn}>
            <IconChevronDown className="h-4 w-4" />
          </button>
          <button type="button" onClick={onRemove} aria-label={`Remover ${name}`} className={`${iconBtn} hover:text-danger`}>
            <IconClear className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <SlideEditor slide={slide} onPatch={onPatch} />

      <label className="flex items-center gap-2">
        <span className="t-field">Duração</span>
        <input
          type="number"
          min={1}
          value={slide.duration}
          onChange={(e) => onPatch((s) => ({ ...s, duration: Math.max(1, Number(e.target.value) || 1) }))}
          className={`${inputCls} !w-20 text-right font-mono`}
        />
        <span className="t-meta">s</span>
      </label>
    </li>
  );
}

function SlideEditor({ slide, onPatch }: { slide: Slide; onPatch: (fn: (s: Slide) => Slide) => void }) {
  if (slide.type === "text") {
    const d = slide.data as { text: string; color?: [number, number, number]; bg_mode?: string };
    return (
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_200px]">
        <input
          aria-label="Texto"
          value={d.text ?? ""}
          onChange={(e) => onPatch((s) => ({ ...s, data: { ...s.data, text: e.target.value } }))}
          placeholder="texto"
          className={inputCls}
        />
        <select
          aria-label="Fundo"
          value={d.bg_mode ?? ""}
          onChange={(e) => onPatch((s) => ({ ...s, data: { ...s.data, bg_mode: e.target.value || undefined } }))}
          className={inputCls}
        >
          <option value="">Sem fundo</option>
          {ANIMATION_MODES.map((m) => (
            <option key={m} value={m}>
              Fundo: {ANIM_LABEL[m]}
            </option>
          ))}
        </select>
      </div>
    );
  }
  if (slide.type === "kpi") {
    const d = slide.data as { label: string; value: string; color: ColorPreset };
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <input
          aria-label="Rótulo"
          value={d.label ?? ""}
          onChange={(e) => onPatch((s) => ({ ...s, data: { ...s.data, label: e.target.value } }))}
          placeholder="rótulo"
          className={inputCls}
        />
        <input
          aria-label="Valor"
          value={d.value ?? ""}
          onChange={(e) => onPatch((s) => ({ ...s, data: { ...s.data, value: e.target.value } }))}
          placeholder="valor"
          className={`${inputCls} font-mono`}
        />
        <select
          aria-label="Cor"
          value={d.color ?? "green"}
          onChange={(e) => onPatch((s) => ({ ...s, data: { ...s.data, color: e.target.value } }))}
          className={`${inputCls} col-span-2 sm:col-span-1`}
        >
          {COLOR_PRESETS.map((c) => (
            <option key={c} value={c}>
              {COLOR_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
    );
  }
  if (slide.type === "mode") {
    const d = slide.data as { mode: AnimationMode; speed: number };
    return (
      <div className="flex gap-2">
        <select
          aria-label="Animação"
          value={d.mode ?? "rainbow"}
          onChange={(e) => onPatch((s) => ({ ...s, data: { ...s.data, mode: e.target.value } }))}
          className={`${inputCls} flex-1`}
        >
          {ANIMATION_MODES.map((m) => (
            <option key={m} value={m}>
              {ANIM_LABEL[m]}
            </option>
          ))}
        </select>
        <input
          aria-label="Velocidade"
          title="Velocidade"
          type="number"
          step={0.01}
          min={0.01}
          max={0.5}
          value={d.speed ?? 0.05}
          onChange={(e) => onPatch((s) => ({ ...s, data: { ...s.data, speed: Number(e.target.value) || 0.05 } }))}
          className={`${inputCls} !w-24 text-right font-mono`}
        />
      </div>
    );
  }
  return <div className="t-meta">Item de imagem ainda não é editável aqui — use a aba Imagens.</div>;
}

/** Linha do tempo — a sequência como barra proporcional à duração de cada item. */
function TimelineStrip({ slides, total }: { slides: Slide[]; total: number }) {
  if (!slides.length || total <= 0) return null;
  const TONE: Record<SlideType, string> = {
    text: "bg-warn/80",
    kpi: "bg-brand/80",
    mode: "bg-info/80",
    image: "bg-night/80",
  };
  return (
    <div className="rounded-lg border border-edge bg-surface2/40 p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="t-field">Linha do tempo</span>
        <span className="t-meta">
          {slides.length} {slides.length === 1 ? "item" : "itens"} · ciclo de <span className="font-mono">{dur(total)}</span>
        </span>
      </div>
      <div className="flex h-8 gap-[2px] overflow-hidden rounded-md">
        {slides.map((s, i) => (
          <div
            key={s.id}
            title={`${i + 1} · ${TYPE_LABEL[s.type]} · ${dur(s.duration)} · ${Math.round((s.duration / total) * 100)}%`}
            className={`relative flex items-center justify-center overflow-hidden ${TONE[s.type]}`}
            style={{ width: `${(s.duration / total) * 100}%` }}
          >
            <span className="truncate px-1 text-meta font-semibold text-black">
              {s.duration >= 6 ? `${i + 1} · ${TYPE_LABEL[s.type]}` : i + 1}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-3">
        {(Object.keys(TONE) as SlideType[]).map((t) => (
          <span key={t} className="t-meta flex items-center gap-1">
            <span className={`inline-block h-2 w-2 rounded-sm ${TONE[t]}`} />
            {TYPE_LABEL[t]}
          </span>
        ))}
      </div>
    </div>
  );
}
