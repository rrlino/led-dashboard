/**
 * Espelho ao vivo do painel 64×64: roda o port do firmware (firmware.ts) no
 * navegador a 30 fps, com o mesmo elapsed_ms que o Pico usa, e desenha cada
 * pixel como um LED redondo com leve bloom. Beats sem port (static/legado)
 * mostram o PNG do servidor dentro da mesma moldura, amostrado em 64×64.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Framebuffer,
  H,
  W,
  canRender,
  describeBeat,
  firmwareAppliesBrightness,
  pumpBrightness,
  renderFrame,
} from "./firmware";
import type { NowBeat } from "./types";

export interface LedMirrorProps {
  beat: NowBeat | null | undefined;
  /** server_time − relógio local (s), de useNow(). */
  serverOffsetS?: number;
  /** Brilho do painel 0–100 (now.brightness) — fallback quando o beat não traz. */
  brightness?: number;
  /** Lado em px CSS. Omitido = ocupa a largura do container (quadrado). */
  size?: number;
  /** Bloom dos LEDs acesos (default true). */
  glow?: boolean;
  /** PNG do último frame estático (GET /api/v1/preview) para kind static/desconhecido. */
  fallbackPngUrl?: string | null;
  className?: string;
}

const FPS = 30;
const BG = "#050607";
const UNLIT = "#15171a";

/**
 * Brilho perceptual: 35–100 % do painel → 0,75–1,0 na tela. LED real a 35 %
 * ainda é bem legível na sala; na tela, escurecer linearmente apagaria o texto.
 */
export function visualIntensity(pct: number): number {
  const p = Math.max(35, Math.min(100, pct));
  return 0.75 + (0.25 * (p - 35)) / 65;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/** Máscara com um disco por LED (gap ~16 % da célula). */
function makeDotMask(px: number, color: string): HTMLCanvasElement {
  const c = makeCanvas(px, px);
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const cell = px / W;
  const r = cell * 0.42;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const cx = (x + 0.5) * cell;
      const cy = (y + 0.5) * cell;
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
  }
  ctx.fill();
  return c;
}

type Source = "firmware" | "png" | "off";

function sourceFor(beat: NowBeat | null | undefined, hasPng: boolean): Source {
  if (beat && beat.kind === "blackout") return "off";
  if (beat && canRender(beat)) return "firmware";
  return hasPng ? "png" : "off";
}

export function LedMirror({
  beat,
  serverOffsetS = 0,
  brightness = 100,
  size,
  glow = true,
  fallbackPngUrl,
  className,
}: LedMirrorProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [measured, setMeasured] = useState(size ?? 0);
  const side = size ?? measured;

  // Props mais recentes num ref: o loop de rAF não reinicia a cada poll.
  const live = useRef({ beat, serverOffsetS, brightness, glow });
  live.current = { beat, serverOffsetS, brightness, glow };

  // PNG de fallback carregado fora do loop.
  const pngRef = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    pngRef.current = null;
    if (!fallbackPngUrl) return;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      pngRef.current = img;
    };
    img.src = fallbackPngUrl;
    return () => {
      img.onload = null;
    };
  }, [fallbackPngUrl]);

  // Sem `size`: acompanha a largura do container.
  useEffect(() => {
    if (size != null) return;
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (w > 0) setMeasured(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || side <= 0) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const px = Math.max(W, Math.round(side * dpr));
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const fb = new Framebuffer();
    const small = makeCanvas(W, H);
    const sctx = small.getContext("2d");
    const layer = makeCanvas(px, px);
    const lctx = layer.getContext("2d");
    if (!sctx || !lctx) return;
    const img = sctx.createImageData(W, H);
    const litMask = makeDotMask(px, "#fff");
    const unlit = makeDotMask(px, UNLIT);
    const cell = px / W;
    const hasFilter = "filter" in ctx;

    let raf = 0;
    let last = 0;

    const draw = () => {
      const { beat: b, serverOffsetS: off, brightness: bright, glow: wantGlow } = live.current;
      const src = sourceFor(b, pngRef.current != null);
      let intensity = 1;

      sctx.imageSmoothingEnabled = false;
      sctx.fillStyle = "#000";
      sctx.fillRect(0, 0, W, H);
      if (src === "firmware" && b) {
        const elapsedMs = (Date.now() / 1000 + off - b.started_at) * 1000;
        // Desenha a 100 % e aplica o brilho como intensidade perceptual — só
        // nos modos em que o firmware realmente escurece as cores.
        renderFrame(b, elapsedMs, 100, fb);
        if (firmwareAppliesBrightness(b.kind)) intensity = visualIntensity(pumpBrightness(b, bright));
        const d = fb.data;
        const o = img.data;
        for (let i = 0, j = 0; i < d.length; i += 3, j += 4) {
          o[j] = d[i];
          o[j + 1] = d[i + 1];
          o[j + 2] = d[i + 2];
          o[j + 3] = 255;
        }
        sctx.putImageData(img, 0, 0);
      } else if (src === "png" && pngRef.current) {
        sctx.drawImage(pngRef.current, 0, 0, W, H);
      }

      // 1) fundo + LEDs apagados
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = BG;
      ctx.fillRect(0, 0, px, px);
      ctx.drawImage(unlit, 0, 0);
      if (src === "off") return;

      // 2) LEDs acesos = frame ampliado (nearest) recortado pelos discos
      lctx.globalCompositeOperation = "source-over";
      lctx.clearRect(0, 0, px, px);
      lctx.imageSmoothingEnabled = false;
      lctx.drawImage(small, 0, 0, px, px);
      lctx.globalCompositeOperation = "destination-in";
      lctx.drawImage(litMask, 0, 0);

      // 3) bloom: frame borrado somado por cima (barato: 1 drawImage)
      ctx.globalCompositeOperation = "lighter";
      if (wantGlow) {
        ctx.save();
        ctx.globalAlpha = 0.5 * intensity;
        ctx.imageSmoothingEnabled = true;
        if (hasFilter) ctx.filter = `blur(${(cell * 0.9).toFixed(1)}px)`;
        ctx.drawImage(small, 0, 0, px, px);
        ctx.restore();
        ctx.globalCompositeOperation = "lighter";
      }
      ctx.globalAlpha = intensity;
      ctx.drawImage(layer, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };

    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 1000 / FPS - 2) return;
      last = t;
      draw();
    };
    const start = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(tick);
    };
    const onVis = () => (document.hidden ? cancelAnimationFrame(raf) : start());

    draw(); // primeiro frame já, sem esperar o rAF
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [side]);

  // aria-label acompanha o poll (o slot do digest troca a cada 6 s).
  const label = useMemo(() => {
    if (!beat) return "Painel: sem informação";
    const elapsedMs = (Date.now() / 1000 + serverOffsetS - beat.started_at) * 1000;
    return describeBeat(beat, elapsedMs);
  }, [beat, serverOffsetS]);

  return (
    <div className={`panel-bezel select-none ${size == null ? "w-full" : "inline-block"} ${className ?? ""}`}>
      <div
        ref={wrapRef}
        className="relative aspect-square w-full overflow-hidden rounded-[10px] bg-black"
        style={size != null ? { width: size, height: size } : undefined}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={label}
          title={label}
          className="absolute inset-0 block h-full w-full"
        />
      </div>
    </div>
  );
}
