// Beats de exemplo no formato de GET /api/v1/now — params iguais aos que o
// engine (server/wrapper/grammar.py + engine._build_digest_cfg) manda ao Pico.
import { bgPreviewBeat } from "./firmware";
import type { BG, DigestParams, NowBeat } from "./types";

export interface MirrorFixture {
  name: string;
  beat: NowBeat;
  /** Momentos interessantes (ms desde started_at) para QA visual. */
  shots: number[];
}

const GREEN = [0, 255, 70] as const;
const BST_S = 3600; // Pi em Londres (BST): pi_unix_sec = timegm(localtime())

const PAYMENT = {
  tag: "PAGO",
  glyph: "R$",
  hero: "1,4K",
  steps: ["1,2K", "1,3K", "1,3K", "1,4K"],
  steps_ms: [250, 180, 150, 920],
  context: "+140 EXEMPLO",
  words: "",
  r: GREEN[0],
  g: GREEN[1],
  b: GREEN[2],
  bar_pct: 46,
  strobe: 1,
  hold_ms: 5000,
  sparkle: 0,
};

/** Cores de miniatura por modo (as que o Estúdio sugere). */
const BG_PREVIEW: Record<Exclude<BG["mode"], "none">, BG> = {
  matrix: { mode: "matrix", r: 0, g: 255, b: 70, dim: 40 },
  stars: { mode: "stars", r: 235, g: 225, b: 180, dim: 60 },
  sparkle: { mode: "sparkle", r: 255, g: 200, b: 80, dim: 70 },
  waves: { mode: "waves", r: 50, g: 150, b: 255, dim: 40 },
  rain: { mode: "rain", r: 90, g: 160, b: 255, dim: 60 },
};

/** Digest de 3 slots (relógio, HOJE, MRR) + ticker/badge, com extras v3.1. */
function digest(startedAt: number, extra: Partial<DigestParams>): NowBeat {
  return {
    kind: "digest",
    started_at: startedAt,
    duration_ms: 0,
    params: {
      slots: [
        { clock: 1 },
        { label: "HOJE", hero: "1,4K", context: "3 PG", r: GREEN[0], g: GREEN[1], b: GREEN[2], bar_pct: 46 },
        { label: "MRR", hero: "24.5K", context: "+2,1% 7d", r: GREEN[0], g: GREEN[1], b: GREEN[2], cr: 0, cg: 200, cb: 60 },
      ],
      ticker: "cw ! · 3 PG HOJE · +1 FILA",
      badge: 2,
      badge_red: 1,
      brightness: 70,
      pi_unix_sec: Math.floor(startedAt) + BST_S,
      slot_ms: 6000,
      trans_ms: 600,
      outline: 1,
      ...extra,
    },
  };
}

