/**
 * Aberturas do cartão de PAGAMENTO (protótipo para aprovação, 16/10).
 * 4 estilos: "bag" (saco de dinheiro), "dollar" (cifrão gigante), "coins"
 * (chuva de moedas), "jackpot" (caça-níquel). Tudo por tempo (0..HERALD_MS),
 * só inteiros e bitmaps de texto — porta 1:1 para o animator.py.
 */
import type { Gfx } from "./firmware";

export const HERALD_STYLES = ["bag", "dollar", "coins", "jackpot"] as const;
export type HeraldStyle = (typeof HERALD_STYLES)[number];

// gerado por scratchpad/herald/sprites.py
export const SPRITES: Record<string, string[]> = {
  bag: [".....oooooooooooo.....", "......obbbbbbbbo......", ".......obbbbbbo.......", "......tobbbbbbot......", ".......tttttttt.......", "......tobbbbbbot......", "........obbbbo........", "......oobbbbbboo......", "....oobbbbbbbbbdoo....", "...ollbbbbbbbbbdddo...", "..olllbbbb$bbbbddddo..", "..olllbb$$$$$bbddddo..", ".ollllb$$b$bbbbbddddo.", ".ollllb$$b$bbbbbddddo.", ".ollllbb$$$$bbbbddddo.", ".obbbbbbbb$b$$bbddddo.", ".obbbbbbbb$b$$bbddddo.", ".obbbbb$$$$$bbbbddddo.", "..obbbbbbb$bbbbddddo..", "..obbbbbbbbbbbbddddo..", "...obbbbbbbbbbbdddo...", "....obbbbbbbbbbddo....", ".....oobbbbbbbboo.....", ".......oooooooo......."],
  coin: ["..ooo..", ".oyyyo.", "oyllyyo", "oylyyyo", "oyyyydo", ".oyydo.", "..ooo.."],
  big_dollar: ["....##....", "..######..", ".########.", "###.##..##", "###.##....", ".######...", "..#######.", "....######", "....##.###", "##..##.###", ".########.", "..######..", "....##....", "....##...."],
  seven: ["#########", "#########", "......###", ".....###.", "....###..", "...###...", "...###...", "..###....", "..###....", "..###...."],
  diamond: ["....#....", "...###...", "..#####..", ".#######.", "#########", ".#######.", "..#####..", "...###...", "....#...."]
};

type RGB = [number, number, number];
const GOLD: RGB = [255, 190, 40];
const GOLD_D: RGB = [170, 110, 20];
const GOLD_L: RGB = [255, 240, 170];
const GREEN: RGB = [0, 255, 70];
const WHITE: RGB = [255, 255, 235];
const BLUE: RGB = [60, 170, 255];
const BAG_PAL: Record<string, RGB> = {
  o: [120, 75, 25], b: [205, 145, 60], l: [245, 200, 120], d: [150, 100, 40], t: [255, 215, 90], $: GREEN,
};
const COIN_PAL: Record<string, RGB> = { o: GOLD_D, y: GOLD, l: GOLD_L, d: [200, 140, 25] };

/** Sprite em (x,y) com escala inteira; `over` troca a cor de um código (brilho). */
function sprite(g: Gfx, rows: string[], pal: Record<string, RGB>, x: number, y: number, s: number,
                over?: (code: string, px: number, py: number) => RGB | null): void {
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j];
    for (let i = 0; i < row.length; i++) {
      const code = row[i];
      const base = pal[code];
      if (!base) continue;
      const c = (over && over(code, x + i * s, y + j * s)) || base;
      g.setPen(g.createPen(c[0], c[1], c[2]));
      g.rectangle(x + i * s, y + j * s, s, s);
    }
  }
}

/** Contorno de círculo (ponto médio, inteiros) — igual em Python. */
function ring(g: Gfx, cx: number, cy: number, r: number): void {
  let x = r, y = 0, err = 1 - r;
  while (x >= y) {
    for (const [a, b] of [[x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]]) {
      g.pixel(cx + a, cy + b);
    }
    y++;
    if (err < 0) err += 2 * y + 1;
    else { x--; err += 2 * (y - x) + 1; }
  }
}

