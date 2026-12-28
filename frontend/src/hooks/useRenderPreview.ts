import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { isSending } from "./useSend";
import type { RenderRequest } from "../lib/types";

/**
 * THE preview loop for server-rendered builders (blueprint: one hook, not
 * three copies). Polls POST /api/v1/render at ~8fps with an advancing
 * preview_frame so animations play; pauses while the tab is hidden; never
 * overlaps requests when the server is slow; revokes its object URLs.
 *
 * Pass `null` as the body to idle the loop (e.g. empty text input).
 * Call `reset()` to restart the animation from frame 0 (on bg/preset change).
 */
export interface RenderPreviewState {
  url: string | null;
  /** False while the document tab is hidden (loop paused). */
  active: boolean;
  reset: () => void;
}

export function useRenderPreview(
  body: Partial<RenderRequest> | null,
  opts: { fps?: number; scalePreview?: number } = {},
): RenderPreviewState {
  const { fps = 8, scalePreview = 6 } = opts;
  const bodyRef = useRef(body);
  const frameRef = useRef(0);
  const busyRef = useRef(false);
  const objectUrlRef = useRef<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [active, setActive] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden,
  );

  useEffect(() => {
    bodyRef.current = body;
  }, [body]);

  useEffect(() => {
    let disposed = false;

    async function tick() {
      // Yield to real sends: never queue a preview render in front of one.
      if (document.hidden || busyRef.current || isSending()) return;
      const current = bodyRef.current;
      if (!current || !current.type) return;
      busyRef.current = true;
      const frame = frameRef.current++;
      try {
        const blob = await api.render({
          ...current,
          preview_frame: frame,
          scale_preview: scalePreview,
        } as RenderRequest);
        if (disposed) return;
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        const next = URL.createObjectURL(blob);
        objectUrlRef.current = next;
        setUrl(next);
      } catch {
        // Swallow transient poll errors — the next tick retries. Real
        // failures surface when the user explicitly sends.
      } finally {
        busyRef.current = false;
      }
    }

    tick();
    const id = window.setInterval(tick, Math.round(1000 / fps));
    const onVis = () => {
      setActive(!document.hidden);
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      disposed = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, [fps, scalePreview]);

  return { url, active, reset: () => (frameRef.current = 0) };
}
