import { useSyncExternalStore } from "react";

/**
 * ONE shared 1 s ticker for every relative time on screen ("há 12 s",
 * countdowns). Components subscribe via useSyncExternalStore; the interval
 * only runs while someone is listening.
 *
 * Also owns the server-clock offset: the Pi's clock is the truth for
 * "aberto há…" / "próximo eco em…", so every read is Date.now() + offset.
 */

let offsetS = 0;
let nowS = Date.now() / 1000;
const listeners = new Set<() => void>();
let timer: number | null = null;

function tick() {
  nowS = Date.now() / 1000 + offsetS;
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  if (timer === null) {
    tick();
    timer = window.setInterval(tick, 1_000);
  }
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

const getSnapshot = () => nowS;

/** Feed it every server_time we see; a small jitter is ignored. */
export function syncServerClock(serverTime: number | undefined | null) {
  if (typeof serverTime !== "number" || !Number.isFinite(serverTime)) return;
  const next = serverTime - Date.now() / 1000;
  if (Math.abs(next - offsetS) > 0.75) {
    offsetS = next;
    nowS = Date.now() / 1000 + offsetS;
  }
}

/** Server-aligned "now" in epoch seconds, re-rendering once per second. */
export function useServerNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
