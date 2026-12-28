import { useState } from "react";
import { useSend } from "../hooks/useSend";
import { api } from "../lib/api";
import { ANIMATION_MODES, type AnimationMode } from "../lib/types";
import { useStatus } from "../components/StatusBadge";
import { NumberField } from "../components/fields";
import { ANIM_LABEL } from "../components/pickers";
import { num1 } from "../lib/format";
import { PageHeader } from "./ops/ui";

// Approximate visual swatch per mode — communicates flavor at a glance.
const SWATCH: Record<AnimationMode, string> = {
  rainbow: "linear-gradient(90deg,#ff5c5c,#ffb020,#4cdf7a,#6c8cff,#a55eea)",
  sparkle: "radial-gradient(circle at 20% 30%,#fff 1px,transparent 2px),radial-gradient(circle at 70% 60%,#fff 1px,transparent 2px),radial-gradient(circle at 40% 80%,#fff 1px,transparent 2px),#000",
  fire: "linear-gradient(0deg,#3a0a00,#a02200 40%,#ff8800 80%,#ffee44)",
  diagonal_stripes: "repeating-linear-gradient(45deg,#1c2026 0 6px,#4cdf7a 6px 12px)",
  solid: "#1c2026",
  heartbeat: "linear-gradient(90deg,#3a0010 0%,#ff2a55 40%,#3a0010 60%,#ff2a55 90%)",
  matrix: "linear-gradient(180deg,#003810,#00ff6a 90%,#003810)",
};

export function AnimationPicker() {
  const { data: status } = useStatus();
  const activeMode = status?.display.animating ? status.display.anim_mode : null;

  // The slider value is actually sent now (was hardcoded 0.05 before) —
  // plus brightness and duration, previously hidden API parameters.
  const send = useSend((mode: AnimationMode) =>
      api.mode({ mode, speed, brightness, duration }), { ok: (m) => `Animação no painel: ${ANIM_LABEL[m]}` });

  const [speed, setSpeed] = useState(0.05);
  const [brightness, setBrightness] = useState(70);
  const [duration, setDuration] = useState(20);

  return (
    <div>
      <PageHeader title="Animações" subtitle="Efeitos que rodam no próprio painel, na velocidade máxima. Toque num efeito para mostrar." />
      <section className="flex flex-col gap-5 rounded-xl border border-edge bg-surface p-4 sm:p-5">
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="anim-speed" className="t-field">
              Velocidade
            </label>
            <span className="font-mono text-meta text-ink">{num1(speed * 100)}%</span>
          </div>
          <input
            id="anim-speed"
            type="range"
            min={0.01}
            max={0.2}
            step={0.01}
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            className="w-full accent-brand"
          />
        </div>

        <div className="flex flex-wrap items-end gap-5">
          <NumberField label="Brilho" value={brightness} onChange={setBrightness} min={10} max={255} />
          <NumberField label="Duração" value={duration} onChange={setDuration} min={1} suffix="s" />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {ANIMATION_MODES.map((mode) => {
            const active = mode === activeMode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => send.send(mode)}
                aria-label={`Mostrar ${ANIM_LABEL[mode]} no painel`}
                title={`Mostra ${ANIM_LABEL[mode]} no painel por ${duration} s`}
                className={`group relative flex aspect-square items-end overflow-hidden rounded-lg border p-2 transition ${
                  active ? "border-brand ring-2 ring-brand/40" : "border-edge hover:border-brand/60"
                }`}
              >
                <div className="absolute inset-0 opacity-90 group-hover:opacity-100" style={{ background: SWATCH[mode] }} />
                <div className="relative z-10 flex w-full items-center justify-between">
                  <span className="rounded bg-black/60 px-1.5 py-0.5 text-meta font-semibold text-white">{ANIM_LABEL[mode]}</span>
                  {active && <span className="rounded bg-black/60 px-1.5 py-0.5 text-meta font-semibold text-brand">no painel</span>}
                </div>
              </button>
            );
          })}
        </div>

        <p className="t-meta">
          Dica: Matrix e Batimento ficam ótimos atrás de texto — na aba <span className="text-ink">Texto</span>, escolha o mesmo efeito como fundo.
        </p>
      </section>
    </div>
  );
}