/** Brilho em cruz (estrela de 5 px) com intensidade k 0..100. */
function star(g: Gfx, x: number, y: number, k: number, c: RGB): void {
  if (k <= 0) return;
  g.setPen(g.createPen((c[0] * k) / 100 | 0, (c[1] * k) / 100 | 0, (c[2] * k) / 100 | 0));
  g.pixel(x, y); g.pixel(x - 1, y); g.pixel(x + 1, y); g.pixel(x, y - 1); g.pixel(x, y + 1);
  if (k > 60) {
    g.setPen(g.createPen(WHITE[0], WHITE[1], WHITE[2]));
    g.pixel(x, y);
  }
}

const tri = (t: number, period: number) => { // 0..100..0
  const p = ((t % period) + period) % period;
  const h = period / 2 | 0;
  return p < h ? (p * 100 / h) | 0 : ((period - p) * 100 / h) | 0;
};

// ── A · saco de dinheiro: cai, quica, brilha ─────────────────────────────
function heraldBag(g: Gfx, t: number): void {
  const rows = SPRITES.bag, s = 2;
  const w = rows[0].length * s, h = rows.length * s;      // 44 × 48
  const x = (64 - w) >> 1;
  const yEnd = 64 - h - 2;                                // 14
  let y: number;
  if (t < 420) y = -h + (((yEnd + h) * t * t) / (420 * 420) | 0);               // queda
  else if (t < 640) y = yEnd - ((10 * tri(t - 420, 440)) / 100 | 0);           // 1º quique
  else if (t < 800) y = yEnd - ((4 * tri(t - 640, 320)) / 100 | 0);            // 2º
  else y = yEnd;
  // cifrão do saco acende em branco num pulso aos 900 ms
  const flash = t >= 880 && t < 1040;
  sprite(g, rows, BAG_PAL, x, y, s, (code) => (flash && code === "$" ? WHITE : null));
  if (t >= 800) {
    const pts = [[6, 12], [57, 10], [4, 40], [59, 36], [10, 58], [54, 57]];
    pts.forEach(([px, py], i) => star(g, px, py, tri(t - 800 + i * 170, 520), GOLD_L));
  }
}

// ── B · cifrão gigante: entra com mola, anéis, faixa de brilho ───────────
function heraldDollar(g: Gfx, t: number): void {
  const rows = SPRITES.big_dollar;
  const sw = rows[0].length, sh = rows.length;
  const s = t < 160 ? 1 : t < 300 ? 2 : t < 440 ? 4 : 3;  // mola: passa do ponto e volta
  const x = (64 - sw * s) >> 1, y = (64 - sh * s) >> 1;
  // anéis saindo do centro (2, defasados)
  for (const t0 of [300, 650]) {
    if (t >= t0) {
      const r = 6 + (((t - t0) * 6) / 100 | 0);
      if (r < 46) {
        const k = 100 - (r * 2);
        g.setPen(g.createPen((GREEN[0] * k) / 100 | 0, (GREEN[1] * k) / 100 | 0, (GREEN[2] * k) / 100 | 0));
        ring(g, 32, 32, r);
      }
    }
  }
  const band = t >= 700 && t < 1350 ? -24 + (((t - 700) * 110) / 650 | 0) : -999;
  const pulse = t >= 1350 && ((t - 1350) / 150 | 0) % 2 === 0;
  sprite(g, rows, { "#": GREEN }, x, y, s, (_c, px, py) => {
    const d = px + py - band - 32;
    if (d >= 0 && d < 7) return WHITE;
    return pulse ? [140, 255, 170] : null;
  });
}

// ── C · chuva de moedas ──────────────────────────────────────────────────
// instante (ms de queda) em que cada camada pousa — inteiro puro: o
// MicroPython tem float de 32 bits e um sqrt divergiria do espelho
const LAND_DT = [0, 1, 2].map((layer) => {
  const yLand = 57 - layer * 6;
  let dt = 0;
  while (-7 + ((dt * dt * 64) / 250000 | 0) < yLand) dt++;
  return dt;
});

