import { useQuery } from "@tanstack/react-query";
import type { NowResponse } from "./types";

const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? "").replace(/\/$/, "");

interface NowSample {
  now: NowResponse;
  /** server_time − relógio local (s), medido no meio do request. */
  serverOffsetS: number;
}

async function fetchNow(signal?: AbortSignal): Promise<NowSample> {
  const t0 = Date.now() / 1000;
  const resp = await fetch(`${API_BASE}/api/v1/now`, { signal, headers: { Accept: "application/json" } });
  const t1 = Date.now() / 1000;
  const body = (await resp.json().catch(() => null)) as
    | { ok?: boolean; data?: NowResponse; error?: unknown }
    | null;
  if (!resp.ok || !body || body.ok === false || !body.data) {
    const msg = body && typeof body.error === "string" ? body.error : `HTTP ${resp.status}`;
    throw new Error(`/api/v1/now: ${msg}`);
  }
  // Ponto médio do round-trip: o server_time foi carimbado em algum lugar
  // entre t0 e t1 — o meio minimiza o erro do offset (±RTT/2).
  return { now: body.data, serverOffsetS: body.data.server_time - (t0 + t1) / 2 };
}

/**
 * O que o painel físico está mostrando agora (GET /api/v1/now) + offset de
 * relógio servidor↔navegador, para o espelho calcular elapsed_ms do beat.
 */
export function useNow(pollMs = 2000) {
  const q = useQuery({
    queryKey: ["mirror", "now"],
    queryFn: ({ signal }) => fetchNow(signal),
    refetchInterval: pollMs,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
  return {
    now: q.data?.now ?? null,
    serverOffsetS: q.data?.serverOffsetS ?? 0,
    isLoading: q.isLoading,
    error: q.error,
  };
}
