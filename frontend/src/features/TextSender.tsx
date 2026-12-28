import { useMemo, useState } from "react";
import { useSend } from "../hooks/useSend";
import { toast } from "sonner";
import { api } from "../lib/api";
import {
  TEXT_EFFECTS,
  type AnimationMode,
  type FitMode,
  type RGB,
  type TextEffect,
  type TextRequest,
} from "../lib/types";
import { BgPills, ColorDotsRGB, FitModePicker } from "../components/pickers";
import { Field, NumberField, inputCls } from "../components/fields";
import { RenderPreview } from "../components/PreviewPane";
import { PageHeader, btnSend } from "./ops/ui";
import { useRenderPreview } from "../hooks/useRenderPreview";

interface TextState {
  text: string;
  effect: TextEffect | null;
  bg: AnimationMode | null;
  color: RGB;
  bgSpeed: number;
  scale: number;
  fitMode: FitMode;
  brightness: number;
  duration: number;
}

const DEFAULTS: TextState = {
  text: "BOM DIA",
  effect: null,
  bg: "rainbow",
  color: [255, 255, 255],
  bgSpeed: 0.05,
  scale: 2,
  fitMode: "auto",
  brightness: 70,
  duration: 20,
};

export function TextSender() {
  const [state, setState] = useState<TextState>(DEFAULTS);

  // One shared preview loop (useRenderPreview) — idles when the text is empty.
  const body = useMemo(
    () =>
      state.text.trim()
        ? {
            type: "text" as const,
            text: state.text,
            color: state.color,
            scale: state.scale,
            fit_mode: state.fitMode,
            bg_mode: state.bg ?? undefined,
            bg_speed: state.bg ? state.bgSpeed : undefined,
          }
        : null,
    [state.text, state.color, state.scale, state.fitMode, state.bg, state.bgSpeed],
  );
  const preview = useRenderPreview(body);

  const sendMutation = useSend((req: TextRequest) => api.text(req), { ok: "Texto enviado ao painel" });

  const onSend = () => {
    if (!state.text.trim()) {
      toast.error("Escreva um texto antes de enviar");
      return;
    }
    sendMutation.send({
      text: state.text.trim(),
      color: state.color,
      scale: state.scale,
      effect: state.effect,
      bg_mode: state.bg,
      bg_speed: state.bg ? state.bgSpeed : undefined,
      fit_mode: state.fitMode,
      brightness: state.brightness,
      duration: state.duration,
    });
  };

  const onBgChange = (m: AnimationMode) => {
    preview.reset();
    setState((s) => ({ ...s, bg: m }));
  };

  return (
    <div>
      <PageHeader title="Texto" subtitle="Uma frase no centro do painel, com efeito e fundo animado opcionais." />
      <section className="flex flex-col gap-5 rounded-xl border border-edge bg-surface p-4 sm:p-5">
        <RenderPreview url={preview.url} active={preview.active} />

        <Field label="Texto" htmlFor="text-input">
          <input
            id="text-input"
            type="text"
            value={state.text}
            onChange={(e) => setState((s) => ({ ...s, text: e.target.value }))}
            placeholder="BOM DIA"
            className={inputCls}
          />
        </Field>

        <Field label="Cor">
          <ColorDotsRGB value={state.color} onChange={(color) => setState((s) => ({ ...s, color }))} />
        </Field>

        <Field label="Encaixe">
          <FitModePicker value={state.fitMode} onChange={(m) => setState((s) => ({ ...s, fitMode: m }))} />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Tamanho" htmlFor="text-scale">
            <input
              id="text-scale"
              type="number"
              min={1}
              max={6}
              value={state.scale}
              onChange={(e) =>
                setState((s) => ({ ...s, scale: Math.max(1, Math.min(6, Number(e.target.value) || 1)) }))
              }
              className={`${inputCls} font-mono`}
            />
          </Field>
          <Field label="Efeito" htmlFor="text-effect">
            <select
              id="text-effect"
              value={state.effect ?? ""}
              onChange={(e) =>
                setState((s) => ({
                  ...s,
                  effect: (e.target.value || null) as TextEffect | null,
                }))
              }
              className={inputCls}
            >
              <option value="">nenhum</option>
              {TEXT_EFFECTS.map((fx) => (
                <option key={fx} value={fx}>
                  {fx}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field
          label="Fundo"
          aside={
            state.bg ? (
              <button
                type="button"
                onClick={() => setState((s) => ({ ...s, bg: null }))}
                className="t-meta rounded px-1.5 py-0.5 hover:text-ink"
                title="Tira o fundo animado — fundo preto"
              >
                tirar
              </button>
            ) : null
          }
        >
          <BgPills value={state.bg ?? ("solid" as AnimationMode)} onChange={onBgChange} />
          {!state.bg && <div className="t-meta mt-1.5">sem animação — fundo preto</div>}
          {state.bg && (
            <div className="mt-3">
              <NumberField
                label="Velocidade do fundo"
                value={state.bgSpeed}
                onChange={(bgSpeed) => {
                  preview.reset();
                  setState((s) => ({ ...s, bgSpeed }));
                }}
                min={0.01}
                max={0.5}
                step={0.01}
              />
            </div>
          )}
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

        <button type="button" onClick={onSend} className={btnSend} title="Mostra o texto no painel agora">
          {sendMutation.flashing ? "✓ Enviado" : "Enviar ao painel"}
        </button>
      </section>
    </div>
  );
}
