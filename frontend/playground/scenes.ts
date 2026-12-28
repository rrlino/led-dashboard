import { Framebuffer, renderFrame } from "../src/mirror/firmware";
import type { NowBeat, Rgb } from "../src/mirror/types";

export const scenes = ["sunset", "orbit", "matrix", "clock", "fire", "rainbow"] as const;
export type Scene = (typeof scenes)[number];
export type Motion = "scroll" | "bounce" | "wave" | "zoom";
export type Content =
  | { kind: "scenes"; scene: Scene }
  | { kind: "text"; message: string; color: string; motion: Motion }
  | { kind: "draw"; pixels: string[] }
  | { kind: "photo"; photo: ImageData | null };

const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const mix = (a: Rgb, b: Rgb, p: number): Rgb => [
  a[0] + (b[0] - a[0]) * p,
  a[1] + (b[1] - a[1]) * p,
  a[2] + (b[2] - a[2]) * p,
];

function put(f: Framebuffer, x: number, y: number, col: Rgb) {
  if (x < 0 || y < 0 || x >= 64 || y >= 64) return;
  const i = (y * 64 + x) * 3;
  f.data[i] = col[0];
  f.data[i + 1] = col[1];
  f.data[i + 2] = col[2];
}

function stars(f: Framebuffer, time: number, count: number, height: number) {
  for (let i = 0; i < count; i++) {
    const x = (i * 17 + i * i * 2 + 4) % 64;
    const y = (7 * i * i + 13 * i + 3) % height;
    const l = 165 + 88 * Math.sin(time * 2 + i * 19);
    if (i % 11 === 0) {
      const c: Rgb = [l * 0.45, l * 0.43, l * 0.76];
      put(f, x - 1, y, c);
      put(f, x + 1, y, c);
      put(f, x, y - 1, c);
      put(f, x, y + 1, c);
    }
    put(f, x, y, [l, l, l + 45]);
  }
}

// Integer ridgelines and mirrored ripples, sampled directly on the 64 × 64 grid.
function sunset(f: Framebuffer, time: number) {
  const sun = 26 + Math.sin(time * 0.33) * 1.8;
  for (let y = 0; y < 64; y++) {
    const sky =
      y < 19 ? mix([21, 14, 92], [154, 39, 194], y / 19) : mix([154, 39, 194], [255, 79, 66], (y - 19) / 20);
    for (let x = 0; x < 64; x++) {
      const dx = x - 31.5,
        d = Math.hypot(dx, y - sun);
      const haze = Math.max(0, 1 - d / 28);
      let c = mix(sky, [255, 69, 82], haze * haze);
      if (d < 14.6 && !(y >= 26 && [26, 30, 33, 36, 38].includes(y))) {
        c = mix([255, 250, 110], [255, 80, 28], Math.max(0, (y - sun + 8) / 20));
      }
      const jag = Math.sin(x * 0.58) + Math.sin(x * 0.97) * 0.5;
      const ridge = 42 - Math.abs(dx) * 0.39 + 3.9 * Math.sin(x * 0.31) + jag;
      if (y >= ridge) c = y - ridge < 1.4 ? [205, 65, 176] : [91, 36, 158];
      if (y >= 44 - Math.abs(dx) * 0.48 + 3 * Math.sin(0.34 * x + 1.8) + jag) c = [46, 20, 110];
      if (y >= 40) {
        const z = y - 40;
        const shimmer = Math.sin(z * 3.52 + time * 1.9 + 0.3 * x) + Math.cos(0.87 * x - time * 1.3 + z * 0.71);
        c = mix([189, 50, 189], [28, 9, 105], z / 23);
        if (shimmer > 0.8) c = [124, 74, 246];
        if (Math.abs(dx) < (11 - z * 0.36) * (0.86 + 0.36 * shimmer) && shimmer > -0.84) {
          c = mix([255, 200, 45], [255, 49, 113], z / 22);
        }
      }
      if (y >= 43 - Math.abs(dx) * 0.21 + jag && y < 45 - Math.abs(dx) * 0.16 && Math.abs(dx) > 11)
        c = [21, 8, 65];
      if (y > 67 - Math.pow(Math.abs(dx) / 32, 2) * 19 + jag) c = [9, 5, 39];
      put(f, x, y, c);
    }
  }
  stars(f, time, 25, 13);
  for (const [x, base, h] of [
    [1, 54, 25],
    [7, 57, 19],
    [12, 60, 14],
    [16, 63, 9],
    [47, 64, 12],
    [53, 59, 21],
    [59, 55, 24],
    [63, 54, 15],
  ]) {
    for (let n = 0; n < h; n++) {
      const w = Math.floor(n * 0.26 * (0.48 + (n % 5) * 0.14));
      for (let k = -w; k <= w; k++) put(f, x + k, base - h + n, [6, 5, 30]);
    }
  }
}

