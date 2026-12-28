import { useEffect, useMemo, useState } from "react";
import { useSend } from "../hooks/useSend";
import { toast } from "sonner";
import { api } from "../lib/api";
import type { DualStatusRequest, ColorPreset } from "../lib/types";
import { ColorDots } from "../components/pickers";
import { Field, NumberField, inputCls } from "../components/fields";
import { RenderPreview } from "../components/PreviewPane";
import { PageHeader, btnSend, seg } from "./ops/ui";
import { useRenderPreview } from "../hooks/useRenderPreview";

interface BuilderState {
  mrr: string;
  count: string;
  mrrColor: ColorPreset;
  countColor: ColorPreset;
  brightness: number;
  duration: number;
}

const STORAGE_KEY = "led-dash:bc_status:v2";

const DEFAULTS: BuilderState = {
  mrr: "28k",
  count: "150",
  mrrColor: "green",
  countColor: "orange",
  brightness: 70,
  duration: 20,
};

function loadSaved(): BuilderState {
  // Persist the user's last-sent template so they can quickly resend via API
  // without re-typing. Falls back to defaults on first visit / corrupt state.
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<BuilderState>;
    return {
      mrr: typeof parsed.mrr === "string" ? parsed.mrr : DEFAULTS.mrr,
      count: typeof parsed.count === "string" ? parsed.count : DEFAULTS.count,
      mrrColor: parsed.mrrColor ?? DEFAULTS.mrrColor,
      countColor: parsed.countColor ?? DEFAULTS.countColor,
      brightness: parsed.brightness ?? DEFAULTS.brightness,
      duration: parsed.duration ?? DEFAULTS.duration,
    };
  } catch {
    return DEFAULTS;
  }
}

const PRESETS: { label: string; state: BuilderState }[] = [
  { label: "28k · 150",  state: { mrr: "28k",  count: "150",  mrrColor: "green",  countColor: "orange", brightness: 70, duration: 20 } },
  { label: "32k · 165",  state: { mrr: "32k",  count: "165",  mrrColor: "green",  countColor: "blue",   brightness: 70, duration: 20 } },
  { label: "12k · 80",   state: { mrr: "12k",  count: "80",   mrrColor: "purple", countColor: "orange", brightness: 70, duration: 20 } },
  { label: "45k · 210",  state: { mrr: "45k",  count: "210",  mrrColor: "green",  countColor: "red",    brightness: 70, duration: 20 } },
];

export function DualStatusBuilder() {
  const [state, setState] = useState<BuilderState>(loadSaved);

  // Persist builder state to localStorage on every change — "save this template".
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }, [state]);

  // The flash effect pulses every 5th preview frame so the user sees the
  // timestamp bright/dim cycle without waiting for a real second boundary.
  const body = useMemo(
    () => ({
      type: "dual_status" as const,
      mrr: state.mrr,
      count: state.count,
      color: state.mrrColor,
      count_color: state.countColor,
      brightness: state.brightness,
    }),
    [state.mrr, state.count, state.mrrColor, state.countColor, state.brightness],
  );
  const preview = useRenderPreview(body);

  const sendMutation = useSend((req: DualStatusRequest) => api.dualStatus(req), { ok: "Status enviado ao painel" });

  const onSend = () => {
    if (!state.mrr.trim()) {
      toast.error("Preencha o valor superior");
      return;
    }
    sendMutation.send({
      mrr: state.mrr.trim(),
      count: state.count.trim(),
      color: state.mrrColor,
      count_color: state.countColor,
      brightness: state.brightness,
      duration: state.duration,
    });
  };

  return (
    <div>
      <PageHeader title="Status Duplo" subtitle="Dois valores e o relógio. Experimente um placar ou dois sensores." />
      <section className="flex flex-col gap-5 rounded-xl border border-edge bg-surface p-4 sm:p-5">
        <RenderPreview url={preview.url} active={preview.active} empty="conectando…" />

        <div className="grid grid-cols-2 gap-3">
          <LabeledInput
            id="bc-mrr"
            label="Valor superior"
            value={state.mrr}
            onChange={(v) => setState((s) => ({ ...s, mrr: v }))}
            placeholder="28k"
          />
          <LabeledInput
            id="bc-count"
            label="Valor inferior"
            value={state.count}
            onChange={(v) => setState((s) => ({ ...s, count: v }))}
            placeholder="150"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Cor superior">
            <ColorDots value={state.mrrColor} onChange={(c) => setState((s) => ({ ...s, mrrColor: c }))} />
          </Field>
          <Field label="Cor inferior">
            <ColorDots value={state.countColor} onChange={(c) => setState((s) => ({ ...s, countColor: c }))} />
          </Field>
        </div>

        <Field label="Modelos">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  preview.reset();
                  setState(p.state);
                }}
                className={seg(false)}
                title="Preenche os campos com este modelo (não envia)"
              >
                <span className="font-mono">{p.label}</span>
              </button>
            ))}
          </div>
        </Field>

        <div className="flex flex-wrap items-end gap-5 border-t border-edge pt-4">
          <NumberField
            label="Brilho"
            value={state.brightness}
            onChange={(brightness) => setState((s) => ({ ...s, brightness }))}
            min={10}
            max={255}
          />
          <NumberField
            label="Duração"
            value={state.duration}
            onChange={(duration) => setState((s) => ({ ...s, duration }))}
            min={1}
            suffix="s"
          />
        </div>

        <button type="button" onClick={onSend} className={btnSend} title="Mostra o status no painel agora">
          {sendMutation.flashing ? "✓ Enviado" : "Enviar ao painel"}
        </button>
      </section>
    </div>
  );
}

function LabeledInput({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${inputCls} font-mono`}
      />
    </Field>
  );
}
