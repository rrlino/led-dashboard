import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import type { DigestCfg, SceneDraft } from "../../lib/types";
import { slotDwell } from "./model";

export interface PreviewState {
  cfg: DigestCfg | null;
  warnings: string[];
  /** Local epoch (s) the preview rotation started — the mirror's timeline origin. */
  startedAt: number;
  loading: boolean;
  error: boolean;
  /** Restart the preview at a slide (id preferred: the server drops stale/empty slides). */
  scrubTo: (target: number | string) => void;
  scrubAfterRebuild: (target: number | string) => void;
}

const DEBOUNCE_MS = 250;

/**
 * Draft → POST /api/v1/digest/preview (debounced) → firmware cfg rendered by
 * the mirror. Soft edits keep the rotation where it is (like the firmware's
 * soft update); structural changes (slot count) restart it.
 */
export function usePreviewCfg(draft: SceneDraft): PreviewState {
  const [cfg, setCfg] = useState<DigestCfg | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [startedAt, setStartedAt] = useState(() => Date.now() / 1000);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const reqSeq = useRef(0);
  const cfgRef = useRef<DigestCfg | null>(null);
  const pendingScrub = useRef<number | string | null>(null);

  const key = JSON.stringify(draft);
  useEffect(() => {
    const id = window.setTimeout(async () => {
      const mine = ++reqSeq.current;
      setLoading(true);
      try {
        const res = await api.digestPreview(draft);
        if (mine !== reqSeq.current) return;
        const prev = cfgRef.current;
        cfgRef.current = res.cfg;
        setCfg(res.cfg);
        setWarnings(res.warnings ?? []);
        setError(false);
        const n = res.cfg?.slots?.length ?? 0;
        if (pendingScrub.current !== null) {
          setStartedAt(Date.now() / 1000 - offsetOf(res.cfg, pendingScrub.current) / 1000);
          pendingScrub.current = null;
        } else if (!prev || (prev.slots?.length ?? 0) !== n) {
          setStartedAt(Date.now() / 1000);
        }
      } catch {
        if (mine === reqSeq.current) setError(true);
      } finally {
        if (mine === reqSeq.current) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const scrubTo = useCallback((i: number | string) => {
    const c = cfgRef.current;
    if (!c) {
      pendingScrub.current = i;
      return;
    }
    pendingScrub.current = null;
    setStartedAt(Date.now() / 1000 - offsetOf(c, i) / 1000);
  }, []);

  /** Jump to slot i once the next rebuild lands (e.g. right after adding it). */
  const scrubAfterRebuild = useCallback((i: number | string) => {
    pendingScrub.current = i;
  }, []);

  return { cfg, warnings, startedAt, loading, error, scrubTo, scrubAfterRebuild };
}

/** ms from rotation start to the beginning of a slot — by slide id when given
 * (cards and slots differ when HOJE/stale metrics are dropped or incidents are injected). */
export function offsetOf(cfg: DigestCfg | null, target: number | string): number {
  if (!cfg) return 0;
  const slots = cfg.slots ?? [];
  let i = typeof target === "number" ? target : slots.findIndex((s) => s.id === target);
  if (i < 0) i = 0;
  let t = 0;
  for (let k = 0; k < Math.min(i, slots.length); k++) t += slotDwell(slots[k], cfg.slot_ms);
  return t;
}

export function totalOf(cfg: DigestCfg | null): number {
  if (!cfg) return 0;
  return (cfg.slots ?? []).reduce((a, s) => a + slotDwell(s, cfg.slot_ms), 0);
}
