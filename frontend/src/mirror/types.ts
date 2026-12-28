// GET /api/v1/now — o que o painel físico está mostrando agora (CONTRACT.md).
// `params` é EXATAMENTE o que o Pico recebeu nos setters do led/animator.py.

export type BeatKind =
  | "digest"
  | "announcement"
  | "alarm"
  | "kpi_clock"
  | "text_fx"
  | "mode"
  | "blackout"
  | "static";

export type Rgb = [number, number, number];

/** Modos de fundo animado do firmware v3.1 (_draw_bg). */
export type BgMode = "matrix" | "stars" | "sparkle" | "waves" | "rain" | "none";

/** Camada de fundo (v3.1): cor, dim 0–100 (default 35), speed 10–400 % (default 100). */
export interface BG {
  mode: BgMode;
  r?: number;
  g?: number;
  b?: number;
  dim?: number;
  speed?: number;
}

export type DigestTransition = "push" | "slide" | "fade" | "wipe" | "cut";

interface DigestSlotCommon {
  /** id do slide do Estúdio (o firmware ignora; a UI mapeia card ↔ slot). */
  id?: string;
  /** Ícone 6×6 do rótulo (money/chart/users/alert/clock/star/target/heart). */
  icon?: string;
  /** Slot de incidente (v3.5): não desenha o badge de incidentes no canto. */
  incident?: number | boolean;
  /** Dwell deste slot (ms); 0/ausente = cfg.slot_ms. */
  ms?: number;
  /** Fundo só deste slot (sobrepõe cfg.bg). */
  bg?: BG | null;
}
export interface DigestClockSlot extends DigestSlotCommon {
  clock: 1 | true;
}
export interface DigestKpiSlot extends DigestSlotCommon {
  clock?: 0 | false;
  label?: string;
  hero?: string;
  context?: string;
  r?: number;
  g?: number;
  b?: number;
  bar_pct?: number | null;
  /** ≤28 valores → mini gráfico de linha nas rows 49–54 (substitui a barra). */
  spark?: number[];
  /** Cor do contexto (ex.: delta verde/laranja); sem cr = 70 % da cor do slot. */
  cr?: number;
  cg?: number;
  cb?: number;
}
export type DigestSlot = DigestClockSlot | DigestKpiSlot;

/** cfg do set_digest_json. */
export interface DigestParams {
  slots?: DigestSlot[];
  ticker?: string;
  badge?: number;
  badge_red?: number;
  brightness?: number;
  /** v3.1: fundo global (slot.bg tem prioridade). */
  bg?: BG | null;
  transition?: DigestTransition;
  /** Duração da transição (default 600). */
  trans_ms?: number;
  /** Dwell padrão por slot (default 6000). */
  slot_ms?: number;
  /** Placas pretas atrás do texto quando há fundo ativo (default 1). */
  outline?: number | boolean;
  /** Epoch "local-shifted" (calendar.timegm(localtime())) — o Pico não tem TZ. */
  pi_unix_sec?: number;
  /** Opcional: deslocamento de fuso do Pi em segundos, se o servidor mandar. */
  tz_offset_s?: number;
}

/** cfg do set_announcement_json. */
export interface AnnouncementParams {
  /** Abertura especial do pagamento (protótipo 16/10): bag | dollar | coins | jackpot. */
  herald?: string;
  tag?: string;
  glyph?: string;
  hero?: string;
  steps?: string[];
  steps_ms?: number[];
  context?: string;
  words?: string;
  r?: number;
  g?: number;
  b?: number;
  bar_pct?: number | null;
  strobe?: number;
  hold_ms?: number;
  sparkle?: number;
  /** v3.1: fundo animado desenhado logo após o clear. */
  bg?: BG | null;
}

export interface AlarmParams {
  line1?: string;
  line2?: string;
  strobe_ms?: number;
  latch_ms?: number;
  brightness?: number;
}

export interface KpiClockParams {
  label?: string;
  value?: string;
  amount?: string;
  rgb?: Rgb;
  bar_pct?: number | null;
  brightness?: number;
  pi_unix_sec?: number;
  tz_offset_s?: number;
}

export interface TextFxParams {
  effect?: string;
  text?: string;
  rgb?: Rgb;
  brightness?: number;
  /** Opcional: fps real do pump (o efeito é indexado por frame, não por tempo). */
  fps?: number;
}

export interface ModeParams {
  mode?: string;
  speed?: number;
  brightness?: number;
  fps?: number;
}

export interface StaticParams {
  summary?: string;
}

interface BeatBase<K extends string, P> {
  kind: K;
  /** Origem da timeline no Pico (epoch s): elapsed_ms = agora − started_at. */
  started_at: number;
  /** 0 = até ser substituído. */
  duration_ms: number;
  params: P;
}

export type NowBeat =
  | BeatBase<"digest", DigestParams>
  | BeatBase<"announcement", AnnouncementParams>
  | BeatBase<"alarm", AlarmParams>
  | BeatBase<"kpi_clock", KpiClockParams>
  | BeatBase<"text_fx", TextFxParams>
  | BeatBase<"mode", ModeParams>
  | BeatBase<"blackout", Record<string, never>>
  | BeatBase<"static", StaticParams>;

export type EngineState = "DIGEST" | "COLLECT" | "ANNOUNCE" | "ALARM" | "PIN";

export interface NowResponse {
  /** Relógio do servidor (epoch s) — offset = server_time − Date.now()/1000. */
  server_time: number;
  state: EngineState | string;
  night: boolean;
  quiet_until: number | null;
  /** 0–100, brilho do beat atual. */
  brightness: number;
  beat: NowBeat | null;
}
