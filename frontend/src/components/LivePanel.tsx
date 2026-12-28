import { LedMirror } from "../mirror/LedMirror";
import { useNow } from "../mirror/useNow";
import { api } from "../lib/api";

/**
 * The live panel, wherever it appears (Ops hero, HeroDock): the LED mirror
 * re-renders what the Pico is drawing from GET /api/v1/now. Beats the mirror
 * can't port (static / legacy pushes) fall back to the last-frame PNG — the
 * cache-buster is the beat start, so it is fetched once per beat.
 */
export function LivePanel() {
  const { now, serverOffsetS } = useNow(2_000);
  const beat = now?.beat ?? null;
  const png = beat ? `${api.previewUrl()}?t=${Math.round(beat.started_at)}` : null;
  return (
    <LedMirror
      beat={beat}
      serverOffsetS={serverOffsetS}
      brightness={now?.brightness ?? 100}
      fallbackPngUrl={png}
    />
  );
}
