import { secs } from "../../lib/format";
import type {
  BgLayer,
  BgMode,
  DigestBlock,
  RGB,
  SceneDraft,
  SceneStyle,
  Slide,
  Transition,
} from "../../lib/types";

/** Scene model for the Estúdio: defaults, presets, palette and diff helpers. */

export const DEFAULT_SLOT_MS = 6000;

export const DEFAULT_STYLE: SceneStyle = {
  bg: null,
  transition: "push",
  trans_ms: 600,
  slot_ms: DEFAULT_SLOT_MS,
  outline: true,
  celebrate: true,
  payment_herald: "jackpot",
};

export const PAYMENT_HERALDS: { key: import("../../lib/types").PaymentHerald; label: string; hint: string }[] = [
  { key: "jackpot", label: "Jackpot", hint: "3 rolos travam em $ $ $" },
  { key: "bag", label: "Saco", hint: "cai, quica e brilha" },
  { key: "dollar", label: "Cifrão", hint: "mola, anéis e brilho" },
  { key: "coins", label: "Moedas", hint: "chuva que empilha" },
  { key: "classic", label: "Clássica", hint: "R$ crescendo" },
];
export const heraldLabel = (k?: string) => PAYMENT_HERALDS.find((h) => h.key === (k ?? "jackpot"))?.label ?? k ?? "";

export const BG_MODES: { mode: BgMode; label: string }[] = [
  { mode: "none", label: "Nenhum" },
  { mode: "matrix", label: "Matrix" },
  { mode: "stars", label: "Estrelas" },
  { mode: "sparkle", label: "Brilhos" },
  { mode: "waves", label: "Ondas" },
  { mode: "rain", label: "Chuva" },
];

export const TRANSITIONS: { t: Transition; label: string; hint: string }[] = [
  { t: "push", label: "Empurrar", hint: "o próximo empurra o atual para fora" },
  { t: "slide", label: "Deslizar", hint: "o próximo desliza por cima" },
  { t: "fade", label: "Esmaecer", hint: "um some, o outro aparece" },
  { t: "wipe", label: "Cortina", hint: "uma linha varre a tela" },
  { t: "cut", label: "Corte", hint: "troca seca, sem animação" },
];

/**
 * LED-safe palette: saturated enough to read on the panel, inside the current
 * budget. Red is left out on purpose — it belongs to incidents.
 */
export const PALETTE: { name: string; rgb: RGB }[] = [
  { name: "Verde", rgb: [0, 255, 70] },
  { name: "Ciano", rgb: [0, 200, 255] },
  { name: "Azul", rgb: [50, 150, 255] },
  { name: "Roxo", rgb: [180, 70, 255] },
  { name: "Rosa", rgb: [255, 60, 170] },
  { name: "Laranja", rgb: [255, 150, 30] },
  { name: "Âmbar", rgb: [255, 205, 40] },
  { name: "Branco", rgb: [210, 210, 200] },
];

export const METRIC_COLORS: Record<string, RGB> = {
  mrr: [0, 255, 70],
  active_customers: [50, 150, 255],
  inadimplentes: [255, 150, 30],
  nps: [180, 70, 255],
};
export const DEFAULT_METRIC_COLOR: RGB = [0, 200, 255];
export const TODAY_COLOR: RGB = [0, 255, 70];
export const CLOCK_COLOR: RGB = [235, 225, 180];

export const bg = (mode: BgMode, rgb: RGB, dim: number, speed = 100): BgLayer | null =>
  mode === "none" ? null : { mode, r: rgb[0], g: rgb[1], b: rgb[2], dim, speed };

export interface Preset {
  id: string;
  name: string;
  style: SceneStyle;
  custom?: boolean;
}

export const BUILTIN_PRESETS: Preset[] = [
  {
    id: "matrix",
    name: "Matrix",
    style: { ...DEFAULT_STYLE, bg: bg("matrix", [0, 255, 70], 40, 100), transition: "push", outline: true },
  },
  {
    id: "stars",
    name: "Noite estrelada",
    style: { ...DEFAULT_STYLE, bg: bg("stars", [210, 210, 200], 35, 60), transition: "fade", trans_ms: 900, outline: true },
  },
  {
    id: "ocean",
    name: "Oceano",
    style: { ...DEFAULT_STYLE, bg: bg("waves", [50, 150, 255], 40, 80), transition: "slide", trans_ms: 700, outline: true },
  },
  {
    id: "rain",
    name: "Chuva",
    style: { ...DEFAULT_STYLE, bg: bg("rain", [0, 200, 255], 35, 140), transition: "wipe", trans_ms: 600, outline: true },
  },
  {
    id: "clean",
    name: "Limpo",
    style: { ...DEFAULT_STYLE, bg: null, transition: "push", outline: false },
  },
];

const PRESETS_KEY = "led-central:studio-presets:v1";

export function loadCustomPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list)
      ? list.filter((p): p is Preset => !!p && typeof p === "object" && "style" in p && "name" in p)
      : [];
  } catch {
    return [];
  }
}

export function saveCustomPresets(list: Preset[]) {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable — presets are a per-viewer convenience.
  }
}

