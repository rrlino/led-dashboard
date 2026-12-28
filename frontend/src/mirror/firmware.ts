// Port fiel dos caminhos de render de led/animator.py (MicroPython no RP2040).
//
// O Pi manda o cfg uma vez e o Pico desenha cada frame sozinho, indexado por
// elapsed_ms desde o setter. Aqui rodamos a MESMA lógica num framebuffer 64×64
// RGB para o espelho do navegador. Regras do port:
//  - constantes, layout e ordem de desenho copiados do firmware (inclusive os
//    bugs: ver alarme fase A);
//  - aritmética inteira do Python: `//` = floor, `%` com sinal do divisor;
//  - strings: len/slice por code point (como str do Python); o desenho com a
//    fonte do PicoGraphics anda pelos bytes UTF-8 (font6.ts), como o C++.
import { font6Measure, font6Text } from "./font6";
import { drawHerald } from "./heralds";
import type {
  AlarmParams,
  AnnouncementParams,
  DigestParams,
  DigestSlot,
  KpiClockParams,
  ModeParams,
  NowBeat,
  TextFxParams,
} from "./types";
import type { BG } from "./types";

export type { BG, BgMode, DigestParams, DigestSlot, DigestTransition, NowBeat } from "./types";

export const W = 64;
export const H = 64;

/** RGB 8-bit por pixel, linha a linha (64·64·3 bytes). */
export class Framebuffer {
  readonly width = W;
  readonly height = H;
  readonly data = new Uint8ClampedArray(W * H * 3);
}

// ── PicoGraphics (PEN_RGB888) ─────────────────────────────────────────

const INT32_MAX = 2147483647;

/** Subconjunto do PicoGraphics que o animator usa. Pen = RGB888 empacotado. */
export class Gfx {
  private r = 0;
  private g = 0;
  private b = 0;
  /** _dim_pen(b_pct) do firmware v3: digest/alarm escurecem pelo brilho. */
  penPct = 100;
  // Clip do PicoGraphics: set_clip = bounds ∩ rect; pixel/rectangle/clear respeitam.
  private cx = 0;
  private cy = 0;
  private cw = W;
  private ch = H;
  constructor(private readonly fb: Framebuffer) {}

  createPen(r: number, g: number, b: number): number {
    const k = this.penPct;
    const d = (v: number) => (k >= 100 ? v : Math.floor((v * k) / 100));
    const c = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
    return (c(d(r)) << 16) | (c(d(g)) << 8) | c(d(b));
  }
  setPen(p: number): void {
    this.r = (p >> 16) & 0xff;
    this.g = (p >> 8) & 0xff;
    this.b = p & 0xff;
  }
  /** set_clip(x, y, w, h): Rect::intersection com os limites (w/h podem ficar ≤ 0 = vazio). */
  setClip(x: number, y: number, w: number, h: number): void {
    const x1 = Math.max(0, x);
    const y1 = Math.max(0, y);
    const x2 = Math.min(W, x + w);
    const y2 = Math.min(H, y + h);
    this.cx = x1;
    this.cy = y1;
    this.cw = x2 - x1;
    this.ch = y2 - y1;
  }
  removeClip(): void {
    this.cx = 0;
    this.cy = 0;
    this.cw = W;
    this.ch = H;
  }
  /** clear() = rectangle(clip) — com clip ativo só limpa a área do clip. */
  clear(): void {
    this.rectangle(this.cx, this.cy, this.cw, this.ch);
  }
  pixel(x: number, y: number): void {
    if (x < this.cx || y < this.cy || x >= this.cx + this.cw || y >= this.cy + this.ch) return;
    const o = (y * W + x) * 3;
    const d = this.fb.data;
    d[o] = this.r;
    d[o + 1] = this.g;
    d[o + 2] = this.b;
  }
  rectangle(x: number, y: number, w: number, h: number): void {
    const x0 = Math.max(this.cx, x);
    const y0 = Math.max(this.cy, y);
    const x1 = Math.min(this.cx + this.cw, x + w);
    const y1 = Math.min(this.cy + this.ch, y + h);
    const d = this.fb.data;
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const o = (yy * W + xx) * 3;
        d[o] = this.r;
        d[o + 1] = this.g;
        d[o + 2] = this.b;
      }
    }
  }
  /**
   * PicoGraphics::line — DDA 16.16 que NÃO desenha o ponto final; horizontal
   * via pixel_span (start..end-1), vertical start..end-1.
   */
  line(x1: number, y1: number, x2: number, y2: number): void {
    if (y1 === y2) {
      const s = Math.min(x1, x2);
      this.rectangle(s, y1, Math.max(x1, x2) - s, 1);
      return;
    }
    if (x1 === x2) {
      const s = Math.min(y1, y2);
      const len = Math.max(y1, y2) - s;
      for (let y = s; y < s + len; y++) this.pixel(x1, y);
      return;
    }
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (Math.abs(dx) > Math.abs(dy)) {
      let s = Math.abs(dx);
      const sx = dx < 0 ? -1 : 1;
      const sy = Math.trunc((dy * 65536) / s); // C: divisão inteira trunca
      let x = x1;
      let y = y1 * 65536;
      while (s--) {
        this.pixel(x, y >> 16);
        y += sy;
        x += sx;
      }
    } else {
      let s = Math.abs(dy);
      const sy = dy < 0 ? -1 : 1;
      const sx = Math.trunc((dx * 65536) / s);
      let y = y1;
      let x = x1 * 65536;
      while (s--) {
        this.pixel(x >> 16, y);
        y += sy;
        x += sx;
      }
    }
  }
  /** MicroPython text(text, x, y, wordwrap=INT32_MAX, scale=2, angle=0, spacing=1). */
  text(s: string, x: number, y: number, wrap = INT32_MAX, scale = 2, spacing = 1): void {
    font6Text((rx, ry, rw, rh) => this.rectangle(rx, ry, rw, rh), s, x | 0, y | 0, wrap, Math.max(1, scale | 0), spacing);
  }
  measureText(s: string, scale = 2, spacing = 1): number {
    return font6Measure(s, scale, spacing);
  }
}

// ── helpers de Python ─────────────────────────────────────────────────

const fdiv = (a: number, b: number) => Math.floor(a / b);
const pmod = (a: number, b: number) => ((a % b) + b) % b;
const plen = (s: string) => Array.from(s).length;
const pslice = (s: string, n: number) => Array.from(s).slice(0, n).join("");
/** str.strip() do Python (espaço em branco ASCII + Unicode). */
const pyStrip = (s: string) => s.trim();
const pstr = (v: unknown) => (v == null ? "" : String(v));
const num = (v: unknown, def: number): number => (typeof v === "number" && Number.isFinite(v) ? v : def);
const int = (v: number) => Math.trunc(v);
const clampPct = (v: number) => Math.max(0, Math.min(100, int(v)));
/** Lookup sem herdar do prototype ("toString" não é efeito). */
const own = <T>(table: Record<string, T>, key: string): T | undefined =>
  Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

/** Partes UTC de um epoch (o Pico interpreta o epoch "local-shifted" como UTC). */
function gmtime(sec: number): [number, number, number, number, number, number] {
  const d = new Date(sec * 1000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()];
}

function fmt2(n: number): string {
  if (n < 0) n = 0;
  return n < 10 ? "0" + n : String(n);
}
function fmt4(n: number): string {
  if (n < 0) n = 0;
  let s = String(n);
  while (s.length < 4) s = "0" + s;
  return s;
}

/**
 * Fuso (s) do epoch que o Pi mandou. O Pi manda calendar.timegm(localtime()),
 * então pi_unix_sec − started_at ≈ fuso num set "duro". Num soft update do
 * digest o pi_unix_sec é mais novo (o firmware mantém o sync antigo), então só
 * aceitamos a diferença quando ela cai rente a um múltiplo de 15 min; senão,
 * fuso do navegador (o painel e o escritório estão no mesmo fuso).
 */
export function tzShiftS(startedAt: number, params: { pi_unix_sec?: number; tz_offset_s?: number }): number {
  if (typeof params.tz_offset_s === "number") return params.tz_offset_s;
  if (typeof params.pi_unix_sec === "number") {
    const d = params.pi_unix_sec - startedAt;
    const q = Math.round(d / 900) * 900;
    if (Math.abs(d - q) <= 60) return q;
  }
  return -new Date(startedAt * 1000).getTimezoneOffset() * 60;
}

// ── fonte BC 5×7 (_BC_FONT) ───────────────────────────────────────────

const BC_FONT_W = 5;
const BC_FONT_H = 7;
const BC_FONT_ADVANCE = 6;

