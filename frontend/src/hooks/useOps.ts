import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorText } from "../lib/api";
import type {
  DigestConfigRequest,
  HistoryKind,
  Incident,
  OpsResponse,
  SceneDraft,
} from "../lib/types";
import { syncServerClock } from "./useTicker";

export const OPS_KEY = ["ops"] as const;
export const OPS_POLL_MS = 2_500;

/** GET /api/v1/ops — one call for the whole home; shared by header + rail. */
export function useOps() {
  return useQuery({
    queryKey: OPS_KEY,
    queryFn: async () => {
      const data = await api.ops();
      syncServerClock(data.now?.server_time);
      return data;
    },
    refetchInterval: OPS_POLL_MS,
    staleTime: 1_000,
  });
}

export function useHistory(limit: number, kind: HistoryKind = "events", pollMs = 5_000) {
  return useQuery({
    queryKey: ["history", kind, limit],
    queryFn: () => api.history(limit, kind),
    refetchInterval: pollMs,
  });
}

const errText = (e: unknown) => errorText(e);

/** Optimistically patch the cached /ops payload, with rollback on error. */
function useOpsMutation<V, R>(opts: {
  fn: (v: V) => Promise<R>;
  patch?: (ops: OpsResponse, v: V, now: number) => OpsResponse;
  success?: (v: V, r: R) => string | null;
  failure: string;
}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: opts.fn,
    onMutate: async (v: V) => {
      if (!opts.patch) return { prev: undefined };
      await qc.cancelQueries({ queryKey: OPS_KEY });
      const prev = qc.getQueryData<OpsResponse>(OPS_KEY);
      if (prev) {
        const now = prev.now?.server_time ?? Date.now() / 1000;
        qc.setQueryData<OpsResponse>(OPS_KEY, opts.patch(prev, v, now));
      }
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(OPS_KEY, ctx.prev);
      toast.error(opts.failure, { description: errText(e) });
    },
    onSuccess: (r, v) => {
      const msg = opts.success?.(v, r);
      if (msg) toast.success(msg);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: OPS_KEY });
    },
  });
}

const mapIncident = (ops: OpsResponse, ref: string, f: (i: Incident) => Incident): OpsResponse => ({
  ...ops,
  incidents: ops.incidents.map((i) => (i.ref === ref ? f(i) : i)),
});

export function useOpsActions() {
  const ack = useOpsMutation<Incident, { acked: number }>({
    fn: (i) => api.incidentAck(i.ref),
    patch: (ops, i, now) =>
      mapIncident(ops, i.ref, (x) => ({ ...x, status: "acked", acked_at: now, next_echo_at: null })),
    success: (i) => `${i.system} silenciado — ecos cancelados`,
    failure: "Não consegui silenciar",
  });

  const resolve = useOpsMutation<Incident, { resolved: number }>({
    fn: (i) => api.incidentResolve(i.ref),
    patch: (ops, i, now) =>
      mapIncident(ops, i.ref, (x) => ({ ...x, status: "resolved", resolved_at: now, next_echo_at: null })),
    success: (i) => `${i.system} resolvido — painel mostra RESOLVIDO`,
    failure: "Não consegui resolver",
  });

  const ackAll = useOpsMutation<void, { acked: number }>({
    fn: () => api.ackAll(),
    patch: (ops, _v, now) => ({
      ...ops,
      incidents: ops.incidents.map((x) =>
        x.status === "open" ? { ...x, status: "acked", acked_at: now, next_echo_at: null } : x,
      ),
    }),
    success: (_v, r) => (r?.acked ? `${r.acked} ${r.acked === 1 ? "incidente silenciado" : "incidentes silenciados"}` : "Tudo silenciado"),
    failure: "Não consegui silenciar todos",
  });

  const quiet = useOpsMutation<number, { quiet_until: number | null }>({
    fn: (minutes) => api.quiet(minutes),
    patch: (ops, minutes, now) => {
      const until = minutes > 0 ? now + minutes * 60 : null;
      return { ...ops, quiet_until: until, now: { ...ops.now, quiet_until: until } };
    },
    success: (m) =>
      m > 0
        ? `Não perturbe por ${m >= 60 ? `${m / 60} h` : `${m} min`} — críticos ainda passam`
        : "Não perturbe desligado",
    failure: "Não consegui mudar o Não perturbe",
  });

  const digest = useOpsMutation<DigestConfigRequest, unknown>({
    fn: (body) => api.digestConfig(body),
    patch: (ops, body) => ({
      ...ops,
      digest: {
        ...ops.digest,
        ...(body.metrics ? { metrics: body.metrics } : {}),
        ...(body.max_age_h ? { max_age_h: body.max_age_h } : {}),
        ...(body.slides ? { slides: body.slides } : {}),
        ...(body.style ? { style: body.style } : {}),
      },
    }),
    success: (body) => (body.slides ? "Cena Padrão aplicada" : "Tela de repouso atualizada"),
    failure: "Não consegui aplicar no painel",
  });

  const testAlarm = useOpsMutation<"critical" | "warn", unknown>({
    fn: (sev) => api.testAlarm(sev),
    success: (sev) =>
      sev === "critical" ? "Alarme de teste disparado — olhe o painel" : "Aviso de teste disparado",
    failure: "Alarme de teste falhou",
  });

  const sceneShow = useOpsMutation<SceneDraft & { seconds: number }, { until: number }>({
    fn: (body) => api.sceneShow(body),
    success: (b) => `No painel por ${b.seconds}\u202Fs — depois volta ao repouso`,
    failure: "Não consegui mostrar a cena",
  });

  return { ack, resolve, ackAll, quiet, digest, testAlarm, sceneShow };
}
