import { DEFAULT_SCENE, type ScheduleEntry } from "../../lib/types";

/** Schedule helpers — pure. Days: 0 = seg … 6 = dom. Times are the PANEL's local time. */

export const PANEL_TZ = "Europe/London";
export const DAY_SHORT = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
export const crossesMidnight = (e: ScheduleEntry) => toMin(e.end) < toMin(e.start);
/** start == end is read as the whole day. */
export const wholeDay = (e: ScheduleEntry) => toMin(e.end) === toMin(e.start);

/**
 * Does entry e cover weekday `day` at minute `m`?
 * A midnight-crossing entry belongs to the day it STARTS: "seg 22:00–07:00"
 * runs seg 22:00 → ter 07:00.
 */
export function covers(e: ScheduleEntry, day: number, m: number): boolean {
  const s = toMin(e.start);
  const en = toMin(e.end);
  if (s === en) return e.days.includes(day);
  if (s < en) return e.days.includes(day) && m >= s && m < en;
  const prev = (day + 6) % 7;
  return (e.days.includes(day) && m >= s) || (e.days.includes(prev) && m < en);
}

/** First matching entry wins (list order). */
export function winner(entries: ScheduleEntry[], day: number, m: number): { entry: ScheduleEntry | null; overlap: boolean } {
  let first: ScheduleEntry | null = null;
  let n = 0;
  for (const e of entries) {
    if (e.days.length && covers(e, day, m)) {
      if (!first) first = e;
      n++;
    }
  }
  return { entry: first, overlap: n > 1 };
}

export function daysLabel(days: number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return "todo dia";
  if (d.length === 0) return "nenhum dia";
  if (d.length === 2 && d[0] === 5 && d[1] === 6) return "sáb–dom";
  const contiguous = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  if (contiguous && d.length >= 3) return `${DAY_SHORT[d[0]]}–${DAY_SHORT[d[d.length - 1]]}`;
  return d.map((x) => DAY_SHORT[x]).join(", ");
}

export function entrySummary(e: ScheduleEntry): string {
  const when = wholeDay(e) ? "o dia todo" : `${e.start}–${e.end}`;
  return `${daysLabel(e.days)} ${when} → ${e.scene}${crossesMidnight(e) ? " (vira a meia-noite)" : ""}`;
}

/** Panel-local weekday (0 = seg) and minute of day. */
export function panelNow(date = new Date()): { day: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: PANEL_TZ,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  return { day: wd < 0 ? 0 : wd, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** Categorical colors for scenes (no red — red is incidents). Padrão = neutral. */
const SCENE_COLORS = ["#4cdf7a", "#5aa9ff", "#b18cff", "#ffb020", "#2dd4bf", "#f472b6", "#a3e635", "#fb923c"];
export function sceneColor(name: string, names: string[]): string {
  if (name === DEFAULT_SCENE) return "#3a404a";
  const i = names.filter((n) => n !== DEFAULT_SCENE).indexOf(name);
  return SCENE_COLORS[(i < 0 ? names.length : i) % SCENE_COLORS.length];
}

let seq = 0;
export const newEntryId = () => `e${Date.now().toString(36)}${(seq++).toString(36)}`;

import type { ActiveScene } from "../../lib/types";

const untilFmt = new Intl.DateTimeFormat("pt-BR", { timeZone: PANEL_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "Expediente · até 19:00 (agenda)" / "Limpo (incidente)" / "Padrão". */
export function activeSceneLabel(a: ActiveScene | undefined | null): string {
  if (!a) return "—";
  if (a.reason === "incident") return `${a.name} (incidente)`;
  if (a.reason === "schedule") return `${a.name}${a.until ? ` · até ${untilFmt.format(new Date(a.until * 1000))}` : ""} (agenda)`;
  return a.name;
}
