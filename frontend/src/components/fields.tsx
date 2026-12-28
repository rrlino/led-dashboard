import type { ReactNode } from "react";

/**
 * Compact labeled number input — the shared shape for brightness / duration /
 * speed controls across builders (blueprint: "nenhum parâmetro escondido").
 */
export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
  clamp = true,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  clamp?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="t-field">{label}</span>
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          inputMode="decimal"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (!Number.isFinite(n)) return;
            let v = n;
            if (clamp) {
              if (min !== undefined) v = Math.max(min, v);
              if (max !== undefined) v = Math.min(max, v);
            }
            onChange(v);
          }}
          className="h-10 w-20 rounded-md border border-edge bg-surface2 px-2.5 text-right font-mono text-body text-ink focus:border-brand focus:outline-none sm:h-9"
        />
        {suffix && <span className="t-meta">{suffix}</span>}
      </span>
    </label>
  );
}

/** Shared text/select input look for the content tabs. */
export const inputCls =
  "h-10 w-full rounded-md border border-edge bg-surface2 px-3 text-body text-ink placeholder:text-muted focus:border-brand focus:outline-none sm:h-9";

/** Labeled field: t-field label on top, optional right-side action. */
export function Field({
  label,
  aside,
  children,
  htmlFor,
}: {
  label: string;
  aside?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="t-field">
            {label}
          </label>
        ) : (
          <span className="t-field">{label}</span>
        )}
        {aside}
      </div>
      {children}
    </div>
  );
}