function orbit(f: Framebuffer, time: number) {
  const bob = 1.6 * Math.sin(time * 0.9);
  stars(f, time, 60, 61);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const u = (x - 32) * 0.944 - (y - 32 - bob) * 0.33,
        v = (x - 32) * 0.33 + (y - 32 - bob) * 0.944;
      const r = Math.hypot(u, v),
        ring = Math.hypot(u, v * 3.4);
      if (r < 18.5) {
        const z = Math.sqrt(18.5 ** 2 - r ** 2);
        const light = Math.max(0, (0.68 * z - 0.45 * u - 0.61 * v) / 19);
        const band = Math.sin(v * 0.71 + z * 0.13 + 1.1 * Math.sin(time * 0.65 + u * 0.28));
        const c = mix([44, 26, 165], band > 0.16 ? [76, 253, 226] : [34, 158, 255], light);
        put(f, x, y, r > 17.4 ? [104, 232, 255] : c);
      }
      if (ring > 21 && ring < 32 && (r > 18.5 || v > 0) && !(ring > 27 && ring < 29)) {
        put(f, x, y, ring < 25 ? [255, 205, 106] : [255, 81, 116]);
      }
    }
}

function flame(f: Framebuffer, t: number) {
  const palette: Rgb[] = [
    [0, 0, 0],
    [82, 8, 45],
    [212, 22, 26],
    [255, 82, 9],
    [255, 196, 22],
    [255, 250, 149],
  ];
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const u = x + 4 * Math.sin(y * 0.21 + t * 3) + 2 * Math.sin(y * 0.4 + t * 6 + x * 0.2);
      const h =
        y / 64 -
        0.26 +
        0.16 * Math.sin(u * 0.4 + t) +
        0.13 * Math.sin(u * 0.18 + y * 0.05 + t * 2) +
        0.06 * Math.cos(u * 1.34 + t * 5) +
        0.065 * Math.sin(y * 0.67 + t * 11 + u * 0.51);
      const p = Math.min(4.999, Math.max(0, h * 5.7));
      put(f, x, y, mix(palette[Math.floor(p)], palette[Math.ceil(p)], p % 1));
    }
}

export function paint(f: Framebuffer, content: Content, ms: number, clockTime: number) {
  f.data.fill(0);
  const t = ms / 1000;
  if (content.kind === "draw") {
    content.pixels.forEach((color, i) => {
      if (!color) return;
      const c = rgb(color);
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) put(f, (i % 16) * 4 + x, Math.floor(i / 16) * 4 + y, c);
    });
    return;
  }
  if (content.kind === "photo") {
    const data = content.photo?.data;
    if (data)
      for (let j = 0, i = 0; i < data.length; i += 4, j += 3) {
        f.data[j] = data[i];
        f.data[j + 1] = data[i + 1];
        f.data[j + 2] = data[i + 2];
      }
    return;
  }
  const base = { started_at: clockTime / 1000, duration_ms: 0 };
  let beat: NowBeat;
  if (content.kind === "text") {
    const text = content.message || " ";
    beat = {
      ...base,
      kind: "text_fx",
      params: {
        text,
        effect: content.motion,
        rgb: rgb(content.color),
        fps: content.motion === "scroll" ? 13 : 8,
      },
    };
    if (content.motion === "zoom") ms %= 2800;
    if (content.motion === "scroll") ms += 1700;
  } else {
    const scene = content.scene;
    if (scene === "sunset") return sunset(f, t);
    if (scene === "orbit") return orbit(f, t);
    if (scene === "fire") return flame(f, t);
    if (scene === "clock") {
      beat = {
        ...base,
        kind: "digest",
        params: { slots: [{ clock: 1 }], bg: { mode: "stars", r: 110, g: 172, b: 255, dim: 78 }, trans_ms: 0 },
      };
      ms = 0;
    } else beat = { ...base, kind: "mode", params: { mode: scene, speed: 0.009, fps: 16 } };
  }
  renderFrame(beat, ms, 100, f);
}

// Clip a nearest-neighbor RGB image with one mask per display size.
export function screen(canvas: HTMLCanvasElement, size: number) {
  const ctx = canvas.getContext("2d")!;
  canvas.width = canvas.height = size;
  const small = document.createElement("canvas"),
    mask = document.createElement("canvas");
  small.width = small.height = 64;
  mask.width = mask.height = size;
  const raw = small.getContext("2d")!,
    dots = mask.getContext("2d")!;
  const image = raw.createImageData(64, 64);
  const cell = size / 64;
  dots.beginPath();
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      dots.moveTo((x + 0.94) * cell, (y + 0.5) * cell);
      dots.arc((x + 0.5) * cell, (y + 0.5) * cell, 0.44 * cell, 0, Math.PI * 2);
    }
  dots.fill();
  return {
    small,
    show(f: Framebuffer) {
      for (let i = 0, j = 0; i < f.data.length; i += 3, j += 4) {
        image.data[j] = f.data[i];
        image.data[j + 1] = f.data[i + 1];
        image.data[j + 2] = f.data[i + 2];
        image.data[j + 3] = 255;
      }
      raw.putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(small, 0, 0, size, size);
      if (size >= 320) {
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(mask, 0, 0);
      }
    },
  };
}
