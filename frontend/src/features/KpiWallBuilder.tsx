import { useMemo, useState } from "react";
import { useSend } from "../hooks/useSend";
import { toast } from "sonner";
import { api } from "../lib/api";
import type {
  AnimationMode,
  ColorPreset,
  FitMode,
  KpiWallRequest,
} from "../lib/types";
import { ColorDots, BgPills, FitModePicker } from "../components/pickers";
import { Field, NumberField, inputCls } from "../components/fields";
import { RenderPreview } from "../components/PreviewPane";
import { PageHeader, btnSend, seg } from "./ops/ui";
import { useRenderPreview } from "../hooks/useRenderPreview";

interface BuilderState {
  top: string;
  bottom: string;
  topColor: ColorPreset;
  bottomColor: ColorPreset;
  bg: AnimationMode;
  fitMode: FitMode;
  brightness: number;
  duration: number;
}

const DEFAULTS: BuilderState = {
  top: "100",
  bottom: "R$ 18K",
  topColor: "green",
  bottomColor: "blue",
  bg: "matrix",
  fitMode: "auto",
  brightness: 70,
  duration: 20,
};

const PRESETS: { label: string; state: BuilderState }[] = [
  { label: "100 · R$ 18K", state: { top: "100", bottom: "R$ 18K", topColor: "green", bottomColor: "blue", bg: "matrix", fitMode: "auto", brightness: 70, duration: 20 } },
  { label: "42 · +12%", state: { top: "42", bottom: "+12%", topColor: "purple", bottomColor: "green", bg: "matrix", fitMode: "auto", brightness: 70, duration: 20 } },
  { label: "1,2K · 98%", state: { top: "1,2K", bottom: "98%", topColor: "orange", bottomColor: "green", bg: "matrix", fitMode: "auto", brightness: 70, duration: 20 } },
];

export function KpiWallBuilder() {
  const [state, setState] = useState<BuilderState>(DEFAULTS);

  const body = useMemo(
    () => ({
      type: "kpi_wall" as const,
      top: state.top,
      bottom: state.bottom,
      top_color: state.topColor,
      bottom_color: state.bottomColor,
      bg_mode: state.bg,
      fit_mode: state.fitMode,
      brightness: state.brightness,
    }),
    [state.top, state.bottom, state.topColor, state.bottomColor, state.bg, state.fitMode, state.brightness],
  );
  const preview = useRenderPreview(body);

  const sendMutation = useSend((req: KpiWallRequest) => api.kpiWall(req), { ok: "Dois números no painel" });

  const onSend = () => {
    if (!state.top.trim() && !state.bottom.trim()) {
      toast.error("Preencha pelo menos um número");
      return;
    }
    sendMutation.send({
      top: state.top.trim(),
      bottom: state.bottom.trim(),
      top_color: state.topColor,
      bottom_color: state.bottomColor,
      bg_mode: state.bg,
      fit_mode: state.fitMode,
      brightness: state.brightness,
      duration: state.duration,
    });
  };

  // Keep preview in sync with bg pills by resetting the frame counter so the
  // user sees the new mode from its first frame (matrix rain especially).
  const onBgChange = (bg: AnimationMode) => {
    preview.reset();
    setState((s) => ({ ...s, bg }));
  };

  return (
    <div>
      <PageHeader title="Dois números" subtitle="Dois números grandes, um em cima e um embaixo, com fundo animado." />
      <section className="flex flex-col gap-5 rounded-xl border border-edge bg-surface p-4 sm:p-5">
        <RenderPreview url={preview.url} active={preview.active} empty="conectando…" />

        <div className="grid grid-cols-2 gap-3">
          <LabeledInput
            id="kpi-top"
            label="Linha de cima"
            value={state.top}
            onChange={(v) => setState((s) => ({ ...s, top: v }))}
            placeholder="100"
          />
          <LabeledInput
            id="kpi-bottom"
            label="Linha de baixo"
            value={state.bottom}
            onChange={(v) => setState((s) => ({ ...s, bottom: v }))}
            placeholder="R$ 18K"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Cor de cima">
            <ColorDots value={state.topColor} onChange={(c) => setState((s) => ({ ...s, topColor: c }))} />
          </Field>
          <Field label="Cor de baixo">
            <ColorDots value={state.bottomColor} onChange={(c) => setState((s) => ({ ...s, bottomColor: c }))} />
          </Field>
        </div>

        <Field label="Fundo">
          <BgPills value={state.bg} onChange={onBgChange} />
        </Field>

        <Field label="Encaixe da linha de baixo (quando não cabe)">
          <FitModePicker
            value={state.fitMode}
            onChange={(m) => {
              preview.reset();
              setState((s) => ({ ...s, fitMode: m }));
            }}
          />
        </Field>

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

        <button type="button" onClick={onSend} className={btnSend} title="Mostra os dois números no painel agora">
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
