import type { HistoryEntry, PanelState } from "../../lib/types";

/** Panel state in plain Portuguese + its tone (color law). */
export const STATE_META: Record<PanelState, { label: string; hint: string; dot: string; text: string }> = {
  DIGEST: { label: "Repouso", hint: "girando a roda do repouso", dot: "bg-brand/70", text: "text-ink" },
  COLLECT: { label: "Juntando rajada", hint: "esperando mais eventos para anunciar juntos", dot: "bg-info", text: "text-ink" },
  ANNOUNCE: { label: "Anunciando", hint: "mostrando um evento agora", dot: "bg-brand", text: "text-brand" },
  ALARM: { label: "ALARME", hint: "alarme crítico no painel", dot: "bg-danger", text: "text-danger" },
  PIN: { label: "Mostrando agora", hint: "conteúdo enviado à mão — anúncios esperam na fila", dot: "bg-warn", text: "text-warn" },
};

export type FeedGroup = "money" | "alert" | "customer" | "other";

export interface TypeMeta {
  label: string;
  /** Tailwind bg class for dots. */
  dot: string;
  /** SVG fill via CSS var. */
  fill: string;
  group: FeedGroup;
}

const T: Record<string, TypeMeta> = {
  payment: { label: "Pagamento", dot: "bg-brand", fill: "var(--brand)", group: "money" },
  milestone: { label: "Marco", dot: "bg-brand", fill: "var(--brand)", group: "money" },
  refund: { label: "Estorno", dot: "bg-warn", fill: "var(--warn)", group: "money" },
  customer: { label: "Cliente", dot: "bg-info", fill: "var(--info)", group: "customer" },
  alert: { label: "Alerta", dot: "bg-warn", fill: "var(--warn)", group: "alert" },
  reminder: { label: "Lembrete", dot: "bg-night", fill: "var(--night)", group: "other" },
  flash: { label: "Flash", dot: "bg-muted", fill: "#8b93a1", group: "other" },
  kpi: { label: "KPI", dot: "bg-muted", fill: "#8b93a1", group: "other" },
};

/** Alerts are red only when critical (color law: one red thing on screen). */
export function typeMeta(e: Pick<HistoryEntry, "type" | "severity">): TypeMeta {
  const base = T[e.type] ?? { label: e.type, dot: "bg-muted", fill: "#8b93a1", group: "other" as const };
  if (e.type === "alert" && e.severity === "critical") {
    return { ...base, label: "Alerta crítico", dot: "bg-danger", fill: "var(--danger)" };
  }
  return base;
}

/** Best "when did it happen" for an event. */
export const factTime = (e: HistoryEntry) => e.occurred_at ?? e.ts;

/** How an event left the engine ("plan") in plain Portuguese. */
const PLAN: Record<string, string> = {
  announce: "anúncio",
  alarm: "alarme",
  collect: "agrupado",
  catchup: "atrasado",
  queue: "fila",
  pending: "fila",
  digest: "resumo",
  none: "sem tela",
  drop: "sem tela",
  skip: "sem tela",
};
export const planLabel = (p: string | null | undefined) => (p ? (PLAN[p] ?? p) : "—");

/** Type label by raw type string (for "último: Lembrete"). */
export const typeLabel = (t: string | null | undefined) => (t ? (T[t]?.label ?? (t === "heartbeat" ? "sinal de vida" : t)) : "—");
