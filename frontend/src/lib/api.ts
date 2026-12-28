import type {
  DualStatusRequest,
  DigestBlock,
  DigestConfigRequest,
  DigestPreviewResponse,
  SceneDraft,
  ScenesResponse,
  ScheduleEntry,
  HistoryEntry,
  HistoryKind,
  IncidentSeverity,
  NowResponse,
  OpsResponse,
  Envelope,
  KpiWallRequest,
  KpiWallResponse,
  LogsResponse,
  ModeRequest,
  QueuedResponse,
  QueueRequest,
  QueueResponse,
  RenderRequest,
  StatusResponse,
  TextRequest,
  ImagesResponse,
  UploadResponse,
} from "./types";

/**
 * Typed client for the LED Dashboard v1 API.
 *
 * - Relative /api/v1/* paths → same-origin in prod, vite proxy in dev.
 * - VITE_API_BASE env override (no trailing slash) for ad-hoc point-to-Pi.
 * - Every JSON response is wrapped in {ok,data,error} (api.py:121-138).
 *   This unwraps it: returns data on success, throws ApiError on failure.
 * - Binary responses (PNG from /render, /preview) are returned as Blobs.
 * - One automatic retry on 5xx.
 */

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  status: number;
  body?: unknown;
  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/** Human text for any request failure (toasts): server message, or "sem conexão". */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return "sem conexão com o painel";
}

export class NetworkError extends Error {
  constructor(message = "Sem conexão com o servidor do painel") {
    super(message);
    this.name = "NetworkError";
  }
}

async function rawFetch(path: string, init?: RequestInit, retry = true): Promise<Response> {
  const url = `${API_BASE}${path}`;
  try {
    const resp = await fetch(url, init);
    // One retry on 5xx — Pi can briefly hiccup during a frame push.
    if (retry && resp.status >= 500) {
      return rawFetch(path, init, false);
    }
    return resp;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new NetworkError();
  }
}

async function jsonRequest<T>(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const resp = await rawFetch(path, init);

  if (resp.status === 204) return undefined as unknown as T;

  const isJson = (resp.headers.get("content-type") ?? "").includes("application/json");
  if (!isJson) {
    // v1 JSON routes always return JSON; if not, it's a transport-level problem.
    const text = await resp.text().catch(() => "");
    throw new ApiError(`Resposta inesperada do servidor (HTTP ${resp.status})`, resp.status, text);
  }

  const env = (await resp.json()) as Envelope<T>;
  if (!env.ok) {
    const base = env.error ?? `O servidor do painel respondeu com erro (HTTP ${resp.status})`;
    const field = (env as { field?: string }).field;
    const msg = field ? `${field}: ${base}` : base;
    throw new ApiError(msg, env.status ?? resp.status, env);
  }
  // `data` may be absent on 200 responses with empty bodies — normalize.
  return (env.data ?? ({} as T)) as T;
}

async function multipartRequest<T>(path: string, form: FormData): Promise<T> {
  const resp = await rawFetch(path, { method: "POST", body: form });
  const isJson = (resp.headers.get("content-type") ?? "").includes("application/json");
  if (!isJson) {
    throw new ApiError(`Resposta inesperada do servidor (HTTP ${resp.status})`, resp.status);
  }
  const env = (await resp.json()) as Envelope<T>;
  if (!env.ok) {
    throw new ApiError(env.error ?? `O servidor do painel respondeu com erro (HTTP ${resp.status})`, env.status ?? resp.status, env);
  }
  return (env.data ?? ({} as T)) as T;
}

async function blobRequest(path: string, body: unknown): Promise<Blob> {
  const resp = await rawFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    // Errors come back as envelope JSON even when the success path is binary.
    const env = await resp.json().catch(() => null);
    throw new ApiError(env?.error ?? `O servidor do painel respondeu com erro (HTTP ${resp.status})`, resp.status, env);
  }
  return resp.blob();
}

// ── Endpoints ─────────────────────────────────────────────

export type { HistoryEntry };

