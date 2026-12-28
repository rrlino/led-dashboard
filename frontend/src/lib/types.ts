// Hand-written types for the LED Dashboard v1 API.
// Mirrors /api/v1/openapi.json. Hand-augmented with KpiWallRequest/Response
// (kpi_wall is functional via the v1 alias but not yet advertised in the spec).

export type RGB = [number, number, number];

/** Animations that run on the Pico (config.py: ANIMATION_MODES). */
export const ANIMATION_MODES = [
  "rainbow",
  "sparkle",
  "fire",
  "diagonal_stripes",
  "solid",
  "heartbeat",
  "matrix",
] as const;
export type AnimationMode = (typeof ANIMATION_MODES)[number];

/** Text FX (config.py: TEXT_EFFECTS). */
export const TEXT_EFFECTS = [
  "typewriter",
  "flash",
  "rain",
  "wave",
  "bounce",
  "glitch",
  "zoom",
  "explode",
  "scanner",
  "matrix",
  "word_by_word",
] as const;
export type TextEffect = (typeof TEXT_EFFECTS)[number];

/** How the panel handles text that doesn't fit at the requested size. */
export type FitMode = "auto" | "static" | "scroll";

/** KPI card color presets (config.py: COLOR_PRESETS). */
export const COLOR_PRESETS = [
  "green",
  "red",
  "purple",
  "blue",
  "orange",
] as const;
export type ColorPreset = (typeof COLOR_PRESETS)[number];

export const PRESET_RGB: Record<ColorPreset, RGB> = {
  green: [0, 255, 70],
  red: [255, 40, 40],
  purple: [180, 70, 255],
  blue: [50, 150, 255],
  orange: [255, 150, 30],
};

/** Uniform envelope for every /api/v1/* JSON response (api.py:121-138). */
export interface Envelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  status?: number;
}

// ── Requests ──────────────────────────────────────────────

export interface TextRequest {
  text: string;
  color?: RGB;
  bg_color?: RGB;
  scale?: number;
  scroll?: boolean;
  effect?: TextEffect | null;
  bg_mode?: AnimationMode | null;
  bg_speed?: number;
  fit_mode?: FitMode;
  brightness?: number;
  duration?: number;
}

export interface KpiRequest {
  label?: string;
  value: string;
  subtitle?: string;
  color?: ColorPreset;
  bar_pct?: number | null;
  brightness?: number;
  duration?: number;
}

/** Hand-augmented: /api/kpi_wall accepts this body (api.py:492). */
export interface KpiWallRequest {
  top?: string;
  bottom?: string;
  top_color?: ColorPreset;
  bottom_color?: ColorPreset;
  bg_mode?: AnimationMode;
  bg_speed?: number;
  fit_mode?: FitMode;
  brightness?: number;
  duration?: number;
}

/** Duplo status: two big bold numbers + flashing timestamp (Pico-native). */
export interface DualStatusRequest {
  mrr: string;
  count?: string;
  color?: ColorPreset;
  count_color?: ColorPreset;
  brightness?: number;
  duration?: number;
}

export interface ModeRequest {
  mode: AnimationMode;
  speed?: number;
  brightness?: number;
  duration?: number;
}

export interface EmojiRequest {
  emoji?: string;
  bg_color?: RGB;
  brightness?: number;
  duration?: number;
}

export interface QueueItem {
  type: "text" | "image" | "kpi" | "emoji" | "mode" | "kpi_wall" | "dual_status";
  data: Record<string, unknown>;
  duration?: number;
}

export interface QueueRequest {
  items: QueueItem[];
  interval?: number;
  loop?: boolean;
}

/** Body for POST /api/v1/render. type:"kpi_wall" is added in Phase 1a. */
export interface RenderRequest {
  type: "text" | "kpi" | "emoji" | "mode" | "kpi_wall" | "dual_status";
  // text
  text?: string;
  color?: RGB | ColorPreset;
  bg_color?: RGB;
  scale?: number;
  // kpi
  label?: string;
  value?: string;
  subtitle?: string;
  bar_pct?: number;
  // emoji
  emoji?: string;
  // mode + bg
  mode?: AnimationMode;
  bg_mode?: AnimationMode;
  bg_speed?: number;
  brightness?: number;
  // kpi_wall
  top?: string;
  bottom?: string;
  top_color?: ColorPreset;
  bottom_color?: ColorPreset;
  // dual_status
  mrr?: string;
  count?: string;
  count_color?: ColorPreset | RGB;
  // fit (text + kpi_wall)
  fit_mode?: FitMode;
  // render-only
  preview_frame?: number;
  scale_preview?: number;
}