function heraldCoins(g: Gfx, t: number): void {
  const rows = SPRITES.coin;
  for (let layer = 0; layer < 3; layer++) {
    for (let i = 0; i < 8; i++) {
      const x = 1 + i * 8 + (layer % 2) * 3;
      const ts = layer * 330 + ((i * 137 + layer * 59) % 260);
      if (t < ts) continue;
      const dt = t - ts;
      const yLand = 57 - layer * 6;
      let y = -7 + ((dt * dt * 64) / 250000 | 0);
      if (y >= yLand) {
        const after = dt - LAND_DT[layer];
        y = after < 140 ? yLand - ((4 * tri(after, 280)) / 100 | 0) : yLand;
      }
      // moeda que já pousou gira o brilho (highlight anda) a cada 120 ms
      const spin = y === yLand && ((t / 120 | 0) + i + layer) % 4 === 0;
      sprite(g, rows, spin ? { ...COIN_PAL, l: WHITE } : COIN_PAL, x, y, 1);
    }
  }
}

// ── D · jackpot: 3 rolos travando em $ $ $, luzes na borda ───────────────
const REEL = ["big_dollar", "seven", "diamond"];
const REEL_PAL: Record<string, Record<string, RGB>> = {
  big_dollar: { "#": GREEN }, seven: { "#": GOLD }, diamond: { "#": BLUE },
};
function heraldJackpot(g: Gfx, t: number): void {
  const cell = 20, top = 20, wins = [3, 23, 43], ww = 18, wh = 22;
  const stops = [700, 1050, 1400];
  // luzes na borda: perseguição, depois piscam juntas ao travar o 3º
  const bulbs: [number, number][] = [];
  for (let x = 1; x < 63; x += 4) { bulbs.push([x, 1]); }
  for (let y = 5; y < 63; y += 4) { bulbs.push([62, y]); }
  for (let x = 61; x > 0; x -= 4) { bulbs.push([x, 62]); }
  for (let y = 58; y > 2; y -= 4) { bulbs.push([1, y]); }
  const allOn = t >= 1400 && ((t - 1400) / 100 | 0) % 2 === 0;
  bulbs.forEach(([bx, by], i) => {
    const on = t >= 1400 ? allOn : (i + (t / 70 | 0)) % 3 === 0;
    const c = on ? GOLD : [60, 40, 10] as RGB;
    g.setPen(g.createPen(c[0], c[1], c[2]));
    g.rectangle(bx, by, 2, 2);
  });
  // moldura das janelas
  wins.forEach((wx) => {
    g.setPen(g.createPen(GOLD_D[0], GOLD_D[1], GOLD_D[2]));
    g.rectangle(wx - 1, top - 1, ww + 2, 1); g.rectangle(wx - 1, top + wh, ww + 2, 1);
    g.rectangle(wx - 1, top - 1, 1, wh + 2); g.rectangle(wx + ww, top - 1, 1, wh + 2);
  });
  wins.forEach((wx, ri) => {
    const stop = stops[ri];
    let off: number;                                   // px rolados (múltiplo de cell = $ centrado)
    const landAt = cell * 3 * (6 + ri);                // dá voltas inteiras e para no $
    if (t < stop) off = (((t * (8 + ri * 2)) / 10 | 0) + ri * 23) % (cell * 3);   // cada rolo no seu ritmo
    else if (t < stop + 140) off = landAt - ((6 * tri(t - stop, 280)) / 100 | 0); // tranco
    else off = landAt;
    g.setClip(wx, top, ww, wh);
    for (let k = -1; k < 3; k++) {
      const idx = (((Math.floor(off / cell) + k) % 3) + 3) % 3;
      const name = REEL[idx];
      const rows = SPRITES[name];
      const sy = top + k * cell - (off % cell) + ((wh - rows.length) >> 1);
      const sx = wx + ((ww - rows[0].length) >> 1);
      const done = t >= stop + 140;
      const pal = done && name === "big_dollar" && allOn ? { "#": WHITE } : REEL_PAL[name];
      sprite(g, rows, pal, sx, sy, 1);
    }
    g.removeClip();
  });
  if (t >= 1400) { // "PAGO!" piscando no topo dos rolos
    g.setPen(g.createPen(allOn ? WHITE[0] : GOLD[0], allOn ? WHITE[1] : GOLD[1], allOn ? WHITE[2] : GOLD[2]));
    g.text("PAGO!", 18, 8, -1, 1);
  }
}

export function drawHerald(g: Gfx, style: string, t: number): boolean {
  switch (style) {
    case "bag": heraldBag(g, t); return true;
    case "dollar": heraldDollar(g, t); return true;
    case "coins": heraldCoins(g, t); return true;
    case "jackpot": heraldJackpot(g, t); return true;
    default: return false;
  }
}