/** Fixtures com timeline começando em `startedAt` (epoch s). */
export function mirrorFixtures(startedAt: number): MirrorFixture[] {
  return [
    {
      name: "digest",
      beat: {
        kind: "digest",
        started_at: startedAt,
        duration_ms: 0,
        params: {
          slots: [
            { clock: 1 },
            { label: "HOJE", hero: "1,4K", context: "3 PG", r: GREEN[0], g: GREEN[1], b: GREEN[2], bar_pct: 46, icon: "money" },
            { label: "MRR", hero: "24.5K", context: "+2,1% 7d", r: GREEN[0], g: GREEN[1], b: GREEN[2], bar_pct: -1, icon: "chart" },
          ],
          ticker: "cw ! · 3 PG HOJE · +1 FILA",
          badge: 2,
          badge_red: 1,
          brightness: 70,
          pi_unix_sec: Math.floor(startedAt) + BST_S,
        },
      },
      // relógio, slide-in do HOJE, HOJE assentado, MRR
      shots: [2500, 6150, 8100, 14000],
    },
    // ── v3.1: fundos + transições ──
    {
      name: "digest-matrix-push",
      beat: digest(startedAt, { bg: { mode: "matrix", r: 0, g: 255, b: 70, dim: 35, speed: 100 }, transition: "push" }),
      // matrix em 0/1000/2000 (movimento), meio do push (6000+300), HOJE assentado
      shots: [0, 1000, 2000, 6150, 6300, 6450, 8000],
    },
    {
      name: "digest-stars-wipe",
      beat: digest(startedAt, { bg: { mode: "stars", r: 235, g: 225, b: 180, dim: 60, speed: 100 }, transition: "wipe" }),
      shots: [2000, 6150, 6300, 6450, 12300],
    },
    {
      name: "digest-sparkle-fade",
      beat: digest(startedAt, { bg: { mode: "sparkle", r: 235, g: 225, b: 180, dim: 70, speed: 100 }, transition: "fade" }),
      shots: [2000, 6100, 6200, 6300, 6450, 8000],
    },
    {
      name: "digest-spark-slide",
      beat: {
        kind: "digest",
        started_at: startedAt,
        duration_ms: 0,
        params: {
          slots: [
            {
              label: "MRR",
              hero: "24.5K",
              context: "+2,1% 7d",
              r: GREEN[0],
              g: GREEN[1],
              b: GREEN[2],
              cr: 0,
              cg: 200,
              cb: 60,
              spark: [41.2, 42.0, 41.8, 43.5, 44.1, 43.9, 45.2, 46.0, 45.7, 47.1, 48.0, 48.7],
            },
            { clock: 1, ms: 4000 },
          ],
          transition: "slide",
          trans_ms: 600,
          slot_ms: 6000,
          brightness: 70,
          pi_unix_sec: Math.floor(startedAt) + BST_S,
        },
      },
      shots: [2000, 6300, 10300],
    },
    {
      name: "announcement-payment-sparkle",
      beat: {
        kind: "announcement",
        started_at: startedAt,
        duration_ms: 1800 + 1500 + 5000 + 1000,
        params: { ...PAYMENT, bg: { mode: "sparkle", r: 0, g: 255, b: 70, dim: 45, speed: 100 } },
      },
      shots: [600, 3000, 7400],
    },
    // aberturas do pagamento (v3.6): jackpot é o padrão; as outras ficam no Estúdio
    ...(["jackpot", "bag", "dollar", "coins"] as const).map((herald) => ({
      name: `announcement-herald-${herald}`,
      beat: {
        kind: "announcement" as const,
        started_at: startedAt,
        duration_ms: 1800 + 1500 + 5000 + 1000,
        params: { ...PAYMENT, herald, bg: { mode: "sparkle" as const, r: 0, g: 255, b: 70, dim: 45, speed: 100 } },
      },
      shots: [300, 700, 1100, 1450, 1750],
    })),
    ...(["matrix", "stars", "sparkle", "waves", "rain"] as const).map((mode) => ({
      name: `bg-${mode}`,
      beat: bgPreviewBeat(BG_PREVIEW[mode], startedAt),
      shots: [1000, 2000],
    })),
    {
      name: "announcement-payment",
      beat: {
        kind: "announcement",
        started_at: startedAt,
        duration_ms: 1800 + 1500 + 5000 + 1000,
        params: PAYMENT,
      },
      // herald (borda+zoom), odometer, freeze-flash, feature (marquee), release
      shots: [100, 600, 1900, 3350, 4500, 7200, 7400],
    },
    {
      name: "alarm-server",
      beat: {
        kind: "alarm",
        started_at: startedAt,
        duration_ms: 12000,
        params: { line1: "SERVER", line2: "checkout 5xx", strobe_ms: 4000, latch_ms: 8000, brightness: 100 },
      },
      // strobe A (vermelho), strobe B (preto+borda), latch com borda, latch marquee
      shots: [100, 350, 4050, 6500],
    },
    // ── v3.5: badge no canto, negrito M/W, glyphs '!'/'✓', alarme com páginas ──
    {
      name: "digest-incident-badge",
      beat: {
        kind: "digest",
        started_at: startedAt,
        duration_ms: 0,
        params: {
          slots: [
            { label: "SERVER", hero: "5XX", context: "HÁ 6 MIN", r: 255, g: 40, b: 40, icon: "alert", incident: 1 },
            { label: "MÊS", hero: "12,4K", context: "LATÊNCIA", r: GREEN[0], g: GREEN[1], b: GREEN[2], icon: "money", bar_pct: 62 },
            { label: "INADIMPLEN", hero: "7", context: "REUNIÃO", r: 255, g: 150, b: 30, icon: "users" },
            { label: "MRR DEMO", hero: "24.5K", context: "+2,1% 7d", r: GREEN[0], g: GREEN[1], b: GREEN[2], icon: "chart", cr: 0, cg: 200, cb: 60 },
          ],
          transition: "cut",
          slot_ms: 4000,
          badge: 2,
          badge_red: 1,
          brightness: 100,
          pi_unix_sec: Math.floor(startedAt) + BST_S,
        },
      },
      // incidente (sem badge), MÊS + badge vermelho, rótulo longo sob o badge, MRR DEMO
      shots: [1000, 5000, 9000, 13000],
    },
    {
      name: "digest-badge-orange",
      beat: digest(startedAt, { badge: 13, badge_red: 0, transition: "cut", ticker: "" }),
      shots: [7000, 13000],
    },
    {
      name: "announcement-warn",
      beat: {
        kind: "announcement",
        started_at: startedAt,
        duration_ms: 1800 + 4000 + 1000,
        params: { tag: "ALERTA", glyph: "!", hero: "ROUTER", context: "LATÊNCIA ALTA", r: 255, g: 150, b: 30, bar_pct: -1, strobe: 0, hold_ms: 4000 },
      },
      shots: [300, 700, 2000, 3500],
    },
    {
      name: "announcement-resolved",
      beat: {
        kind: "announcement",
        started_at: startedAt,
        duration_ms: 1800 + 5000 + 1000,
        params: { tag: "RESOLVIDO", glyph: "\u2713", hero: "ROUTER", context: "EM 12 MIN", r: GREEN[0], g: GREEN[1], b: GREEN[2], bar_pct: -1, strobe: 1, hold_ms: 5000 },
      },
      shots: [100, 700, 2500],
    },
    {
      name: "announcement-milestone",
      beat: {
        kind: "announcement",
        started_at: startedAt,
        duration_ms: 1800 + 7200 + 1000,
        params: { tag: "MARCO", glyph: "K", hero: "100K", context: "MRR 100K", r: GREEN[0], g: GREEN[1], b: GREEN[2], bar_pct: -1, strobe: 1, hold_ms: 7200, sparkle: 1 },
      },
      shots: [2500],
    },
    {
      name: "alarm-short",
      beat: {
        kind: "alarm",
        started_at: startedAt,
        duration_ms: 12000,
        params: { line1: "SERVER", line2: "ERRO 5XX", strobe_ms: 4000, latch_ms: 8000, brightness: 100 },
      },
      shots: [100, 350, 4050],
    },
    {
      name: "alarm-echo-pages",
      beat: {
        kind: "alarm",
        started_at: startedAt,
        duration_ms: 9000,
        params: { line1: "SERVER", line2: "ERRO 5XX|HA 2 MIN", strobe_ms: 1000, latch_ms: 8000, brightness: 100 },
      },
      // página 1 no strobe B, latch página 1, latch página 2
      shots: [300, 1500, 3700],
    },
    {
      name: "alarm-long-marquee",
      beat: {
        kind: "alarm",
        started_at: startedAt,
        duration_ms: 12000,
        params: { line1: "SERVER", line2: "CHECKOUT 5XX > 5% EM 5 MIN", strobe_ms: 4000, latch_ms: 8000, brightness: 100 },
      },
      shots: [4000, 5000, 9000],
    },
    {
      name: "kpi-clock",
      beat: {
        kind: "kpi_clock",
        started_at: startedAt,
        duration_ms: 0,
        params: {
          label: "MRR",
          value: "24.5K",
          amount: "R$ 24.500",
          rgb: [GREEN[0], GREEN[1], GREEN[2]],
          bar_pct: 62,
          brightness: 70,
          pi_unix_sec: Math.floor(startedAt) + BST_S,
        },
      },
      shots: [100, 500],
    },
    {
      name: "fx-word-by-word",
      beat: {
        kind: "text_fx",
        started_at: startedAt,
        duration_ms: 6000,
        params: { effect: "word_by_word", text: "BOM DIA TIME", rgb: [235, 225, 180], brightness: 70 },
      },
      shots: [100, 700],
    },
    {
      name: "fx-zoom",
      beat: {
        kind: "text_fx",
        started_at: startedAt,
        duration_ms: 1800,
        params: { effect: "zoom", text: "1,4K", rgb: [0, 255, 70], brightness: 70 },
      },
      shots: [30, 200],
    },
    {
      name: "mode-rainbow",
      beat: { kind: "mode", started_at: startedAt, duration_ms: 0, params: { mode: "rainbow" } },
      shots: [0],
    },
  ];
}