// ── Responses ─────────────────────────────────────────────

export interface QueuedResponse {
  status: "queued";
  id: string | number;
  [k: string]: unknown;
}

/** Hand-augmented: /api/kpi_wall response (api.py:521). */
export interface KpiWallResponse {
  status: "queued";
  id: string | number;
  bg_mode: AnimationMode;
}

export interface DisplayStatus {
  push_count: number;
  error_count: number;
  last_push_ms: number | null;
  last_frame_ms: number | null;
  last_error: string | null;
  avg_push_ms: number;
  animating: boolean;
  anim_mode: AnimationMode | null;
  anim_fps: number;
}

export interface StatusResponse {
  queue_size: number;
  current_id: string | number | null;
  display: DisplayStatus;
  [k: string]: unknown;
}

export interface LogEntry {
  seq: number;
  ts: number;
  level: string;
  name: string;
  message: string;
}

export interface LogsResponse {
  entries: LogEntry[];
  last_seq: number;
}

export interface ImagesResponse {
  images: string[];
}

export interface UploadResponse {
  status: "uploaded";
  filename: string;
  size: number;
}

export interface EmojiRequest {
  emoji?: string;
  bg_color?: RGB;
  brightness?: number;
  duration?: number;
}

export interface QueueResponse {
  status: "slideshow_started";
  item_count: number;
  interval: number;
  loop: boolean;
}

// ── v3 Ops contract (CONTRACT.md) ─────────────────────────
// All times are unix epoch seconds (float); money is integer cents (*_minor).

export type PanelState = "DIGEST" | "COLLECT" | "ANNOUNCE" | "ALARM" | "PIN";

export type BeatKind =
  | "digest"
  | "announcement"
  | "alarm"
  | "kpi_clock"
  | "text_fx"
  | "mode"
  | "blackout"
  | "static";

export interface DigestSlotClock {
  clock: 1;
}
export interface DigestSlotMetric {
  label: string;
  hero: string;
  context?: string;
  r: number;
  g: number;
  b: number;
  bar_pct?: number | null;
}
export type DigestSlot = DigestSlotClock | DigestSlotMetric;

export interface Beat {
  kind: BeatKind;
  started_at: number;
  /** 0 = until replaced. */
  duration_ms: number;
  /** Kind-specific; exactly what was sent to the Pico. Loosely typed on purpose. */
  params: Record<string, unknown>;
}

export interface NowResponse {
  server_time: number;
  state: PanelState;
  night: boolean;
  quiet_until: number | null;
  brightness: number;
  beat: Beat | null;
  /** v3.4: active scene name. */
  scene?: string;
}

export interface DayAggregate {
  day: string;
  received_minor: number;
  payments: number;
  customers: number;
  refunded_minor: number;
  goal_minor: number | null;
}

export type IncidentSeverity = "critical" | "warn" | "info";
export type IncidentStatus = "open" | "acked" | "resolved";

export interface Incident {
  ref: string;
  system: string;
  severity: IncidentSeverity;
  headline: string;
  detail: string | null;
  source: string | null;
  opened_at: number;
  last_seen: number;
  /** Times re-fired while open. */
  count: number;
  acked_at: number | null;
  resolved_at: number | null;
  echoes_done: number;
  next_echo_at: number | null;
  status: IncidentStatus;
}

export interface SourceHealth {
  name: string;
  last_seen: number;
  last_type: string | null;
  events_today: number;
  /** Only heartbeat-declared sources have an interval. */
  interval_s: number | null;
  silent_s: number;
  healthy: boolean;
}

export interface LatencySample {
  id: number;
  type: string;
  ts: number;
  latency_s: number;
  summary: string;
}

export interface LatencyBlock {
  n: number;
  p50_s: number | null;
  p95_s: number | null;
  max_s: number | null;
  samples: LatencySample[];
}

export interface RejectedEvent {
  ts: number;
  status: number;
  reason: string;
  field: string | null;
  source: string | null;
}

export interface RejectedBlock {
  today: number;
  last: RejectedEvent | null;
}

export interface PendingItem {
  type: string;
  merged_n: number;
  summary?: string;
}

export interface BudgetBlock {
  used: number;
  max: number;
  window_s: number;
}

export type MetricUnit = "currency" | "count" | "pct" | string;

export interface DigestMetric {
  metric: string;
  label: string;
  value: number | string | null;
  unit: MetricUnit;
  ts: number | null;
  stale: boolean;
  display: string;
  /** v3.1: last values, for UI sparklines. */
  spark?: number[];
}

