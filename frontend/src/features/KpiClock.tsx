import { useState } from "react";
import { useSend } from "../hooks/useSend";
import { api } from "../lib/api";
import { COLOR_PRESETS, type ColorPreset } from "../lib/types";
import { COLOR_LABEL } from "../components/pickers";
import { inputCls } from "../components/fields";
import { PageHeader, btnNeutral, btnPrimary } from "./ops/ui";

/**
 * Relógio com número — o card nativo do Pico com relógio piscando.
 * Dois caminhos: mostrar agora (no painel por N s) ou pôr na roda
 * (duration 0 → atualiza uma tela do repouso, sem interromper).
 */
export function KpiClock() {
  const [label, setLabel] = useState("BUILD");
  const [value, setValue] = useState("42");
  const [amount, setAmount] = useState("120 commits");
  const [color, setColor] = useState<ColorPreset>("green");
  const [barPct, setBarPct] = useState<number | "">("");
  const [brightness, setBrightness] = useState(80);
  const [duration, setDuration] = useState(30);

  const sendNow = useSend(() =>
      api.kpiClock({
        label, value, amount, color,
        bar_pct: barPct === "" ? null : barPct,
        brightness, duration,
      }), { ok: `No painel por ${duration} s — depois volta ao repouso` });

  const pinDigest = useSend(() =>
      api.kpiClock({
        label, value, amount, color,
        bar_pct: barPct === "" ? null : barPct,
        brightness, duration: 0,
      }), { ok: "Tela da roda atualizada — sem interromper" });


  return (
    <div>
      <PageHeader title="Relógio" subtitle="Um número grande com o relógio, desenhado no próprio painel · relógio pisca a cada segundo." />
      <div className="flex flex-col gap-4">
        <section className="rounded-xl border border-edge bg-surface p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <LabeledInput id="kc-label" label="Rótulo (topo, até 10)" value={label} onChange={(v) => setLabel(v.slice(0, 10))} placeholder="MRR" />
            <LabeledInput id="kc-value" label="Valor" value={value} onChange={setValue} placeholder="25,6K" mono />
            <LabeledInput id="kc-amount" label="Rodapé" value={amount} onChange={(v) => setAmount(v.slice(0, 24))} placeholder="contexto curto" />
            <label className="flex flex-col gap-1.5">
              <span className="t-field">Cor</span>
              <select value={color} onChange={(e) => setColor(e.target.value as ColorPreset)} className={inputCls}>
                {COLOR_PRESETS.map((c) => (
                  <option key={c} value={c}>
                    {COLOR_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <LabeledInput
              id="kc-bar"
              label="Barra de progresso % (vazio = sem barra)"
              value={barPct === "" ? "" : String(barPct)}
              onChange={(v) => {
                const n = Number(v.replace(/\D/g, ""));
                setBarPct(v === "" || Number.isNaN(n) ? "" : Math.min(100, n));
              }}
              placeholder="60"
              mono
            />
            <label className="flex flex-col gap-1.5">
              <span className="t-field">
                Brilho <span className="font-mono text-ink">{brightness}</span>
              </span>
              <input
                type="range"
                min={10}
                max={100}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="mt-2 accent-brand"
              />
            </label>
          </div>

          <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-edge pt-4">
            <button
              type="button"
              onClick={() => sendNow.send()}
              className={`${btnPrimary} min-h-[40px] px-4 text-body`}
              title={`Interrompe o que estiver no painel por ${duration} s e depois volta ao repouso`}
            >
              {sendNow.flashing ? "✓ Enviado" : `Mostrar agora (${duration} s)`}
            </button>
            <button
              type="button"
              onClick={() => pinDigest.send()}
              className={`${btnNeutral} min-h-[40px] px-4 text-body`}
              title="Atualiza uma tela da roda de repouso, sem interromper nada"
            >
              {pinDigest.flashing ? "✓ Na roda" : "Pôr na roda (sem interromper)"}
            </button>
            <label className="ml-auto flex flex-col gap-1">
              <span className="t-field">Duração do “agora”</span>
              <span className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={5}
                  max={3600}
                  value={duration}
                  onChange={(e) => setDuration(Math.max(5, Number(e.target.value) || 30))}
                  className={`${inputCls} !w-24 text-right font-mono`}
                />
                <span className="t-meta">s</span>
              </span>
            </label>
          </div>
        </section>

        <section className="rounded-xl border border-edge bg-surface2/40 p-4 text-body leading-relaxed text-muted">
          <h2 className="t-card-title mb-1">Como funciona</h2>
          <p>
            <span className="text-ink">Mostrar agora</span> interrompe o que estiver no painel por{" "}
            <span className="font-mono">{duration} s</span> e depois volta ao repouso.{" "}
            <span className="text-ink">Pôr na roda</span> atualiza uma tela da roda de repouso sem interromper nada — é o
            mesmo caminho que painel usa para exibir métricas. O relógio e o desenho são feitos no próprio painel.
          </p>
        </section>
      </div>
    </div>
  );
}

function LabeledInput({
  id, label, value, onChange, placeholder, mono,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
}) {
  return (
    <label htmlFor={id} className="flex flex-col gap-1.5">
      <span className="t-field">{label}</span>
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} ${mono ? "font-mono" : ""}`}
      />
    </label>
  );
}
