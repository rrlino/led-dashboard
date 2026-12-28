import { ICON_NAMES, iconBitmap } from "../../mirror/firmware";
import type { RGB } from "../../lib/types";

/** Ícone automático do painel por tipo de tela (espelho de scene.default_icon). */
const METRIC_ICONS: Record<string, string> = {
  mrr: "chart", arr: "chart", active_customers: "users",
  inadimplentes: "alert", churn: "alert", trips_today: "target",
};
export function autoIcon(kind: string, metric?: string): string | null {
  if (kind === "today") return "money";
  if (kind === "text") return "star";
  if (kind === "metric") return METRIC_ICONS[metric ?? ""] ?? "chart";
  return null;
}

const LABELS: Record<string, string> = {
  money: "Dinheiro", chart: "Gráfico", users: "Pessoas", alert: "Alerta",
  clock: "Relógio", star: "Estrela", target: "Alvo", heart: "Coração",
};

/** O mesmo bitmap 6×6 que o firmware desenha, como SVG nítido. */
export function PanelIcon({ name, rgb, size = 18 }: { name: string; rgb: RGB; size?: number }) {
  const bm = iconBitmap(name);
  if (!bm) return null;
  const cells: JSX.Element[] = [];
  bm.rows.forEach((row, y) => {
    for (let x = 0; x < bm.w; x++)
      if (row & (1 << (bm.w - 1 - x))) cells.push(<rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} />);
  });
  return (
    <svg viewBox="0 0 6 6" width={size} height={size} aria-hidden="true" shapeRendering="crispEdges"
      style={{ fill: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})` }}>
      {cells}
    </svg>
  );
}

/**
 * Escolha do ícone do rótulo: "Auto" (pelo tipo), um dos 8 ícones do painel
 * ou "Sem ícone". Radiogroup acessível por teclado.
 */
export function IconPicker({ value, auto, rgb, onChange }: {
  value: string | undefined;
  auto: string | null;
  rgb: RGB;
  onChange: (icon: string | undefined) => void;
}) {
  const btn = (active: boolean) =>
    `flex h-9 min-w-9 items-center justify-center rounded-md border px-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand ${
      active ? "border-brand/70 bg-brand/10" : "border-edge bg-surface2/60 hover:border-muted"
    }`;
  return (
    <div role="radiogroup" aria-label="Ícone do rótulo" className="flex flex-wrap gap-1.5">
      <button type="button" role="radio" aria-checked={value === undefined} title="Ícone automático (pelo tipo)" aria-label="Ícone automático (pelo tipo)"
        className={btn(value === undefined)} onClick={() => onChange(undefined)}>
        <span className="flex items-center gap-1 text-meta text-muted" aria-hidden="true">
          Auto{auto && <PanelIcon name={auto} rgb={rgb} size={14} />}
        </span>
      </button>
      {ICON_NAMES.map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} title={LABELS[n] ?? n}
          aria-label={LABELS[n] ?? n} className={btn(value === n)} onClick={() => onChange(n)}>
          <PanelIcon name={n} rgb={rgb} />
        </button>
      ))}
      <button type="button" role="radio" aria-checked={value === "none"} title="Sem ícone" aria-label="Sem ícone"
        className={btn(value === "none")} onClick={() => onChange("none")}>
        <span className="text-meta text-muted" aria-hidden="true">Sem</span>
      </button>
    </div>
  );
}
