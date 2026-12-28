import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { isSending } from "./useSend";

/**
 * Same "current units" the server-side guard sums: led/config.py
 * PANEL_CURRENT_BUDGET_UNITS = 3 * 64 * 64 * PANEL_MAX_PIXEL(120) = 1 474 560.
 */
export const CURRENT_BUDGET_UNITS = 3 * 64 * 64 * 120;

export interface PanelFrame {
  /** Object URL of the latest panel PNG (revoked and replaced each poll). */
  url: string | null;
  /** R+G+B summed over every pixel of the last frame; null if unavailable. */
  currentUnits: number | null;
}

/** Decode a PNG blob and sum R+G+B across all pixels. */
async function sumRgb(blob: Blob): Promise<number | null> {
  try {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
      return sum;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/**
 * Polls GET /api/v1/preview (PNG of the *physical* panel) every few seconds
 * and derives the estimated panel current client-side by decoding the frame
 * and summing R+G+B — mirrors the server's current guard without a new
 * endpoint. One fetch feeds both the hero image and the current estimate.
 */
export function usePanelFrame(intervalMs = 3_000): PanelFrame {
  const [state, setState] = useState<PanelFrame>({ url: null, currentUnits: null });
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function tick() {
      if (document.hidden || isSending()) return;
      try {
        const blob = await fetch(api.previewUrl(), { cache: "no-store" }).then((r) => r.blob());
        if (cancelled) return;
        const sum = await sumRgb(blob);
        if (cancelled) return;
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        const next = URL.createObjectURL(blob);
        objectUrlRef.current = next;
        setState({ url: next, currentUnits: sum });
      } catch {
        // Preview fetch failures stay silent — status telemetry shows health.
      }
    }

    tick();
    const id = window.setInterval(tick, intervalMs);
    const onVis = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, [intervalMs]);

  return state;
}
