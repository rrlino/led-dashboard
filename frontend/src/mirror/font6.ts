// Port of Pimoroni bitmap_fonts.cpp (character / text / measure_text) for font6,
// the font every `_g.text(...)` call in led/animator.py ends up using.
//
// The C++ walks the *UTF-8 bytes* of the MicroPython string (std::string_view),
// so we do the same: accents come from the 0xC3 page, a few symbols from 0xC2
// (e.g. "·" U+00B7 maps to a blank space glyph), and any other multi-byte char
// produces the same odd bytes the panel shows.
import {
  ACCENT_NONE,
  CHAR_ACCENT_195,
  CHAR_BASE_194,
  CHAR_BASE_195,
  FONT6_BASE_CHARS,
  FONT6_DATA,
  FONT6_EXTRA_CHARS,
  FONT6_HEIGHT,
  FONT6_MAX_WIDTH,
  FONT6_WIDTHS,
} from "./font6Data";

export type RectFn = (x: number, y: number, w: number, h: number) => void;

const PAGE_194_START = 194;
const PAGE_195_START = 195;
const PAGE_194 = 0;
const PAGE_195 = 1;
type Codepage = typeof PAGE_194 | typeof PAGE_195;

const utf8 = new TextEncoder();

/** (char_index - 32, accent) after the unicode_sorta remap, or null if not drawable. */
function resolve(c: number, codepage: Codepage): [number, number] | null {
  // RP2040 (ARM) `char` is unsigned: 32..191 are the only drawable bytes.
  if (c < 32 || c > 127 + 64) return null;
  let idx = c;
  let accent = ACCENT_NONE;
  if (idx > 127) {
    if (codepage === PAGE_195) {
      idx = CHAR_BASE_195[c - 128];
      accent = CHAR_ACCENT_195[c - 128];
    } else {
      const k = c - 128 - 32;
      if (k < 0) return null; // C++ would read before the table (UB); treat as nothing
      idx = CHAR_BASE_194[k];
    }
  }
  return [idx - 32, accent];
}

function measureCharacter(c: number, scale: number, codepage: Codepage, fixedWidth: boolean): number {
  const r = resolve(c, codepage);
  if (!r) return 0;
  if (fixedWidth) return FONT6_MAX_WIDTH * scale;
  return (FONT6_WIDTHS[r[0]] ?? 0) * scale;
}

function character(rect: RectFn, c: number, x: number, y: number, scale: number, codepage: Codepage): void {
  const r = resolve(c, codepage);
  if (!r) return;
  const [ci, accent] = r;
  const w = FONT6_WIDTHS[ci] ?? 0;
  const d = ci * FONT6_MAX_WIDTH; // height 6 ≤ 8 → one byte per column
  const a0 = (FONT6_BASE_CHARS + FONT6_EXTRA_CHARS) * FONT6_MAX_WIDTH + accent * (FONT6_MAX_WIDTH + 2);
  const hasAccent = accent !== ACCENT_NONE;
  const offLower = hasAccent ? FONT6_DATA[a0] : 0;
  const offUpper = hasAccent ? FONT6_DATA[a0 + 1] : 0;
  const accentOffset = ci < 65 ? offUpper : offLower;
  // 32px column canvas with the glyph shifted 8px down (headroom for accents).
  const fontOffset = 8 * scale;
  for (let cx = 0; cx < w; cx++) {
    let data = FONT6_DATA[d + cx] << 8;
    if (hasAccent) data |= FONT6_DATA[a0 + 2 + cx] << accentOffset;
    const ox = cx * scale;
    for (let cy = 0; cy < 32; cy++) {
      if ((data >>> cy) & 1) rect(x + ox, y - fontOffset + cy * scale, scale, scale);
    }
  }
}

/**
 * bitmap::text with rotation 0. `wrap` follows the C++ uint32 compare, so the
 * firmware's wrap=-1 never wraps and wrap=0 breaks after every word.
 */
export function font6Text(
  rect: RectFn,
  text: string,
  x: number,
  y: number,
  wrap: number,
  scale: number,
  letterSpacing = 1,
  fixedWidth = false,
): void {
  const t = utf8.encode(text);
  const n = t.length;
  const wrapU = wrap >>> 0;
  let charOffset = 0;
  let lineOffset = 0;
  let codepage: Codepage = PAGE_195;
  const spaceWidth = measureCharacter(32, scale, codepage, fixedWidth) + letterSpacing * scale;

  const find = (ch: number, from: number) => {
    for (let k = from; k < n; k++) if (t[k] === ch) return k;
    return n;
  };

  let i = 0;
  while (i < n) {
    const nextBreak = Math.min(find(32, i + 1), find(10, i + 1));
    let wordWidth = 0;
    for (let j = i; j < nextBreak; j++) {
      if (t[j] === PAGE_194_START) { codepage = PAGE_194; continue; }
      if (t[j] === PAGE_195_START) continue;
      wordWidth += measureCharacter(t[j], scale, codepage, fixedWidth) + letterSpacing * scale;
      codepage = PAGE_195;
    }
    if (charOffset !== 0 && charOffset + (wordWidth & 0xffff) > wrapU) {
      charOffset = 0;
      lineOffset += (FONT6_HEIGHT + 1) * scale;
    }
    for (let j = i; j < Math.min(nextBreak + 1, n); j++) {
      if (t[j] === PAGE_194_START) { codepage = PAGE_194; continue; }
      if (t[j] === PAGE_195_START) continue;
      if (t[j] === 10) {
        lineOffset += (FONT6_HEIGHT + 1) * scale;
        charOffset = 0;
      } else if (t[j] === 32) {
        charOffset += spaceWidth;
      } else {
        character(rect, t[j], x + charOffset, y + lineOffset, scale, codepage);
        charOffset += measureCharacter(t[j], scale, codepage, fixedWidth) + letterSpacing * scale;
      }
      codepage = PAGE_195;
    }
    i = nextBreak + 1;
  }
}

/** bitmap::measure_text — width in px, without the trailing letter spacing. */
export function font6Measure(text: string, scale = 2, letterSpacing = 1, fixedWidth = false): number {
  const t = utf8.encode(text);
  let w = 0;
  let codepage: Codepage = PAGE_195;
  for (const c of t) {
    if (c === PAGE_194_START) { codepage = PAGE_194; continue; }
    if (c === PAGE_195_START) continue;
    w += measureCharacter(c, scale, codepage, fixedWidth) + letterSpacing * scale;
    codepage = PAGE_195;
  }
  if (w > 0) w -= letterSpacing * scale;
  return w;
}