export const api = {
  // ── Ops (v3) ──
  ops: () => jsonRequest<OpsResponse>("GET", "/api/v1/ops"),
  now: () => jsonRequest<NowResponse>("GET", "/api/v1/now"),
  incidentAck: (ref: string) =>
    jsonRequest<{ acked: number }>("POST", "/api/v1/incidents/ack", { ref }),
  incidentResolve: (ref: string) =>
    jsonRequest<{ resolved: number }>("POST", "/api/v1/incidents/resolve", { ref }),
  /** Legacy ack — {all:true} silences every open alert at once. */
  ackAll: () => jsonRequest<{ acked: number }>("POST", "/api/v1/event/ack", { all: true }),
  /** minutes = 0 turns quiet mode off. */
  quiet: (minutes: number) =>
    jsonRequest<{ quiet_until: number | null }>("POST", "/api/v1/quiet", { minutes }),
  digestConfig: (body: DigestConfigRequest) =>
    jsonRequest<DigestBlock>("POST", "/api/v1/digest/config", body),
  /** Resolve a draft scene with live data — NOT applied. */
  digestPreview: (body: SceneDraft) =>
    jsonRequest<DigestPreviewResponse>("POST", "/api/v1/digest/preview", body),
  /** Show a scene on the panel now for N seconds, then back to the saved rotation. */
  sceneShow: (body: SceneDraft & { seconds: number }) =>
    jsonRequest<{ until: number }>("POST", "/api/v1/scene/show", body),
  // ── v3.4 scene library + schedule ──
  scenes: () => jsonRequest<ScenesResponse>("GET", "/api/v1/scenes"),
  scenesSave: (body: SceneDraft & { name: string }) =>
    jsonRequest<ScenesResponse>("POST", "/api/v1/scenes/save", body),
  scenesDelete: (name: string) => jsonRequest<ScenesResponse>("POST", "/api/v1/scenes/delete", { name }),
  schedule: (body: { entries: ScheduleEntry[]; incident_scene: string | null }) =>
    jsonRequest<ScenesResponse>("POST", "/api/v1/schedule", body),
  /** Pagamento de TESTE no painel: só tela (não soma no dia nem no histórico). */
  testPayment: (herald?: string) =>
    jsonRequest<Record<string, unknown>>("POST", "/api/v1/test/payment", herald ? { herald } : {}),
  testAlarm: (severity: Exclude<IncidentSeverity, "info"> = "critical") =>
    jsonRequest<Record<string, unknown>>("POST", "/api/v1/test/alarm", { severity }),

  history: (limit = 50, kind: HistoryKind = "events") =>
    jsonRequest<{ history: HistoryEntry[] }>(
      "GET",
      `/api/v1/history?limit=${limit}&kind=${kind}`,
    ),
  historyReplay: (id: number) =>
    jsonRequest<{ plan?: string }>("POST", `/api/v1/history/${id}/replay`),
  eventsSummary: () => jsonRequest<Record<string, unknown>>("GET", "/api/v1/events"),
  ackAlert: (ref: string) =>
    jsonRequest<{ acked: number }>("POST", "/api/v1/event/ack", { ref }),
  text: (body: TextRequest) => jsonRequest<QueuedResponse>("POST", "/api/v1/text", body),
  kpiWall: (body: KpiWallRequest) =>
    jsonRequest<KpiWallResponse>("POST", "/api/v1/kpi_wall", body),
  dualStatus: (body: DualStatusRequest) =>
    jsonRequest<QueuedResponse>("POST", "/api/v1/dual_status", body),
  mode: (body: ModeRequest) => jsonRequest<QueuedResponse>("POST", "/api/v1/mode", body),
  emoji: (body: { emoji?: string; bg_color?: [number, number, number]; brightness?: number }) =>
    jsonRequest<QueuedResponse>("POST", "/api/v1/emoji", body),
  image: (body: { file?: string; base64?: string; url?: string; brightness?: number; duration?: number }) =>
    jsonRequest<QueuedResponse>("POST", "/api/v1/image", body),
  qr: (body: { text: string; ec?: "L" | "M" | "Q" | "H"; duration?: number }) =>
    jsonRequest<QueuedResponse & { qr?: { modules: number; scale: number; quiet: number; white: number } }>(
      "POST",
      "/api/v1/qr",
      body,
    ),
  imageUpload: (form: FormData) => multipartRequest<UploadResponse>("/api/v1/image/upload", form),
  queue: (body: QueueRequest) => jsonRequest<QueueResponse>("POST", "/api/v1/queue", body),
  kpiClock: (body: {
    label?: string; value: string; amount?: string; color?: string;
    bar_pct?: number | null; brightness?: number; duration?: number;
  }) => jsonRequest<QueuedResponse>("POST", "/api/v1/kpi_clock", body),

  clear: () => jsonRequest<{ status: string }>("POST", "/api/v1/clear"),
  stop: () => jsonRequest<{ status: string }>("POST", "/api/v1/stop"),
  reset: () => jsonRequest<{ status: string }>("POST", "/api/v1/reset"),
  demo: () => jsonRequest<{ status: string }>("POST", "/api/v1/demo"),

  status: () => jsonRequest<StatusResponse>("GET", "/api/v1/status"),
  logs: (since = 0, limit = 200) =>
    jsonRequest<LogsResponse>("GET", `/api/v1/logs?since=${since}&limit=${limit}`),
  images: () => jsonRequest<ImagesResponse>("GET", "/api/v1/images"),

  /** Render a frame server-side and return PNG bytes — never pushes to panel. */
  render: (body: RenderRequest) => blobRequest("/api/v1/render", body),

  /** PNG of the last frame on the panel. Returns a same-origin URL. */
  previewUrl: () => `${API_BASE}/api/v1/preview`,
  imageUrl: (filename: string) => `${API_BASE}/images/${encodeURIComponent(filename)}`,
};
