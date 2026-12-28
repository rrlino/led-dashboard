import { useEffect, useMemo, useRef, useState } from "react";
import { LedMirror } from "../../mirror/LedMirror";
import { useNow } from "../../mirror/useNow";
import type { NowBeat } from "../../mirror/types";
import type { DigestCfg, DigestMetric, Slide } from "../../lib/types";
import { secs } from "../../lib/format";
import { slotDwell } from "./model";
import { slideLabel } from "./RotationList";
import type { PreviewState } from "./usePreviewCfg";
import { totalOf } from "./usePreviewCfg";

export function draftBeat(cfg: DigestCfg | null, startedAt: number): NowBeat | null {
  if (!cfg) return null;
  return { kind: "digest", started_at: startedAt, duration_ms: 0, params: cfg as NowBeat["params"] } as NowBeat;
}

/** What the panel itself prints (≤10 chars) — shown only as a tooltip. */
const panelLabel = (s: Record<string, unknown>) =>
  s.clock ? "Relógio" : typeof s.label === "string" && s.label ? s.label : "—";

/** The hero: the DRAFT rendered by the mirror + roda timeline + live panel. */
export function PreviewStage({
  preview,
  slides = [],
  available = [],
}: {
  preview: PreviewState;
  /** Draft slides — maps each returned slot (by id) to its human name. */
  slides?: Slide[];
  available?: DigestMetric[];
}) {
  const beat = useMemo(() => draftBeat(preview.cfg, preview.startedAt), [preview.cfg, preview.startedAt]);
  const brightness = typeof preview.cfg?.brightness === "number" ? (preview.cfg.brightness as number) : 100;

  return (
    <div className="flex flex-col gap-4">
      <div className="relative mx-auto w-full max-w-[448px]">
        <LedMirror beat={beat} brightness={brightness} />
        <div className="t-eyebrow pointer-events-none absolute left-4 top-4 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-0.5 text-ink backdrop-blur-sm">
          <span className={`h-1.5 w-1.5 rounded-full ${preview.error ? "bg-warn" : "bg-night"}`} aria-hidden="true" />
          {preview.error ? "prévia sem servidor" : "rascunho"}
          {preview.loading && <span className="font-normal normal-case tracking-normal text-muted">· atualizando</span>}
        </div>
      </div>

      <SlotStrip preview={preview} slides={slides} available={available} />

      {preview.warnings.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg border border-warn/30 bg-warn/[0.06] px-3 py-2 text-meta text-warn" aria-label="Avisos da prévia">
          {preview.warnings.map((w, i) => (
            <li key={i}>• {w}</li>
          ))}
        </ul>
      )}

      <LiveCompare />
    </div>
  );
}

function SlotStrip({ preview, slides, available }: { preview: PreviewState; slides: Slide[]; available: DigestMetric[] }) {
  const humanName = (s: Record<string, unknown>) => {
    const sl = typeof s.id === "string" ? slides.find((x) => x.id === s.id) : undefined;
    return sl ? slideLabel(sl, available) : s.clock ? "Relógio" : panelLabel(s);
  };
  const { cfg, startedAt, scrubTo } = preview;
  const slots = cfg?.slots ?? [];
  const total = totalOf(cfg);
  const cursor = useRef<HTMLDivElement | null>(null);
  const [cur, setCur] = useState(0);

  useEffect(() => {
    if (!total) return;
    let raf = 0;
    let lastI = -1;
    const loop = () => {
      const el = ((Date.now() / 1000 - startedAt) * 1000) % total;
      let acc = 0;
      let i = 0;
      for (; i < slots.length; i++) {
        const d = slotDwell(slots[i], cfg?.slot_ms);
        if (el < acc + d) break;
        acc += d;
      }
      if (cursor.current) cursor.current.style.left = `${(el / total) * 100}%`;
      if (i !== lastI) {
        lastI = i;
        setCur(i);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cfg, startedAt, total, slots]);

  if (!slots.length) {
    return (
      <div className="flex h-12 items-center justify-center rounded-lg border border-dashed border-edge text-meta text-muted">
        Roda vazia — adicione uma tela.
      </div>
    );
  }

  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="t-field">Roda · clique numa tela para pular</span>
        <span className="t-meta">
          ciclo <span className="font-mono">{secs(total)}</span>
        </span>
      </div>
      <div className="relative flex h-11 gap-0.5 overflow-hidden rounded-lg" role="group" aria-label="Telas da roda">
        {slots.map((s, i) => {
          const d = slotDwell(s, cfg?.slot_ms);
          const rgb = s.clock ? [235, 225, 180] : [Number(s.r ?? 120), Number(s.g ?? 120), Number(s.b ?? 120)];
          const active = i === cur;
          return (
            <button
              key={i}
              type="button"
              aria-current={active ? "step" : undefined}
              onClick={() => scrubTo(typeof s.id === "string" ? s.id : i)}
              title={`${humanName(s)} · no painel: “${panelLabel(s)}” · ${secs(d)}`}
              className={`group relative flex min-w-0 flex-col justify-center overflow-hidden px-2 text-left transition-colors ${
                active ? "bg-surface2" : "bg-surface2/45 hover:bg-surface2/80"
              }`}
              style={{ flexGrow: d, flexBasis: 0 }}
            >
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-[3px]"
                style={{ background: `rgb(${rgb.join(",")})`, opacity: active ? 0.95 : 0.45 }}
              />
              <span className={`truncate text-meta font-medium ${active ? "text-ink" : "text-muted"}`}>{humanName(s)}</span>
              <span className="truncate font-mono text-meta text-muted">{secs(d)}</span>
            </button>
          );
        })}
        <div ref={cursor} aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-ink" />
      </div>
    </div>
  );
}

function LiveCompare() {
  const { now, serverOffsetS } = useNow(2_000);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-edge bg-surface2/40 p-2.5">
      <div className="w-[104px] shrink-0">
        <LedMirror beat={now?.beat ?? null} serverOffsetS={serverOffsetS} brightness={now?.brightness ?? 100} glow={false} />
      </div>
      <div className="min-w-0">
        <div className="t-field">No painel agora</div>
        <div className="mt-1 text-body text-ink">Compare com o rascunho acima.</div>
        <div className="t-meta mt-0.5">O painel só muda quando você aplica — ou salva a cena que está no ar.</div>
      </div>
    </div>
  );
}
