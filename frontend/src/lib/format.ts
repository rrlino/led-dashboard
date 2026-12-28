/** pt-BR formatting helpers shared by the Ops views. */

const brl0 = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});
const brl2 = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Cents → "R$ 1.234" (or with centavos when `cents` is true). */
export function brl(minor: number | null | undefined, cents = false): string {
  if (minor === null || minor === undefined || !Number.isFinite(minor)) return "—";
  return (cents ? brl2 : brl0).format(minor / 100);
}

/** Mesmo corte do LED em reais inteiros, com até três algarismos. */
export function compactBrl(minor: number | null | undefined): string {
  if (minor == null || !Number.isFinite(minor)) return "—";
  const units = Math.abs(minor) < 100_000 ? Math.round(Math.abs(minor) / 100) : Math.floor(Math.abs(minor) / 100);
  if (units < 1000) return brl(minor);
  const [scale, suffix] = units >= 1e9 ? [1e9, "B"] : units >= 1e6 ? [1e6, "M"] : [1e3, "K"];
  const whole = Math.floor(units / scale);
  const factor = 10 ** Math.max(0, 3 - String(whole).length);
  const value = Math.floor((units * factor) / scale) / factor;
  return (minor < 0 ? "-R$ " : "R$ ") + value + suffix;
}

/** U+202F narrow no-break space: "21 s", "4 min 42 s" never break mid-value. */
export const NNBSP = "\u202F";
const dec1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** Readable duration: "21 s" · "4 min 42 s" · "8 h 43 min" · "2 d 4 h". */
export function dur(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "—";
  const v = Math.max(0, Math.round(s));
  const u = (n: number, unit: string) => `${n}${NNBSP}${unit}`;
  if (v < 60) return u(v, "s");
  if (v < 3_600) {
    const m = Math.floor(v / 60);
    const ss = v % 60;
    return ss ? `${u(m, "min")} ${u(ss, "s")}` : u(m, "min");
  }
  if (v < 86_400) {
    const h = Math.floor(v / 3_600);
    const m = Math.floor((v % 3_600) / 60);
    return m ? `${u(h, "h")} ${u(m, "min")}` : u(h, "h");
  }
  const d = Math.floor(v / 86_400);
  const h = Math.floor((v % 86_400) / 3_600);
  return h ? `${u(d, "d")} ${u(h, "h")}` : u(d, "d");
}

/** Compact duration for tight pills only (LatencyBadge): "21s" · "2m31s" · "5m" · "8h43". */
export function durCompact(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "—";
  const v = Math.max(0, Math.round(s));
  if (v < 60) return `${v}s`;
  if (v < 3_600) {
    const m = Math.floor(v / 60);
    const ss = v % 60;
    return ss ? `${m}m${String(ss).padStart(2, "0")}s` : `${m}m`;
  }
  if (v < 86_400) {
    const h = Math.floor(v / 3_600);
    const m = Math.floor((v % 3_600) / 60);
    return `${h}h${String(m).padStart(2, "0")}`;
  }
  const d = Math.floor(v / 86_400);
  return `${d}d${Math.floor((v % 86_400) / 3_600)}h`;
}

/** Milliseconds as pt-BR seconds: 4500 → "4,5 s", 15000 → "15 s". */
export function secs(ms: number): string {
  return `${dec1.format(ms / 1000)}${NNBSP}s`;
}

/** One decimal, pt-BR: 1.2 → "1,2". */
export const num1 = (n: number) => dec1.format(n);

/** Human "há …" (Portuguese), coarse past the first minute. */
export function ago(ts: number | null | undefined, now: number): string {
  if (!ts) return "nunca";
  const d = Math.max(0, now - ts);
  if (d < 5) return "agora";
  if (d < 60) return `há ${Math.floor(d)} s`;
  if (d < 3_600) return `há ${Math.floor(d / 60)} min`;
  if (d < 86_400) {
    const h = Math.floor(d / 3_600);
    const m = Math.floor((d % 3_600) / 60);
    return m && h < 6 ? `há ${h} h ${m} min` : `há ${h} h`;
  }
  const days = Math.floor(d / 86_400);
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Countdown "1:40" / "12:05" / "1:02:10". */
export function countdown(s: number): string {
  const v = Math.max(0, Math.ceil(s));
  const h = Math.floor(v / 3_600);
  const m = Math.floor((v % 3_600) / 60);
  const ss = String(v % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function clock(ts: number, seconds = false): string {
  return new Date(ts * 1000).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
  });
}

export function dayLabel(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  });
}

/** Local midnight (epoch s) of the day containing ts. */
export function startOfDay(ts: number): number {
  const d = new Date(ts * 1000);
  d.setHours(0, 0, 0, 0);
  return d.getTime() / 1000;
}

export function sameDay(a: number, b: number): boolean {
  return startOfDay(a) === startOfDay(b);
}

/** Latency tone: ≤60 s healthy, ≤5 min amber, beyond = red. */
export type LatencyTone = "ok" | "slow" | "late" | "none";
export function latencyTone(s: number | null | undefined): LatencyTone {
  if (s === null || s === undefined) return "none";
  if (s <= 60) return "ok";
  if (s <= 300) return "slow";
  return "late";
}

export const LATENCY_TEXT: Record<LatencyTone, string> = {
  ok: "text-ink",
  slow: "text-warn",
  late: "text-danger",
  none: "text-muted",
};
