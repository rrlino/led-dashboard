import {
  ANIMATION_MODES,
  COLOR_PRESETS,
  PRESET_RGB,
  type AnimationMode,
  type ColorPreset,
  type FitMode,
  type RGB,
} from "../lib/types";
import { seg } from "../features/ops/ui";

/** pt-BR names shown in the UI (the API keys stay in English). */
export const COLOR_LABEL: Record<ColorPreset, string> = {
  green: "Verde",
  red: "Vermelho",
  purple: "Roxo",
  blue: "Azul",
  orange: "Laranja",
};

export const ANIM_LABEL: Record<AnimationMode, string> = {
  rainbow: "Arco-íris",
  sparkle: "Brilhos",
  fire: "Fogo",
  diagonal_stripes: "Listras",
  solid: "Cor sólida",
  heartbeat: "Batimento",
  matrix: "Matrix",
};

export const FIT_LABEL: Record<FitMode, string> = {
  auto: "automático",
  static: "fixo",
  scroll: "rolando",
};

/** ── Color pickers ─────────────────────────────────────────
 * ColorDots     — preset-only (KPI wall, Duplo: API takes presets).
 * ColorDotsRGB  — presets + custom RGB swatch (<input type=color>), for
 *                 endpoints that accept raw [r,g,b] (Text, emoji bg).
 */

function rgbToHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function hexToRgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function ColorDotsBase({
  value,
  onChange,
  allowCustom,
}: {
  value: ColorPreset | RGB;
  onChange: (c: ColorPreset | RGB) => void;
  allowCustom: boolean;
}) {
  const customRgb = Array.isArray(value) ? value : null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {COLOR_PRESETS.map((name) => {
        const [r, g, b] = PRESET_RGB[name];
        const active = value === name;
        return (
          <button
            key={name}
            type="button"
            title={COLOR_LABEL[name]}
            aria-label={COLOR_LABEL[name]}
            aria-pressed={active}
            onClick={() => onChange(name)}
            className={`h-9 w-9 rounded-full transition sm:h-7 sm:w-7 ${
              active
                ? "ring-2 ring-white ring-offset-2 ring-offset-surface"
                : "ring-1 ring-edge hover:scale-110"
            }`}
            style={{ background: `rgb(${r},${g},${b})` }}
          />
        );
      })}

      {allowCustom && (
        <label
          title="Cor personalizada"
          className={`relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-full transition sm:h-7 sm:w-7 ${
            customRgb
              ? "ring-2 ring-white ring-offset-2 ring-offset-surface"
              : "ring-1 ring-edge hover:scale-110"
          }`}
          style={customRgb ? { background: rgbToHex(customRgb) } : undefined}
        >
          {!customRgb && (
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full opacity-70"
              style={{
                background:
                  "conic-gradient(#ff5c5c,#ffb020,#4cdf7a,#4ca0ff,#a55eea,#ff5c5c)",
              }}
            />
          )}
          <input
            type="color"
            aria-label="Cor personalizada"
            value={customRgb ? rgbToHex(customRgb) : "#ffffff"}
            onChange={(e) => onChange(hexToRgb(e.target.value))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
      )}
    </div>
  );
}

export function ColorDots({
  value,
  onChange,
}: {
  value: ColorPreset;
  onChange: (c: ColorPreset) => void;
}) {
  return <ColorDotsBase value={value} onChange={(v) => {
    if (typeof v === "string") onChange(v);
  }} allowCustom={false} />;
}

export function ColorDotsRGB({
  value,
  onChange,
}: {
  value: RGB;
  onChange: (c: RGB) => void;
}) {
  return (
    <ColorDotsBase
      value={value}
      onChange={(v) => {
        // Clicking a preset with the RGB variant resolves to its RGB value,
        // keeping "custom" as an equal citizen rather than a second class.
        onChange(typeof v === "string" ? PRESET_RGB[v] : v);
      }}
      allowCustom
    />
  );
}

/** ── Background / fit pickers ────────────────────────────── */

export function BgPills({
  value,
  onChange,
}: {
  value: AnimationMode;
  onChange: (m: AnimationMode) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {ANIMATION_MODES.map((mode) => {
        const active = mode === value;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => onChange(mode)}
            aria-pressed={active}
            className={seg(active)}
          >
            {ANIM_LABEL[mode]}
          </button>
        );
      })}
    </div>
  );
}

const FIT_MODES: FitMode[] = ["auto", "static", "scroll"];

export function FitModePicker({
  value,
  onChange,
}: {
  value: FitMode;
  onChange: (m: FitMode) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {FIT_MODES.map((mode) => {
        const active = mode === value;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => onChange(mode)}
            aria-pressed={active}
            className={seg(active)}
          >
            {FIT_LABEL[mode]}
          </button>
        );
      })}
    </div>
  );
}
