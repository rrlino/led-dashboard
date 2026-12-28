import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorText } from "../lib/api";

/**
 * Snappy "send to panel" for the content tabs.
 *
 * - Feedback is immediate (optimistic toast + "✓ Enviado" on the button);
 *   if the request fails, the toast turns into the error.
 * - The button is never locked while a send is in flight — re-sending is
 *   allowed (the transport now answers in ~50 ms).
 * - While a send is in flight, the server-side preview loop (POST /render)
 *   holds its next tick so the send doesn't queue behind preview renders on
 *   the Pi.
 */

let inflight = 0;
export const isSending = () => inflight > 0;

const FLASH_MS = 1200;

export function useSend<V = void>(
  fn: (v: V) => Promise<unknown>,
  opts: { ok: string | ((v: V) => string); fail?: string } = { ok: "Enviado ao painel" },
) {
  const [flashing, setFlashing] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  const m = useMutation({
    mutationFn: async (v: V) => {
      inflight++;
      try {
        return await fn(v);
      } finally {
        inflight--;
      }
    },
    onMutate: (v) => {
      const label = typeof opts.ok === "function" ? opts.ok(v) : opts.ok;
      const id = toast.success(label, { duration: 1600 });
      setFlashing(true);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setFlashing(false), FLASH_MS);
      return { id };
    },
    onError: (e, _v, ctx) => {
      setFlashing(false);
      toast.error(opts.fail ?? "Não chegou ao painel", {
        id: ctx?.id,
        description: errorText(e),
        duration: 5000,
      });
    },
  });

  return { send: m.mutate, sendAsync: m.mutateAsync, flashing, pending: m.isPending, raw: m };
}