export interface DigestBlock {
  /** Ordered list the resting screen rotates (legacy; derived from slides). */
  metrics: string[];
  max_age_h: number;
  available: DigestMetric[];
  /** v3.1 scene. */
  slides?: Slide[];
  style?: SceneStyle;
}

export interface DigestConfigRequest {
  metrics?: string[];
  max_age_h?: number;
  slides?: Slide[];
  style?: SceneStyle;
}

// ── v3.1 Scenes (Estúdio) ─────────────────────────────────

export type BgMode = "none" | "matrix" | "stars" | "sparkle" | "waves" | "rain";
export type Transition = "push" | "slide" | "fade" | "wipe" | "cut";

export interface BgLayer {
  mode: BgMode;
  r: number;
  g: number;
  b: number;
  /** 0–100 */
  dim: number;
  /** 10–400 (%) */
  speed: number;
}

interface SlideBase {
  id: string;
  /** Per-slide background override; null = explicitly none; absent = global. */
  bg?: BgLayer | null;
  /** Per-slide dwell (ms). */
  ms?: number;
  /** Ícone 6×6 do rótulo no painel; ausente = automático pelo tipo; "none" = sem. */
  icon?: string;
}
export interface ClockSlide extends SlideBase {
  kind: "clock";
}
export interface TodaySlide extends SlideBase {
  kind: "today";
}
export interface MetricSlide extends SlideBase {
  kind: "metric";
  metric: string;
  color?: RGB;
  spark?: boolean;
  /** Meta no mesmo unit do valor (moeda = centavos): barra + marcos a cada 10% ≥ 50%. */
  goal?: number;
}
export interface TextSlide extends SlideBase {
  kind: "text";
  label: string;
  text: string;
  context?: string;
  color?: RGB;
}
export type Slide = ClockSlide | TodaySlide | MetricSlide | TextSlide;

/** Abertura do cartão de pagamento no painel (jackpot aprovado em 16/10). */
export type PaymentHerald = "jackpot" | "bag" | "dollar" | "coins" | "classic";

export interface SceneStyle {
  bg: BgLayer | null;
  transition: Transition;
  trans_ms: number;
  slot_ms: number;
  outline: boolean;
  celebrate: boolean;
  /** Ausente em cenas antigas = jackpot (padrão do servidor). */
  payment_herald?: PaymentHerald;
}

export interface SceneDraft {
  slides: Slide[];
  style: SceneStyle;
  max_age_h?: number;
}

/** Firmware digest cfg (what set_digest_json receives). Loosely typed. */
export interface DigestCfg {
  slots: Record<string, unknown>[];
  bg?: BgLayer | null;
  transition?: Transition;
  trans_ms?: number;
  slot_ms?: number;
  outline?: number;
  [k: string]: unknown;
}

export interface DigestPreviewResponse {
  cfg: DigestCfg;
  warnings: string[];
}

export interface OpsResponse {
  simulated?: boolean;
  now: NowResponse;
  day: DayAggregate;
  incidents: Incident[];
  sources: SourceHealth[];
  latency: LatencyBlock;
  rejected: RejectedBlock;
  pending: PendingItem[];
  budget: BudgetBlock;
  digest: DigestBlock;
  state: PanelState;
  night: boolean;
  quiet_until: number | null;
  caps: string[];
  /** v3.4 */
  scenes?: { active: ActiveScene; names: string[] };
}

export type HistoryKind = "events" | "kpi";

export interface HistoryEntry {
  id: number;
  ts: number;
  /** Source fact time (when the payment happened). */
  occurred_at: number | null;
  /** When the panel started showing it; null = never (yet) shown. */
  shown_at: number | null;
  latency_s: number | null;
  type: string;
  source: string;
  plan: string;
  summary: string;
  severity: IncidentSeverity | null;
  ref: string | null;
}

// ── v3.4 Scene library + schedule ─────────────────────────

export const DEFAULT_SCENE = "Padrão";

export interface ScheduleEntry {
  id: string;
  /** Library name or "Padrão". */
  scene: string;
  /** 0 = seg … 6 = dom */
  days: number[];
  /** "HH:MM" panel-local; end < start crosses midnight. */
  start: string;
  end: string;
}

export interface ActiveScene {
  name: string;
  reason: "incident" | "schedule" | "default";
  entry_id?: string;
  until?: number;
}

export interface LibraryScene {
  name: string;
  scene: SceneDraft;
  updated_at: number;
}

export interface ScenesResponse {
  library: LibraryScene[];
  schedule: ScheduleEntry[];
  incident_scene: string | null;
  active: ActiveScene;
}