const BC_FONT: Record<string, readonly number[]> = {
  "0": [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
  "1": [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  "2": [0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111],
  "3": [0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110],
  "4": [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  "5": [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  "6": [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  "7": [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  "8": [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  "9": [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
  ":": [0b00000, 0b00100, 0b00000, 0b00000, 0b00000, 0b00100, 0b00000],
  "/": [0b00001, 0b00010, 0b00010, 0b00100, 0b01000, 0b01000, 0b10000],
  ".": [0, 0, 0, 0, 0, 0, 0b10000],
  "-": [0b00000, 0b00000, 0b00000, 0b01110, 0b00000, 0b00000, 0b00000],
  "+": [0b00000, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0b00000],
  "%": [0b11001, 0b11010, 0b00100, 0b01000, 0b10000, 0b01011, 0b10011],
  ",": [0b00000, 0b00000, 0b00000, 0b01100, 0b01100, 0b00100, 0b01000],
  " ": [0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b00000],
  k: [0b10000, 0b10000, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010],
  K: [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
  M: [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
  S: [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  $: [0b00100, 0b01110, 0b10101, 0b11100, 0b00111, 0b10101, 0b01000],
  // v3.5: glyphs do herald de alerta (warn) e de resolvido
  "!": [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00000, 0b00100],
  "\u2713": [0b00000, 0b00001, 0b00001, 0b00010, 0b10010, 0b10100, 0b01000], // ✓
};

/** _bc_is_word: letra fora da BC → a palavra inteira vai em font6 (nunca misturar fontes). */
function bcIsWord(text: string): boolean {
  for (const ch of Array.from(text)) if (ch !== " " && own(BC_FONT, ch) === undefined) return true;
  return false;
}

function bcMeasure(text: string): number {
  if (!text) return 0;
  if (bcIsWord(text)) return font6Measure(text, 1);
  const dots = text.split(".").length - 1;
  return plen(text) * BC_FONT_ADVANCE - dots * (BC_FONT_ADVANCE - 2);
}

function bcDrawText(g: Gfx, text: string, x: number, y: number, scale: number, pen: number, bold = false): number {
  g.setPen(pen);
  if (bcIsWord(text)) {
    g.text(text, x, y, -1, scale);
    if (bold) g.text(text, x + 1, y, -1, scale);
    return bcMeasure(text) * scale;
  }
  const bw = bold ? scale + 1 : scale;
  const bh = bw;
  let cx = x;
  const adv = BC_FONT_ADVANCE * scale;
  for (const ch of Array.from(text)) {
    const glyph = own(BC_FONT, ch);
    if (glyph) {
      for (let ry = 0; ry < BC_FONT_H; ry++) {
        const row = glyph[ry];
        if (!row) continue;
        const py = y + ry * scale;
        for (let rx = 0; rx < BC_FONT_W; rx++) {
          if (row & (1 << (BC_FONT_W - 1 - rx))) {
            const px = cx + rx * scale;
            if (scale === 1 && !bold) g.pixel(px, py);
            else g.rectangle(px, py, bw, bh);
          }
        }
      }
    } else {
      // Fallback: fonte padrão do PicoGraphics (font6), célula de 6·scale.
      g.text(ch, cx, y, -1, scale);
      if (bold) g.text(ch, cx + 1, y, -1, scale);
    }
    cx += ch === "." ? 2 * scale : adv;
  }
  return cx - x;
}

function bcDrawCentered(g: Gfx, text: string, regionY: number, regionH: number, scale: number, pen: number, bold = false): void {
  const tw = bcMeasure(text) * scale;
  const th = BC_FONT_H * scale;
  const x = Math.max(0, fdiv(W - tw, 2));
  const y = regionY + Math.max(0, fdiv(regionH - th, 2));
  bcDrawText(g, text, x, y, scale, pen, bold);
}

function bcFitScale(text: string, maxScale: number): number {
  if (!text) return 1;
  const base = bcMeasure(text);
  for (let s = maxScale; s > 0; s--) if (base * s <= W) return s;
  return 1;
}

/** Envelope de punch: multiplica RGB com cap 255/canal. */
function env(fNum: number, fDen: number, r: number, g: number, b: number): [number, number, number] {
  return [Math.min(255, fdiv(r * fNum, fDen)), Math.min(255, fdiv(g * fNum, fDen)), Math.min(255, fdiv(b * fNum, fDen))];
}

const scaleB = (c: number, bPct: number) => fdiv(c * bPct, 100);

function border(g: Gfx, thick: 1 | 2): void {
  for (let x = 0; x < W; x++) {
    g.pixel(x, 0);
    g.pixel(x, H - 1);
    if (thick === 2) {
      g.pixel(x, 1);
      g.pixel(x, H - 2);
    }
  }
  for (let y = 0; y < H; y++) {
    g.pixel(0, y);
    g.pixel(W - 1, y);
    if (thick === 2) {
      g.pixel(1, y);
      g.pixel(W - 2, y);
    }
  }
}

// ── camadas de fundo v3.1 (_h32 + _bg_params + _draw_bg) ──────────────

type PenFn = (r: number, g: number, b: number) => number;

/** _dim_pen(b_pct): pen factory com brilho aplicado (`//` inteiro, como no Pico). */
function dimPen(g: Gfx, bPct: number): PenFn {
  if (bPct >= 100) return (r, gg, b) => g.createPen(r, gg, b);
  return (r, gg, b) => g.createPen(fdiv(r * bPct, 100), fdiv(gg * bPct, 100), fdiv(b * bPct, 100));
}

/**
 * _h32: hash de 32 bits. No MicroPython os produtos viram inteiro grande e
 * são mascarados com & 0xFFFFFFFF — os 32 bits baixos são exatamente o que
 * Math.imul devolve (>>> 0 deixa sem sinal).
 */
export function h32(a: number): number {
  let x = Math.imul(a, 2654435761) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 2246822519) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  return x;
}

type MatrixCol = [v: number, trail: number, period: number, off: number];
type Star = [plane: number, y: number, x0: number];
type Spark = [ax: number, ay: number];
type Drop = [v: number, x0: number, off: number, ln: number, k: number];

const BG_CACHE: { matrix?: MatrixCol[]; stars?: Star[]; sparkle?: Spark[]; rain?: Drop[] } = {};

function bgMatrix(): MatrixCol[] {
  if (!BG_CACHE.matrix) {
    const c: MatrixCol[] = [];
    for (let i = 0; i < fdiv(W, 6); i++) {
      const h = h32(i * 7919 + 13);
      const trail = 4 + ((h >>> 4) % 7);
      const period = H + 12 + trail * 6;
      c.push([14 + (h & 15), trail, period, (h >>> 8) % period]);
    }
    BG_CACHE.matrix = c;
  }
  return BG_CACHE.matrix;
}
function bgStars(): Star[] {
  if (!BG_CACHE.stars) {
    const c: Star[] = [];
    for (let i = 0; i < 30; i++) {
      const h = h32(i * 104729 + 7);
      c.push([1 + (i % 3), (h >>> 6) % H, (h % 640) * 10]);
    }
    BG_CACHE.stars = c;
  }
  return BG_CACHE.stars;
}
function bgSparkle(): Spark[] {
  if (!BG_CACHE.sparkle) {
    const c: Spark[] = [];
    for (let i = 0; i < 28; i++) c.push([h32(i * 9973) % 4096, h32(i * 7741 + 5) % 4096]);
    BG_CACHE.sparkle = c;
  }
  return BG_CACHE.sparkle;
}
function bgRain(): Drop[] {
  if (!BG_CACHE.rain) {
    const c: Drop[] = [];
    for (let i = 0; i < 22; i++) {
      const h = h32(i * 6151 + 3);
      c.push([40 + (h & 31), (h >>> 5) % W, (h >>> 11) % (H + 8), 2 + ((h >>> 20) % 3), 55 + ((h >>> 22) % 45)]);
    }
    BG_CACHE.rain = c;
  }
  return BG_CACHE.rain;
}

const f32 = Math.fround;

/** _draw_bg(bg, t_ms, cp): fundo animado indexado por TEMPO. */
function drawBg(g: Gfx, bgIn: unknown, tMs: number, cp: PenFn): void {
  if (!bgIn || typeof bgIn !== "object") return;
  const bg = bgIn as Record<string, unknown>;
  const mode = bg.mode == null ? "none" : String(bg.mode);
  if (mode === "none") return;
  const dim = clampPct(num(bg.dim, 35));
  const r = num(bg.r, 0);
  const gg = num(bg.g, 255);
  const b = num(bg.b, 70);
  const spd = Math.max(10, Math.min(400, int(num(bg.speed, 100))));
  const t = fdiv(tMs * spd, 100);
  const lvl = (k: number) => {
    const f = fdiv(dim * k, 100);
    return cp(fdiv(r * f, 100), fdiv(gg * f, 100), fdiv(b * f, 100));
  };

  if (mode === "matrix") {
    // 10 colunas de 6 px; 3 primeiros do trilho são caracteres (trocam a cada 140 ms)
    const prm = bgMatrix();
    const rl = RAIN_CHARS.length;
    const headPen = cp(
      Math.min(255, fdiv((fdiv(r, 3) + 170) * dim, 100)),
      Math.min(255, fdiv((fdiv(gg, 3) + 170) * dim, 100)),
      Math.min(255, fdiv((fdiv(b, 3) + 170) * dim, 100)),
    );
    const pens: number[] = [];
    for (let q = 0; q < 8; q++) pens.push(lvl(100 - q * 12));
    const bucket = fdiv(t, 140);
    for (let i = 0; i < prm.length; i++) {
      const [v, trail, period, off] = prm[i];
      const head = pmod(fdiv(t * v, 1000) + off, period);
      for (let k = 0; k < trail; k++) {
        const cy = head - k * 6 - 6;
        if (cy < -6 || cy >= H) continue;
        g.setPen(k === 0 ? headPen : pens[Math.min(7, fdiv(k * 8, trail))]);
        if (k < 3) {
          const ch = RAIN_CHARS[pmod(i * 7 + k * 13 + (bucket + k) * 29 + Math.floor(bucket / 8), rl)];
          g.text(ch, i * 6 + 1, cy, -1, 1);
        } else {
          g.rectangle(i * 6 + 2 + (k & 1), cy + 1, 1, 4);
        }
      }
    }
  } else if (mode === "stars") {
    const pens = [1, 2, 3].map((p) => lvl(30 + p * 23));
    for (const [plane, y, x0] of bgStars()) {
      g.setPen(pens[plane - 1]);
      g.pixel(pmod(fdiv(x0 - t * plane * 2, 100), W), y);
    }
  } else if (mode === "sparkle") {
    // 28 brilhos em triângulo de 1,2 s; posição muda a cada ciclo
    const prm = bgSparkle();
    for (let i = 0; i < prm.length; i++) {
      const [ax, ay] = prm[i];
      const tt = t + i * 431;
      let k = fdiv(pmod(tt, 1200), 6);
      k = k <= 100 ? k : 200 - k;
      if (k < 8) continue;
      const cyc = fdiv(tt, 1200);
      g.setPen(lvl(k));
      g.pixel(pmod(ax + cyc * 37, W), pmod(ay + cyc * 23, H));
    }
  } else if (mode === "waves") {
    // float do MicroPython é de 32 bits: emulamos com Math.fround
    for (let y = 0; y < H; y += 2) {
      const a = f32(f32(y * f32(0.19)) + f32(f32(t) * f32(0.0024)));
      const k = int(f32(50 + f32(50 * f32(Math.sin(a)))));
      g.setPen(lvl(fdiv(k * 6, 10)));
      g.rectangle(0, y, W, 2);
    }
  } else if (mode === "rain") {
    for (const [v, x0, off, ln, k] of bgRain()) {
      const y = pmod(fdiv(t * v, 1000) + off, H + 8) - 4;
      g.setPen(lvl(k));
      for (let j = 0; j < ln; j++) g.pixel(pmod(x0 + fdiv(y + j, 8), W), y + j);
    }
  }
}

// ── digest v3.1 (set_digest_json + _draw_digest_slot + _render_digest_frame)

const DIGEST_SLOT_MS = 6000;
const DIGEST_TRANS_MS = 600;

/** _ease: ease-out cúbico em inteiros, 0..1000 → 0..1000. */
function ease(t1000: number): number {
  const inv = 1000 - Math.max(0, Math.min(1000, t1000));
  return 1000 - fdiv(inv * inv * inv, 1000000);
}

/** _txt_outline: font6 sobre "placa" preta justa (1 retângulo) quando há fundo. */
function txtOutline(g: Gfx, text: string, x: number, y: number, scale: number, pen: number, plate: number | null): void {
  if (plate !== null) {
    const w = g.measureText(text, scale);
    g.setPen(plate);
    g.rectangle(x - 2, y - 2, w + 4, 6 * scale + 3);
  }
  g.setPen(pen);
  g.text(text, x, y, -1, scale);
}

function bcOutline(g: Gfx, text: string, x: number, y: number, scale: number, pen: number, plate: number | null): void {
  if (plate !== null) {
    const w = bcMeasure(text) * scale;
    g.setPen(plate);
    g.rectangle(x - 2, y - 2, w + 4, BC_FONT_H * scale + 4);
  }
  bcDrawText(g, text, x, y, scale, pen, true);
}

/** _digest_slot_ms: int(slot.ms or cfg.slot_ms or 6000) — 0/ausente cai no próximo. */
export function digestSlotMs(cfg: DigestParams, slot: DigestSlot): number {
  const s = slot as Record<string, unknown>;
  const pick = (v: unknown) => (typeof v === "number" && v !== 0 ? v : null);
  // ≥1 só para não travar o laço do slot com cfg inválido (o Pico daria erro)
  return Math.max(1, int(pick(s.ms) ?? pick(cfg.slot_ms) ?? DIGEST_SLOT_MS));
}

/** Índice do slot corrente e a posição dentro dele (durações por slot). */
export function digestSlotAt(cfg: DigestParams, elapsed: number): { slotI: number; pos: number } {
  const slots = Array.isArray(cfg.slots) ? cfg.slots : [];
  if (!slots.length) return { slotI: 0, pos: 0 };
  const durs = slots.map((s) => digestSlotMs(cfg, s));
  const total = durs.reduce((a, d) => a + d, 0);
  let pos = pmod(Math.max(0, elapsed), total);
  let slotI = 0;
  while (pos >= durs[slotI]) {
    pos -= durs[slotI];
    slotI++;
  }
  return { slotI, pos };
}

type Rgb3 = [number, number, number];

// Ícones 6×6 do rótulo (v3.2) — espelho de _ICONS: [largura, linhas bitmask]
const ICONS: Record<string, [number, number[]]> = {
  money: [5, [0b01110, 0b10100, 0b01110, 0b00101, 0b01110, 0b00100]],
  chart: [6, [0b000001, 0b000101, 0b000101, 0b010101, 0b010101, 0b111111]],
  users: [6, [0b001100, 0b001100, 0b000000, 0b011110, 0b111111, 0b111111]],
  alert: [6, [0b001100, 0b001100, 0b001100, 0b001100, 0b000000, 0b001100]],
  clock: [5, [0b01110, 0b10101, 0b10111, 0b10001, 0b01110, 0b00000]],
  star: [5, [0b00100, 0b00100, 0b11111, 0b01110, 0b01010, 0b10001]],
  target: [5, [0b01110, 0b10001, 0b10101, 0b10001, 0b01110, 0b00000]],
  heart: [5, [0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0b00000]],
};
export const ICON_NAMES = Object.keys(ICONS);
/** Bitmap do ícone (para a UI desenhar o mesmo ícone do painel). */
export function iconBitmap(name: string): { w: number; rows: number[] } | null {
  const ic = own(ICONS, name);
  return ic ? { w: ic[0], rows: ic[1] } : null;
}

// Negrito de rótulo (v3.5, _bold_text): trechos font6 com espaçamento 2
// desenhados em x e x+1; M/W (vãos internos de 1 px que borravam) saem de
// bitmaps 7×5 na altura das maiúsculas da font6 (linhas y+1..y+5).
const BOLD_ADV = 9; // 7 px + espaçamento 2
type Span = [x: number, y: number, w: number, h: number];

/** _rect_spans: bitmap → retângulos (trechos por linha, fundidos na vertical). */
function rectSpans(rows: number[], w: number): Span[] {
  const out: Span[] = [];
  let open = new Map<string, number>();
  for (let ry = 0; ry <= rows.length; ry++) {
    const row = ry < rows.length ? rows[ry] : 0;
    const spans: [number, number][] = [];
    let rx = 0;
    while (rx < w) {
      if (row & (1 << (w - 1 - rx))) {
        const s0 = rx;
        while (rx < w && row & (1 << (w - 1 - rx))) rx++;
        spans.push([s0, rx - s0]);
      } else rx++;
    }
    const next = new Map<string, number>();
    for (const [sx, sw] of spans) {
      const key = `${sx},${sw}`;
      next.set(key, open.has(key) ? (open.get(key) as number) : ry);
      open.delete(key);
    }
    for (const [key, y0] of open) {
      const [sx, sw] = key.split(",").map(Number);
      out.push([sx, y0, sw, ry - y0]);
    }
    open = next;
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
}

const BOLD_M = rectSpans([0b1100011, 0b1110111, 0b1101011, 0b1100011, 0b1100011], 7);
const BOLD_W = rectSpans([0b1100011, 0b1100011, 0b1101011, 0b1110111, 0b1100011], 7);
const BOLD_GLYPHS: Record<string, Span[]> = { M: BOLD_M, m: BOLD_M, W: BOLD_W, w: BOLD_W };

/** Percorre `text` em trechos font6 e letras de bitmap (mesma ordem do firmware). */
function boldWalk(text: string, onRun: (run: string) => void, onGlyph: (spans: Span[]) => void): void {
  const chars = Array.from(text);
  let start = 0;
  for (let i = 0; i <= chars.length; i++) {
    const glyph = i < chars.length ? own(BOLD_GLYPHS, chars[i]) : undefined;
    if (i === chars.length || glyph) {
      if (i > start) onRun(chars.slice(start, i).join(""));
      if (glyph) onGlyph(glyph);
      start = i + 1;
    }
  }
}

/** _bold_measure: largura total de boldText (sem espaçamento final). */
export function boldMeasure(text: string): number {
  let w = 0;
  let lastRun = false;
  boldWalk(
    text,
    (run) => {
      w += font6Measure(run, 1, 2) + 2;
      lastRun = true;
    },
    () => {
      w += BOLD_ADV;
      lastRun = false;
    },
  );
  return w === 0 ? 0 : w - 2 + (lastRun ? 1 : 0);
}

/** _bold_text: desenha em negrito e devolve a largura. */
function boldText(g: Gfx, text: string, x: number, y: number, pen: number): number {
  g.setPen(pen);
  let cx = x;
  let lastRun = false;
  boldWalk(
    text,
    (run) => {
      g.text(run, cx, y, -1, 1, 2);
      g.text(run, cx + 1, y, -1, 1, 2);
      cx += g.measureText(run, 1, 2) + 2;
      lastRun = true;
    },
    (spans) => {
      for (const [gx, gy, gw, gh] of spans) g.rectangle(cx + gx, y + 1 + gy, gw, gh);
      cx += BOLD_ADV;
      lastRun = false;
    },
  );
  return cx === x ? 0 : cx - x - 2 + (lastRun ? 1 : 0);
}

function drawIcon(g: Gfx, name: string, x: number, y: number): boolean {
  const ic = own(ICONS, name);
  if (!ic) return false;
  const [w, rows] = ic;
  rows.forEach((row, ry) => {
    for (let rx = 0; rx < w; rx++) if (row & (1 << (w - 1 - rx))) g.rectangle(x + rx, y + ry, 1, 1);
  });
  return true;
}

function drawDigestSlot(
  g: Gfx,
  cfg: DigestParams,
  slotIn: DigestSlot,
  ox: number,
  cp: PenFn,
  outline: boolean,
  el: number,
  syncSec: number,
): Rgb3 {
  const slot = slotIn as Record<string, unknown>;
  const ol = outline ? cp(0, 0, 0) : null;
  const badge = num(cfg.badge, 0);
  const badgeRed = num(cfg.badge_red, 0);

  if (slot.clock) {
    const lt = gmtime(syncSec + fdiv(el, 1000));
    const subMs = el % 1000;
    const ddmm = fmt2(lt[2]) + "/" + fmt2(lt[1]);
    const hhmm = fmt2(lt[3]) + ":" + fmt2(lt[4]);
    txtOutline(g, ddmm, ox + Math.max(0, fdiv(W - plen(ddmm) * 6, 2)), 13, 1, cp(95, 90, 75), ol);
    const w = bcMeasure(hhmm) * 2;
    bcOutline(g, hhmm, ox + Math.max(0, fdiv(W - w, 2)), 25, 2, cp(235, 225, 180), ol);
    const fill = fdiv(W * (lt[5] * 1000 + subMs), 60000);
    g.setPen(cp(55, 50, 42));
    g.rectangle(ox, 46, W, 2);
    if (fill > 0) {
      g.setPen(cp(200, 190, 150));
      g.rectangle(ox, 46, Math.min(fill, W), 2);
    }
    return [200, 190, 150];
  }

  const r = num(slot.r, 0);
  const gg = num(slot.g, 255);
  const b = num(slot.b, 70);
  if (outline) {
    g.setPen(cp(0, 0, 0)); // faixa do rótulo opaca
    g.rectangle(ox, 0, W, 11);
  }
  const label = pslice(pstr(slot.label), 10);
  const icon = pstr(slot.icon);
  if (icon && own(ICONS, icon) !== undefined) {
    // ícone na cor cheia + rótulo em negrito
    g.setPen(cp(r, gg, b));
    drawIcon(g, icon, ox + 1, 2);
    if (label) boldText(g, label, ox + 9, 2, cp(fdiv(r * 3, 4), fdiv(gg * 3, 4), fdiv(b * 3, 4)));
  } else {
    g.setPen(cp(fdiv(r, 2), fdiv(gg, 2), fdiv(b, 2)));
    g.rectangle(ox + 2, 2, 4, 4);
    if (label) g.text(label, ox + 8, 2, -1, 1);
  }
  // badge de incidentes no canto superior direito, sobre placa preta (1 px);
  // slot de incidente não leva badge (ele já é o incidente)
  if (badge > 0 && !pyTruthy(slot.incident)) {
    const bs = String(badge);
    const bw = g.measureText(bs, 1);
    const bx = ox + W - 1 - bw;
    g.setPen(cp(0, 0, 0));
    g.rectangle(bx - 1, 2, bw + 2, 7);
    g.setPen(badgeRed ? cp(255, 40, 40) : cp(255, 150, 30));
    g.text(bs, bx, 2, -1, 1);
  }
  g.setPen(cp(fdiv(r, 3), fdiv(gg, 3), fdiv(b, 3)));
  g.rectangle(ox, 11, W, 1);

  const hero = pslice(pstr(slot.hero), 11);
  if (hero) {
    const hs = bcFitScale(hero, 3);
    const w = bcMeasure(hero) * hs;
    const hy = 12 + Math.max(0, fdiv(29 - BC_FONT_H * hs, 2));
    bcOutline(g, hero, ox + Math.max(0, fdiv(W - w, 2)), hy, hs, cp(r, gg, b), ol);
  }

  const context = pslice(pstr(slot.context), 10);
  if (context) {
    const pen =
      slot.cr != null
        ? cp(num(slot.cr, 0), num(slot.cg, 0), num(slot.cb, 0))
        : cp(fdiv(r * 7, 10), fdiv(gg * 7, 10), fdiv(b * 7, 10));
    txtOutline(g, context, ox + Math.max(0, fdiv(W - plen(context) * 6, 2)), 43, 1, pen, ol);
  }

  const spark = Array.isArray(slot.spark) ? (slot.spark as unknown[]).filter((v): v is number => typeof v === "number") : null;
  const bp = slot.bar_pct;
  if (spark && spark.length > 1) {
    // mini-gráfico: até 28 pontos em 56×6 px (rows 49–54), último aceso
    const vals = spark.slice(-28);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const span = hi - lo || 1;
    const step = vals.length > 1 ? fdiv(56, vals.length - 1) : 56;
    let prev: [number, number] | null = null;
    g.setPen(cp(fdiv(r, 3), fdiv(gg, 3), fdiv(b, 3)));
    for (let i = 0; i < vals.length; i++) {
      const x = ox + 4 + i * step;
      const y = 54 - int(Math.floor(((vals[i] - lo) * 5) / span));
      if (prev) g.line(prev[0], prev[1], x, y);
      prev = [x, y];
    }
    if (prev) {
      g.setPen(cp(r, gg, b));
      g.rectangle(prev[0] - 1, prev[1] - 1, 2, 2);
    }
  } else if (typeof bp === "number" && bp >= 0) {
    g.setPen(cp(25, 25, 25));
    g.rectangle(ox + 4, 50, W - 8, 5);
    const fw = fdiv((W - 8) * clampPct(bp), 100);
    if (fw > 0) {
      g.setPen(cp(fdiv(r, 2), fdiv(gg, 2), fdiv(b, 2)));
      g.rectangle(ox + 4, 50, fw, 5);
    }
  }
  return [r, gg, b];
}

function bgActive(bg: unknown): boolean {
  if (!bg || typeof bg !== "object" || Object.keys(bg).length === 0) return false;
  const m = (bg as Record<string, unknown>).mode;
  return (m == null ? "none" : String(m)) !== "none";
}

/** truthiness do Python para o `or` do cfg (dict vazio / None = falso). */
const pyTruthy = (v: unknown) =>
  !(v == null || v === false || v === 0 || v === "" || (typeof v === "object" && Object.keys(v as object).length === 0));

function renderDigest(g: Gfx, cfg: DigestParams, el: number, syncSec: number, bPct: number): void {
  const slots: DigestSlot[] = Array.isArray(cfg.slots) ? cfg.slots : [];
  if (!slots.length) return;
  const cp = dimPen(g, bPct);

  const { slotI, pos } = digestSlotAt(cfg, el);
  const n = slots.length;
  const slot = slots[slotI] as Record<string, unknown>;
  const prev = slots[pmod(slotI - 1, n)] as Record<string, unknown>;

  const trans = cfg.transition ?? "push";
  const tms = int(num(cfg.trans_ms, DIGEST_TRANS_MS));
  const inTrans = n > 1 && pos < tms && trans !== "cut" && el >= tms;
  const p = inTrans ? ease(fdiv(pos * 1000, tms)) : 1000;

  let bg: unknown = pyTruthy(slot.bg) ? slot.bg : cfg.bg;
  if (inTrans && pyTruthy(prev.bg) && p < 500) bg = prev.bg;
  const outline = ("outline" in cfg ? pyTruthy(cfg.outline) : true) && bgActive(bg);

  g.setPen(cp(0, 0, 0));
  g.clear();
  drawBg(g, bg, el, cp);

  const draw = (s: DigestSlot, ox: number, pen: PenFn) => drawDigestSlot(g, cfg, s, ox, pen, outline, el, syncSec);
  let accent: Rgb3;
  if (!inTrans) {
    accent = draw(slot, 0, cp);
  } else if (trans === "fade") {
    // mergulho no preto: só o conteúdo; o fundo segue contínuo
    if (p < 500) accent = draw(prev, 0, dimPen(g, fdiv((500 - p) * bPct, 500)));
    else accent = draw(slot, 0, dimPen(g, fdiv((p - 500) * bPct, 500)));
  } else if (trans === "wipe") {
    const edge = fdiv(W * p, 1000);
    g.setClip(edge, 0, W - edge, H);
    draw(prev, 0, cp);
    g.setClip(0, 0, edge, H);
    if (edge > 0) {
      g.setPen(cp(0, 0, 0));
      g.clear();
      drawBg(g, bg, el, cp);
      accent = draw(slot, 0, cp);
    } else {
      accent = [0, 0, 0];
    }
    g.removeClip();
    g.setPen(cp(255, 255, 255));
    if (edge > 0 && edge < W) g.rectangle(edge, 0, 1, 11);
  } else if (trans === "slide") {
    // o novo cobre o antigo (o antigo fica parado)
    const x = W - fdiv(W * p, 1000);
    g.setClip(0, 0, x, H);
    draw(prev, 0, cp);
    g.removeClip();
    if (x < W) {
      g.setClip(x, 0, W - x, H);
      g.setPen(cp(0, 0, 0));
      g.clear();
      drawBg(g, bg, el, cp);
      accent = draw(slot, x, cp);
      g.removeClip();
    } else {
      accent = [0, 0, 0];
    }
  } else {
    // push (padrão, e qualquer nome desconhecido): os dois andam juntos
    const x = W - fdiv(W * p, 1000);
    draw(prev, x - W, cp);
    accent = draw(slot, x, cp);
  }

  // rodapé rows 56-63: ticker (15 px/s) ou pontos de posição
  const ticker = pslice(pstr(cfg.ticker), 60);
  if (ticker) {
    if (outline) {
      g.setPen(cp(0, 0, 0));
      g.rectangle(0, 56, W, 8);
    }
    g.setPen(cp(70, 68, 60));
    const lw = plen(ticker) * 6;
    const x = -pmod(fdiv(el * 15, 1000), lw + W);
    g.text(ticker, W + x, 57, -1, 1);
    if (x + lw < W) g.text(ticker, W + x + lw, 57, -1, 1);
  } else if (n > 1) {
    // pontos da roda colados ao rodapé (rows 61–62, 1 px de folga da borda)
    const x0 = fdiv(W - (n * 6 - 2), 2);
    for (let i = 0; i < n; i++) {
      const dotX = x0 + i * 6;
      if (i === slotI) {
        g.setPen(cp(fdiv(accent[0], 2), fdiv(accent[1], 2), fdiv(accent[2], 2)));
        g.rectangle(dotX, 61, 4, 2);
      } else {
        g.setPen(cp(55, 53, 48));
        g.rectangle(dotX + 1, 62, 2, 1);
      }
    }
  }

  // pixel de vida (canto inferior esquerdo): 200ms/s a 1/3 do accent
  if (el % 1000 < 200) {
    g.setPen(cp(fdiv(accent[0], 3), fdiv(accent[1], 3), fdiv(accent[2], 3)));
    g.rectangle(0, 62, 2, 2);
  }
}

// ── announcement (set_announcement_json + _render_announcement_frame) ─

const HERALD_MS = 1800;
const RELEASE_MS = 1000;
const ODO_FREEZE_FLASH_MS = 180;

export function announcementTotalMs(cfg: AnnouncementParams): number {
  return HERALD_MS + num(cfg.hold_ms, 5000) + RELEASE_MS;
}

function renderAnnouncement(g: Gfx, cfg: AnnouncementParams, elapsedIn: number, bPct: number): void {
  let elapsed = elapsedIn;
  const total = announcementTotalMs(cfg);
  if (elapsed >= total) elapsed = total - 1; // fica no último frame do release

  const r = num(cfg.r, 0);
  const gg = num(cfg.g, 255);
  const b = num(cfg.b, 70);
  const strobe = cfg.strobe ?? 1;
  const hold = num(cfg.hold_ms, 5000);
  const featureEnd = HERALD_MS + hold;

  g.setPen(g.createPen(0, 0, 0));
  g.clear();
  // v3.1: camada animada opcional atrás de tudo (ex.: brilho no pagamento)
  drawBg(g, cfg.bg, elapsed, (cr, cg, cb) => g.createPen(cr, cg, cb));

  // RELEASE: conteúdo sobe 25px/s, envelope ×1.6 → ×1.0
  let rise = 0;
  let fNum = 16;
  const fDen = 10;
  if (elapsed > featureEnd) {
    const rel = elapsed - featureEnd;
    rise = fdiv(rel * 25, 1000);
    fNum = 16 - fdiv(6 * rel, RELEASE_MS);
  }

  if (elapsed < HERALD_MS) {
    // abertura especial (pagamento): saco, cifrão, moedas ou jackpot
    if (cfg.herald && drawHerald(g, pstr(cfg.herald), elapsed)) return;
    // ATO 1: HERALD — borda 2px em [0,250)∪[500,750) + glyph em zoom
    if (strobe && (elapsed < 250 || (elapsed >= 500 && elapsed < 750))) {
      const [br, bg, bb] = env(23, 10, r, gg, b);
      g.setPen(g.createPen(br, bg, bb));
      border(g, 2);
    }
    const glyph = pstr(cfg.glyph);
    if (glyph) {
      const prog = Math.min(elapsed, 600);
      let maxS = 8;
      while (maxS > 1 && bcMeasure(glyph) * maxS > W - 8) maxS--;
      const grow = 1 + fdiv((maxS - 1) * prog, 600);
      const [br, bg, bb] = env(23, 10, r, gg, b);
      g.setPen(g.createPen(br, bg, bb));
      bcDrawCentered(g, glyph, 0, H, grow, g.createPen(br, bg, bb));
    }
    return;
  }

  // ATO 2: FEATURE — glyph vira tag de canto + kicker
  const tag = pstr(cfg.tag);
  const glyph = pstr(cfg.glyph);
  const [ar, ag, ab] = env(fNum, fDen, fdiv(r, 2), fdiv(gg, 2), fdiv(b, 2));
  const accent = g.createPen(ar, ag, ab);
  let tx = 2;
  if (glyph) {
    g.setPen(accent);
    bcDrawText(g, pslice(glyph, 3), tx, 1, 1, accent);
    tx += bcMeasure(pslice(glyph, 3)) + 3;
  }
  // kicker em negrito: em font6 fina M/N pareciam minúsculas ("pAGO")
  if (tag) boldText(g, pslice(tag, 10), tx, 2, accent);
  for (let dx = 0; dx < W; dx++) g.pixel(dx, 11);

  // Hero BC bold rows 12-40 (odometer: steps com steps_ms, flash branco ao congelar)
  let hero: unknown = cfg.hero ?? "";
  const steps = Array.isArray(cfg.steps) ? cfg.steps : [];
  let heroPen: number;
  if (steps.length) {
    const sms = Array.isArray(cfg.steps_ms) ? cfg.steps_ms : [];
    let acc = HERALD_MS;
    let shownI = steps.length - 1;
    for (let i = 0; i < steps.length; i++) {
      acc += i < sms.length ? num(sms[i], 300) : 300;
      if (elapsed < acc) {
        shownI = i;
        break;
      }
    }
    let lastAcc = HERALD_MS;
    for (let i = 0; i < steps.length; i++) lastAcc += i < sms.length ? num(sms[i], 300) : 300;
    if (shownI === steps.length - 1 && elapsed > lastAcc && elapsed - lastAcc < ODO_FREEZE_FLASH_MS) {
      heroPen = g.createPen(255, 255, 255);
    } else {
      const [hr, hg, hb] = env(fNum, fDen, r, gg, b);
      heroPen = g.createPen(hr, hg, hb);
    }
    hero = steps[shownI];
  } else {
    const [hr, hg, hb] = env(fNum, fDen, r, gg, b);
    heroPen = g.createPen(hr, hg, hb);
  }
  const heroS = pslice(pstr(hero), 10);
  bcDrawCentered(g, heroS, 12 - rise, 28, bcFitScale(heroS, 3), heroPen, true);

  // Context rows 44-51 a 70% — estático ≤10, marquee >10 (20px/s após 600ms)
  const context = pslice(pstr(cfg.context), 24);
  if (context) {
    const [cr, cg, cb] = env(fNum, fDen, fdiv(r * 7, 10), fdiv(gg * 7, 10), fdiv(b * 7, 10));
    g.setPen(g.createPen(cr, cg, cb));
    const clen = plen(context);
    if (clen <= 10) {
      g.text(context, Math.max(0, fdiv(W - clen * 6, 2)), 44 - rise, -1, 1);
    } else {
      marquee(g, context, 44 - rise, elapsed - HERALD_MS);
    }
  }

  // Bar rows 56-61 sobre trilho 15%
  const bp = cfg.bar_pct ?? -1;
  if (typeof bp === "number" && bp >= 0) {
    const trail = fdiv(15 * bPct, 100);
    g.setPen(g.createPen(trail, trail, trail));
    for (let by = 56; by < 62; by++) for (let bx = 4; bx < W - 4; bx++) g.pixel(bx, by);
    const fw = fdiv((W - 8) * clampPct(bp), 100);
    if (fw > 0) {
      const [br, bg, bb] = env(fNum, fDen, r, gg, b);
      g.setPen(g.createPen(br, bg, bb));
      for (let by = 56; by < 62; by++) for (let bx = 4; bx < 4 + fw; bx++) g.pixel(bx, by);
    }
  }
}

// ── alarm (set_alarm + _render_alarm_frame) ───────────────────────────

/** _marquee: 20 px/s, começa já legível em x0; laço contínuo com cópia após `gap`. */
function marquee(g: Gfx, text: string, y: number, t: number, x0 = 2, gap = 12): void {
  const period = plen(text) * 6 + gap;
  let x = x0 - pmod(fdiv(t * 20, 1000), period);
  while (x < W) {
    g.text(text, x, y, -1, 1);
    x += period;
  }
}

/** _alarm_l2: (texto, estático?) — 'A|B' = páginas a cada 2500 ms; ≤10 estático. */
export function alarmL2(line2: string, t: number): [string, boolean] {
  if (line2.includes("|")) {
    const pages = line2
      .split("|")
      .map((p) => pyStrip(p))
      .filter(Boolean);
    if (!pages.length) return ["", true];
    return [pages[fdiv(t, 2500) % pages.length], true];
  }
  return [line2, plen(line2) <= 10];
}

/** _center_x: centra font6 (proporcional) pela largura real. */
function centerX(g: Gfx, text: string): number {
  return Math.max(0, fdiv(W - g.measureText(text, 1), 2));
}

/** _text_scale do firmware v3: s2 se o texto cabe (font6 é proporcional). */
function textScale(g: Gfx, text: string, maxW = 62): [number, number] {
  const w2 = g.measureText(text, 2);
  if (w2 <= maxW) return [2, w2];
  return [1, g.measureText(text, 1)];
}

function renderAlarm(g: Gfx, cfg: AlarmParams, elapsed: number, bPct: number): void {
  const strobeMs = Math.max(0, int(num(cfg.strobe_ms, 0)));
  const line1 = pslice(pstr(cfg.line1), 10);
  g.penPct = bPct;

  if (elapsed < strobeMs) {
    const phase = fdiv(elapsed, 250) % 2;
    if (phase === 0) {
      // (A) painel vermelho cheio + headline em PRETO (v3 corrigiu o pen que
      // ia no argumento de wordwrap e deixava o texto invisível)
      g.setPen(g.createPen(200, 0, 0));
      g.clear();
      if (line1) {
        const [scale, w] = textScale(g, line1);
        g.setPen(g.createPen(0, 0, 0));
        g.text(line1, Math.max(0, fdiv(W - w, 2)), 28, -1, scale);
      }
    } else {
      // (B) preto + headline vermelho + borda 2px vermelha
      g.setPen(g.createPen(0, 0, 0));
      g.clear();
      if (line1) {
        const [scale, w] = textScale(g, line1);
        g.setPen(g.createPen(255, 30, 30));
        g.text(line1, Math.max(0, fdiv(W - w, 2)), 28, -1, scale);
      }
      // detalhe curto (ou a página corrente) já no strobe, estático
      const [txt, isStatic] = alarmL2(pslice(pstr(cfg.line2), 48), elapsed);
      if (txt && isStatic) {
        g.setPen(g.createPen(255, 150, 30));
        g.text(txt, centerX(g, txt), 44, -1, 1);
      }
      g.setPen(g.createPen(255, 30, 30));
      border(g, 2);
    }
    g.penPct = 100;
    return;
  }

  // FASE 2: LATCH — fundo (12,0,0), headline branco, detail em marquee
  g.setPen(g.createPen(12, 0, 0));
  g.clear();
  const latchElapsed = elapsed - strobeMs;
  if (line1) {
    const [scale, w] = textScale(g, line1, 61);
    const x0 = Math.max(0, fdiv(W - w - 1, 2));
    g.setPen(g.createPen(255, 255, 255));
    g.text(line1, x0, 20, -1, scale);
    if (scale === 2) g.text(line1, x0 + 1, 20, -1, scale);
  }
  // sistema · headline · detalhe: páginas 'A|B', estático ≤10, ou letreiro
  const [txt, isStatic] = alarmL2(pslice(pstr(cfg.line2), 48), latchElapsed);
  if (txt) {
    g.setPen(g.createPen(255, 150, 30));
    if (isStatic) g.text(txt, centerX(g, txt), 44, -1, 1);
    else marquee(g, txt, 44, latchElapsed);
  }
  // Borda 1px vermelha piscando 1Hz (150ms on, envelope ×1.6·brilho)
  if (latchElapsed % 1000 < 150) {
    const [br, bg, bb] = env(fdiv(16 * Math.max(1, bPct), 100), 10, 255, 40, 40);
    g.setPen(g.createPen(br, bg, bb));
    border(g, 1);
  }
  g.penPct = 100;
}

// ── kpi_clock (set_kpi_clock + _render_kpi_clock_frame) ───────────────

function renderKpiClock(g: Gfx, p: KpiClockParams, elapsed: number, syncSec: number, bPct: number): void {
  const rgb = Array.isArray(p.rgb) && p.rgb.length >= 3 ? p.rgb : [0, 255, 70];
  const r = int(num(rgb[0], 0));
  const gg = int(num(rgb[1], 255));
  const b = int(num(rgb[2], 70));
  const barPct = p.bar_pct == null || p.bar_pct < 0 ? -1 : clampPct(p.bar_pct);

  const bg = fdiv(2 * bPct, 100);
  g.setPen(g.createPen(bg, bg, bg));
  g.clear();

  const ar = scaleB(fdiv(r, 2), bPct);
  const ag = scaleB(fdiv(gg, 2), bPct);
  const ab = scaleB(fdiv(b, 2), bPct);
  const tr = scaleB(r, bPct);
  const tg = scaleB(gg, bPct);
  const tb = scaleB(b, bPct);

  // Label row (dot + texto + separador em y=11). O Pi já corta o label em 10.
  g.setPen(g.createPen(ar, ag, ab));
  for (let dy = 2; dy < 8; dy++) for (let dx = 2; dx < 8; dx++) g.pixel(dx, dy);
  g.text(pslice(pstr(p.label), 10), 10, 2, -1, 1);
  for (let dx = 0; dx < W; dx++) g.pixel(dx, 11);

  // Valor grande (rows 12-30), scale ≤ 2
  const value = pstr(p.value);
  const vlen = plen(value);
  let vScale = vlen <= 8 ? 2 : 1;
  let textW = vlen * 6 * vScale;
  if (textW > W) {
    vScale = Math.max(1, fdiv(W, vlen * 6));
    textW = vlen * 6 * vScale;
  }
  const vx = Math.max(0, fdiv(W - textW, 2));
  const vy = 12 + Math.max(0, fdiv(18 - 8 * vScale, 2));
  g.setPen(g.createPen(tr, tg, tb));
  g.text(value, vx, vy, -1, vScale);

  const curSec = syncSec + fdiv(elapsed, 1000);
  const subMs = elapsed % 1000;
  const lt = gmtime(curSec);
  const dateStr = fmt2(lt[2]) + "/" + fmt2(lt[1]) + "/" + fmt4(lt[0]);
  const timeStr = fmt2(lt[3]) + ":" + fmt2(lt[4]) + ":" + fmt2(lt[5]);

  // Flash elegante: 180ms brilhante no início de cada segundo
  if (subMs < 180) g.setPen(g.createPen(tr, tg, tb));
  else g.setPen(g.createPen(ar, ag, ab));
  g.text(dateStr, Math.max(0, fdiv(W - dateStr.length * 6, 2)), 32, -1, 1);
  g.text(timeStr, Math.max(0, fdiv(W - timeStr.length * 6, 2)), 41, -1, 1);

  let amount = pstr(p.amount);
  if (amount) {
    const maxChars = fdiv(W, 6);
    if (plen(amount) > maxChars) amount = pslice(amount, maxChars);
    g.setPen(g.createPen(ar, ag, ab));
    g.text(amount, Math.max(0, fdiv(W - plen(amount) * 6, 2)), 50, -1, 1);
  }

  if (barPct >= 0) {
    const barBg = fdiv(15 * bPct, 100);
    g.setPen(g.createPen(barBg, barBg, barBg));
    for (let by = 57; by < 62; by++) for (let bx = 4; bx < W - 4; bx++) g.pixel(bx, by);
    const fw = fdiv((W - 8) * barPct, 100);
    if (fw > 0) {
      g.setPen(g.createPen(ar, ag, ab));
      for (let by = 57; by < 62; by++) for (let bx = 4; bx < 4 + fw; bx++) g.pixel(bx, by);
    }
  }
}

// ── text fx (run_text_fx) — indexados por FRAME do pump ───────────────

// PRNG determinístico (mulberry32) para aproximar o `random` do MicroPython.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randint = (rand: () => number, lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));

const PALETTE: [number, number, number][] = (() => {
  const pal: [number, number, number][] = [];
  for (let i = 0; i < 256; i++) {
    const h6 = (i / 256) * 6;
    let idx = int(h6);
    const f = h6 - idx;
    idx %= 6;
    let rgb: [number, number, number];
    if (idx === 0) rgb = [1, f, 0];
    else if (idx === 1) rgb = [1 - f, 1, 0];
    else if (idx === 2) rgb = [0, 1, f];
    else if (idx === 3) rgb = [0, 1 - f, 1];
    else if (idx === 4) rgb = [f, 0, 1];
    else rgb = [1, 0, 1 - f];
    pal.push([int(rgb[0] * 255), int(rgb[1] * 255), int(rgb[2] * 255)]);
  }
  return pal;
})();

type FxFn = (g: Gfx, text: string, frame: number, r: number, gg: number, b: number, bPct: number) => void;

function black(g: Gfx): void {
  g.setPen(g.createPen(0, 0, 0));
  g.clear();
}

const TEXT_FX: Record<string, FxFn> = {
  wave(g, text, frame, _r, _g, _b, bPct) {
    black(g);
    const chars = Array.from(text);
    const n = chars.length;
    const x0 = Math.max(0, fdiv(W - n * 6, 2));
    const baseY = fdiv(H - 8, 2);
    const f = frame * 0.4;
    const baseHue = int(frame * 0.05 * 256);
    for (let i = 0; i < n; i++) {
      const wave = int(Math.sin(i * 0.8 + f) * 6.0);
      const [cr, cg, cb] = PALETTE[(baseHue + int(i * 25.6)) & 0xff];
      g.setPen(g.createPen(scaleB(cr, bPct), scaleB(cg, bPct), scaleB(cb, bPct)));
      g.text(chars[i], x0 + i * 6, baseY + wave, -1, 1);
    }
  },
  bounce(g, text, frame, r, gg, b, bPct) {
    black(g);
    g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    const x0 = Math.max(0, fdiv(W - plen(text) * 6, 2));
    const bounce = int(Math.abs(Math.sin(frame * 0.3)) * 10);
    g.text(text, x0, fdiv(H - 8, 2) - bounce, -1, 1);
  },
  typewriter(g, text, frame, r, gg, b, bPct) {
    black(g);
    g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    const n = plen(text);
    const x0 = Math.max(0, fdiv(W - n * 6, 2));
    const baseY = fdiv(H - 8, 2);
    const shown = Math.min(frame, n);
    const visible = pslice(text, shown);
    if (visible) g.text(visible, x0, baseY, -1, 1);
    if (shown < n && frame % 4 < 2) {
      const cx = x0 + shown * 6;
      for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 6; dy++) g.pixel(cx + dx, baseY + 1 + dy);
    }
  },
  flash(g, text, frame, r, gg, b, bPct) {
    black(g);
    if (!(frame % 4 < 2)) return;
    g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    g.text(text, Math.max(0, fdiv(W - plen(text) * 6, 2)), fdiv(H - 8, 2), -1, 1);
  },
  scanner(g, text, frame, r, gg, b, bPct) {
    black(g);
    const chars = Array.from(text);
    const x0 = Math.max(0, fdiv(W - chars.length * 6, 2));
    const baseY = fdiv(H - 8, 2);
    const scanX = int(((frame % 24) / 24.0) * W);
    g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    for (let i = 0; i < chars.length; i++) {
      const cx = x0 + i * 6;
      if (cx <= scanX) g.text(chars[i], cx, baseY, -1, 1);
    }
    g.setPen(g.createPen(255, 0, 120));
    for (let sy = 0; sy < H; sy++) g.pixel(scanX, sy);
  },
  rain(g, text, frame, r, gg, b, bPct) {
    black(g);
    const chars = Array.from(text);
    const baseX = Math.max(0, fdiv(W - chars.length * 6, 2));
    const baseY = fdiv(H - 8, 2);
    const pr = scaleB(r, bPct);
    const pg = scaleB(gg, bPct);
    const pb = scaleB(b, bPct);
    for (let i = 0; i < chars.length; i++) {
      const cf = frame - i * 2;
      if (cf < 0) continue;
      const chX = baseX + i * 6;
      if (cf >= 3) {
        g.setPen(g.createPen(pr, pg, pb));
        g.text(chars[i], chX, baseY, -1, 1);
      } else {
        const div = 4 - cf;
        g.setPen(g.createPen(fdiv(pr, div), fdiv(pg, div), fdiv(pb, div)));
        g.text(chars[i], chX, baseY - (3 - cf) * 8, -1, 1);
      }
    }
  },
  scroll(g, text, frame, r, gg, b, bPct) {
    black(g);
    g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    const cycle = W + plen(text) * 12;
    const offset = W - pmod(frame * 2, cycle);
    g.text(text, offset, fdiv(H - 16, 2), -1, 2);
  },
  zoom(g, text, frame, r, gg, b, bPct) {
    black(g);
    g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    const n = plen(text);
    let scale = frame < 2 ? 1 : frame < 4 ? 2 : 3;
    let charH = 8 * scale;
    let textW = n * 6 * scale;
    if (textW > W) {
      scale = Math.max(1, fdiv(W, n * 6));
      charH = 8 * scale;
      textW = n * 6 * scale;
    }
    g.text(text, Math.max(0, fdiv(W - textW, 2)), Math.max(0, fdiv(H - charH, 2)), -1, scale);
  },
  word_by_word(g, text, frame, r, gg, b, bPct) {
    black(g);
    const words = text.split(/\s+/).filter(Boolean);
    if (!words.length) return;
    const word = words[fdiv(frame, 18) % words.length]; // ~0.6s/palavra a 30fps
    g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    const n = plen(word);
    let scale = 8;
    if (n * 6 * scale > W) scale = Math.max(1, fdiv(W, n * 6));
    const textW = n * 6 * scale;
    g.text(word, Math.max(0, fdiv(W - textW, 2)), Math.max(0, fdiv(H - 8 * scale, 2)), -1, scale);
  },
  glitch(g, text, frame, r, gg, b, bPct) {
    black(g);
    const pr = scaleB(r, bPct);
    const pg = scaleB(gg, bPct);
    const pb = scaleB(b, bPct);
    const baseX = Math.max(0, fdiv(W - plen(text) * 6, 2));
    const baseY = fdiv(H - 8, 2);
    g.setPen(g.createPen(pr, pg, pb));
    g.text(text, baseX, baseY, -1, 1);
    if (frame % 4 < 2) {
      const rand = rng(frame); // random.seed(frame) — sequência aproximada
      g.setPen(g.createPen(fdiv(pr, 3), fdiv(pg, 2), pb));
      for (let k = 0; k < 2; k++) {
        const shift = randint(rand, -8, 8);
        const yOff = randint(rand, -3, 3);
        g.text(text, baseX + shift, baseY + yOff, -1, 1);
      }
    }
  },
};

// ── modos (run_batch) ─────────────────────────────────────────────────

function hsv(h: number, s: number, v: number): [number, number, number] {
  if (s === 0) {
    const i = int(v * 255);
    return [i, i, i];
  }
  const h6 = pmod(h, 1.0) * 6.0;
  let i = int(h6);
  const f = h6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  i %= 6;
  const o: [number, number, number][] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]];
  const [r, g, b] = o[i];
  return [int(r * 255), int(g * 255), int(b * 255)];
}

type PxFn = (x: number, y: number, frame: number, speed: number) => [number, number, number];

const MODES: Record<string, PxFn> = {
  fire(x, y, frame) {
    let heat = Math.max(0, 1 - y / H);
    heat *= 0.7 + 0.3 * Math.sin(x * 0.3 + frame * 0.15);
    const c = (v: number) => Math.max(0, Math.min(255, v));
    return [c(int(heat * 255)), c(int(heat * 120)), c(int(heat * 20))];
  },
  solid(_x, _y, frame, speed) {
    return hsv(pmod(frame * speed * 0.5, 1.0), 0.8, 0.6);
  },
  diagonal_stripes(x, y, frame, speed) {
    const stripe = pmod(x + y + int(frame * speed * 20), 16);
    if (stripe < 8) return hsv(pmod((x + y) / (W + H) + frame * speed, 1.0), 0.8, 0.8);
    return [0, 0, 0];
  },
  heartbeat(x, y, frame) {
    let pulse = Math.abs(Math.sin(frame * 0.3));
    const beat = Math.sin(frame * 0.8);
    if (beat > 0.8) pulse = 1.0;
    else if (beat > 0.5) pulse = 0.6;
    const cx = fdiv(W, 2);
    const cy = fdiv(H, 2);
    const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
    const intensity = Math.max(0, (1 - dist / cx) * pulse);
    return [int(intensity * 255), int(intensity * 40), int(intensity * 60)];
  },
  sparkle(x, y, frame) {
    // Python faz isso em inteiro grande + & 0xFFFFFFFF; os 32 bits baixos batem.
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(frame, 83492791)) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    if ((h & 0xff) < 8) {
      const v = 120 + ((h >>> 8) & 0x7f);
      return [v, v, v];
    }
    return [0, 0, 0];
  },
};

const RAIN_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789@#$";

/**
 * Matrix rain: no firmware é estado mutável + random. Aqui reconstruímos a
 * posição de cada coluna em forma fechada (ciclos de queda com PRNG semeado
 * por coluna/ciclo) — mesmo comportamento, sequência aleatória diferente.
 */
function renderMatrix(g: Gfx, frame: number, bPct: number): void {
  g.setPen(g.createPen(0, 4, 0));
  g.clear();
  const headW = fdiv(255 * bPct, 100);
  const trailMax = fdiv(180 * bPct, 100);
  for (let i = 0; i < fdiv(W, 6); i++) {
    const x = i * 6;
    let cycle = 0;
    let rand = rng(i * 7919 + 1);
    let y = randint(rand, -H, 0);
    let speed = randint(rand, 1, 3);
    let trail = randint(rand, 4, 10);
    let remaining = frame + 1; // o firmware avança antes de desenhar
    for (;;) {
      const k = fdiv(H + 20 - y, speed) + 1; // passos até passar de H+20
      if (remaining < k) {
        y += remaining * speed;
        break;
      }
      remaining -= k;
      cycle++;
      rand = rng(i * 7919 + cycle * 104729 + 1);
      y = -10;
      speed = randint(rand, 1, 3);
      trail = randint(rand, 4, 10);
    }
    const charRand = rng((frame * 131 + i) >>> 0);
    for (let t = 0; t < trail; t++) {
      const cy = y - t * 6;
      if (cy < 0 || cy >= H) continue;
      if (t === 0) {
        g.setPen(g.createPen(fdiv(headW, 3), headW, fdiv(headW, 3)));
      } else {
        const fadeQ = Math.max(2, 10 - fdiv(t * 10, trail));
        g.setPen(g.createPen(0, fdiv(trailMax * fadeQ, 10), 0));
      }
      g.text(RAIN_CHARS[randint(charRand, 0, RAIN_CHARS.length - 1)], x, cy, -1, 1);
    }
  }
}

function renderMode(g: Gfx, mode: string, frame: number, speed: number, bPct: number): boolean {
  if (mode === "matrix") {
    renderMatrix(g, frame, bPct);
    return true;
  }
  const dim = (r: number, gg: number, b: number) => {
    if (bPct < 100) g.setPen(g.createPen(scaleB(r, bPct), scaleB(gg, bPct), scaleB(b, bPct)));
    else g.setPen(g.createPen(r, gg, b));
  };
  if (mode === "rainbow") {
    const base = int(frame * speed * 256);
    for (let y = 0; y < H; y++) {
      const yh = int((y / H) * 256);
      for (let x = 0; x < W; x++) {
        const [r, gg, b] = PALETTE[(int((x / W) * 256) + yh + base) & 0xff];
        dim(r, gg, b);
        g.pixel(x, y);
      }
    }
    return true;
  }
  const fn = own(MODES, mode);
  if (!fn) return false;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [r, gg, b] = fn(x, y, frame, speed);
      dim(r, gg, b);
      g.pixel(x, y);
    }
  }
  return true;
}

// ── API pública ───────────────────────────────────────────────────────

/** fps assumido do pump quando o efeito é indexado por frame (não há relógio). */
export const ASSUMED_PUMP_FPS = 30;

/** Brilho (b_pct) que o pump do Pi passa ao run_* deste beat. */
export function pumpBrightness(beat: NowBeat, fallback: number): number {
  if (beat.kind === "announcement") return 100; // display.start_announcement fixa 100
  const p = beat.params as { brightness?: unknown };
  return clampPct(num(p.brightness, fallback));
}

/**
 * O firmware aplica b_pct nas cores destes modos (digest/alarm desde o v3 —
 * antes ignoravam o brilho); o announcement usa 100.
 */
export function firmwareAppliesBrightness(kind: string): boolean {
  // v3: digest e alarm passaram a aplicar b_pct (_dim_pen) no firmware
  return kind === "kpi_clock" || kind === "text_fx" || kind === "mode" || kind === "digest" || kind === "alarm";
}

/** Tipos que renderFrame sabe desenhar (os outros caem no PNG do servidor). */
export function canRender(beat: NowBeat | null | undefined): boolean {
  if (!beat) return false;
  switch (beat.kind) {
    case "digest":
    case "announcement":
    case "alarm":
    case "kpi_clock":
    case "blackout":
      return true;
    case "text_fx":
      return own(TEXT_FX, pstr(beat.params.effect)) !== undefined;
    case "mode": {
      const m = pstr(beat.params.mode);
      return m === "rainbow" || m === "matrix" || own(MODES, m) !== undefined;
    }
    default:
      return false;
  }
}

/**
 * Desenha em `fb` o frame que o Pico mostra `elapsedMs` depois do setter.
 * `brightness` = b_pct passado ao run_* (use pumpBrightness para o valor real).
 * Retorna false (frame preto) para tipos sem port — o chamador faz fallback.
 */
export function renderFrame(beat: NowBeat, elapsedMs: number, brightness: number, fb: Framebuffer): boolean {
  const g = new Gfx(fb);
  g.setPen(0);
  g.clear();
  const elapsed = Math.max(0, Math.floor(elapsedMs));
  const bPct = clampPct(brightness);

  switch (beat.kind) {
    case "digest": {
      // _sync_sec = int(pi_unix_sec) do set "duro"; o relógio anda por ticks.
      const syncSec = Math.floor(beat.started_at) + tzShiftS(beat.started_at, beat.params);
      renderDigest(g, beat.params, elapsed, syncSec, bPct);
      return true;
    }
    case "announcement":
      renderAnnouncement(g, beat.params, elapsed, bPct);
      return true;
    case "alarm":
      renderAlarm(g, beat.params, elapsed, bPct);
      return true;
    case "kpi_clock": {
      const p = beat.params;
      const syncSec = typeof p.pi_unix_sec === "number" ? Math.floor(p.pi_unix_sec) : Math.floor(beat.started_at) + tzShiftS(beat.started_at, p);
      renderKpiClock(g, p, elapsed, syncSec, bPct);
      return true;
    }
    case "text_fx": {
      const p: TextFxParams = beat.params;
      const fn = own(TEXT_FX, pstr(p.effect));
      if (!fn) return false;
      const rgb = Array.isArray(p.rgb) ? p.rgb : [255, 255, 255];
      const frame = fdiv(elapsed * num(p.fps, ASSUMED_PUMP_FPS), 1000);
      fn(g, pstr(p.text), frame, num(rgb[0], 255), num(rgb[1], 255), num(rgb[2], 255), bPct);
      return true;
    }
    case "mode": {
      const p: ModeParams = beat.params;
      const frame = fdiv(elapsed * num(p.fps, ASSUMED_PUMP_FPS), 1000);
      const ok = renderMode(g, pstr(p.mode), frame, num(p.speed, 0.05), bPct);
      if (!ok) {
        g.setPen(0);
        g.clear();
      }
      return ok;
    }
    case "blackout":
      return true;
    default:
      return false;
  }
}

/** Texto curto (pt-BR) do que está no painel — para aria-label/tooltip. */
export function describeBeat(beat: NowBeat | null | undefined, elapsedMs = 0): string {
  if (!beat) return "Painel: sem informação";
  switch (beat.kind) {
    case "digest": {
      const slots = beat.params.slots ?? [];
      if (!slots.length) return "Painel: resumo";
      const s = slots[digestSlotAt(beat.params, Math.floor(elapsedMs)).slotI] as Record<string, unknown>;
      if (s.clock) return "Painel: resumo — relógio";
      return `Painel: resumo — ${pstr(s.label)} ${pstr(s.hero)}`.trim();
    }
    case "announcement":
      return `Painel: anúncio ${pstr(beat.params.tag)} ${pstr(beat.params.hero)}`.trim();
    case "alarm":
      return `Painel: alarme ${pstr(beat.params.line1)}${beat.params.line2 ? ` — ${beat.params.line2}` : ""}`;
    case "kpi_clock":
      return `Painel: ${pstr(beat.params.label)} ${pstr(beat.params.value)}`.trim();
    case "text_fx":
      return `Painel: texto “${pstr(beat.params.text)}”`;
    case "mode":
      return `Painel: animação ${pstr(beat.params.mode)}`;
    case "blackout":
      return "Painel apagado";
    case "static":
      return `Painel: imagem estática${beat.params.summary ? ` — ${beat.params.summary}` : ""}`;
    default:
      return "Painel";
  }
}

/**
 * Beat de digest com um único slot-relógio e o fundo `bg` — para miniaturas
 * de efeito no Estúdio (renderFrame/LedMirror desenham igual ao painel).
 */
export function bgPreviewBeat(bg: BG, startedAt: number = Date.now() / 1000): NowBeat {
  return {
    kind: "digest",
    started_at: startedAt,
    duration_ms: 0,
    params: { slots: [{ clock: 1 }], bg, outline: 1, brightness: 100 },
  };
}