let seq = 0;
export const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Build the editable scene from /ops digest (slides if the server has them, else legacy metrics). */
export function sceneFromServer(d: DigestBlock | undefined): SceneDraft {
  const slides: Slide[] =
    d?.slides && d.slides.length
      ? d.slides
      : [
          { id: "clock", kind: "clock" },
          { id: "today", kind: "today" },
          ...(d?.metrics ?? []).map((m): Slide => ({ id: `m-${m}`, kind: "metric", metric: m })),
        ];
  return {
    slides: slides.map((s) => ({ ...s })),
    style: { ...DEFAULT_STYLE, ...(d?.style ?? {}) },
    max_age_h: d?.max_age_h ?? 6,
  };
}

/** A library scene, with style defaults filled in. */
export function normalizeScene(sc: Partial<SceneDraft> | undefined): SceneDraft {
  return {
    slides: (sc?.slides ?? []).map((s) => ({ ...s })),
    style: { ...DEFAULT_STYLE, ...(sc?.style ?? {}) },
    max_age_h: sc?.max_age_h ?? 6,
  };
}

const norm = (v: unknown): string => JSON.stringify(v, (_k, x) => (x === undefined ? undefined : x));
export const sameScene = (a: SceneDraft, b: SceneDraft) =>
  norm({ s: a.slides, t: a.style, m: a.max_age_h }) === norm({ s: b.slides, t: b.style, m: b.max_age_h });

export const sameStyle = (a: SceneStyle, b: SceneStyle) => norm(a) === norm(b);

const BG_LABEL = Object.fromEntries(BG_MODES.map((b) => [b.mode, b.label])) as Record<BgMode, string>;
const TR_LABEL = Object.fromEntries(TRANSITIONS.map((t) => [t.t, t.label])) as Record<Transition, string>;
export const bgLabel = (b: BgLayer | null | undefined) => BG_LABEL[b?.mode ?? "none"];
export const transitionLabel = (t: Transition) => TR_LABEL[t];

/** Human list of what changed between saved and draft (for the dirty chip). */
export function diffScene(saved: SceneDraft, draft: SceneDraft, labelOf: (s: Slide) => string): string[] {
  const out: string[] = [];
  const sIds = saved.slides.map((s) => s.id);
  const dIds = draft.slides.map((s) => s.id);
  const added = draft.slides.filter((s) => !sIds.includes(s.id));
  const removed = saved.slides.filter((s) => !dIds.includes(s.id));
  added.forEach((s) => out.push(`+ ${labelOf(s)}`));
  removed.forEach((s) => out.push(`− ${labelOf(s)}`));
  const common = dIds.filter((id) => sIds.includes(id));
  const commonSaved = sIds.filter((id) => dIds.includes(id));
  if (norm(common) !== norm(commonSaved)) out.push("ordem da roda");
  const edited = draft.slides.filter((s) => {
    const o = saved.slides.find((x) => x.id === s.id);
    return o && norm(o) !== norm(s);
  });
  edited.forEach((s) => out.push(`${labelOf(s)} editada`));
  const a = saved.style;
  const b = draft.style;
  if (norm(a.bg) !== norm(b.bg)) {
    out.push(a.bg?.mode === b.bg?.mode ? "cor/intensidade do fundo" : `fundo ${bgLabel(a.bg)} → ${bgLabel(b.bg)}`);
  }
  if (a.transition !== b.transition) out.push(`transição ${transitionLabel(a.transition)} → ${transitionLabel(b.transition)}`);
  if (a.trans_ms !== b.trans_ms) out.push(`duração da transição ${secs(a.trans_ms)} → ${secs(b.trans_ms)}`);
  if (a.slot_ms !== b.slot_ms) out.push(`tempo por tela ${secs(a.slot_ms)} → ${secs(b.slot_ms)}`);
  if (a.outline !== b.outline) out.push(b.outline ? "placas atrás do texto ligadas" : "placas atrás do texto desligadas");
  if (a.celebrate !== b.celebrate) out.push(b.celebrate ? "comemorar pagamentos ligado" : "comemorar pagamentos desligado");
  if ((a.payment_herald ?? "jackpot") !== (b.payment_herald ?? "jackpot")) {
    out.push(`abertura do pagamento ${heraldLabel(a.payment_herald)} → ${heraldLabel(b.payment_herald)}`);
  }
  if (saved.max_age_h !== draft.max_age_h) out.push(`validade das métricas ${saved.max_age_h}\u202Fh → ${draft.max_age_h}\u202Fh`);
  return out;
}

export const rgbCss = (c: RGB | undefined | null, a = 1) =>
  c ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})` : "transparent";

export const rgbHex = (c: RGB) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
export const hexRgb = (h: string): RGB => {
  const m = h.replace("#", "");
  return [parseInt(m.slice(0, 2), 16), parseInt(m.slice(2, 4), 16), parseInt(m.slice(4, 6), 16)];
};

/** Per-slot dwell (ms) as the firmware resolves it. */
export const slotDwell = (slot: Record<string, unknown>, cfgSlotMs?: number) =>
  typeof slot.ms === "number" && slot.ms > 0 ? slot.ms : cfgSlotMs && cfgSlotMs > 0 ? cfgSlotMs : DEFAULT_SLOT_MS;
