import { useHistory, useOps, useOpsActions } from "../hooks/useOps";
import { useServerNow } from "../hooks/useTicker";
import { ago, clock } from "../lib/format";
import { IconBellOff } from "../components/icons";
import { HeroStrip } from "./ops/HeroStrip";
import { Incidents } from "./ops/Incidents";
import { Pipeline } from "./ops/Pipeline";
import { Today } from "./ops/Today";
import { Feed } from "./ops/Feed";
import { DigestSummary } from "./ops/DigestSummary";
import { QuietMenu } from "./ops/QuietMenu";
import { PageHeader, btn } from "./ops/ui";

/**
 * "Agora" — the mission-control home. One poll of /api/v1/ops (2.5 s) feeds
 * everything except the event list (/history, 5 s).
 */
export function Ops() {
  const ops = useOps();
  const history = useHistory(200, "events");
  const { ackAll } = useOpsActions();
  const now = useServerNow();
  const data = ops.data;
  const events = history.data?.history ?? [];
  const openCount = data?.incidents.filter((i) => i.status === "open").length ?? 0;
  const stale = ops.isError || (ops.dataUpdatedAt > 0 && Date.now() - ops.dataUpdatedAt > 10_000);

  return (
    <div className="flex flex-col gap-4 [&>div:first-child]:mb-0">
      <PageHeader
        title={
          <span className="flex items-baseline gap-3">
            Agora <span className="font-mono text-body font-normal text-muted">{clock(now, true)}</span>
          </span>
        }
        subtitle="O que o painel está fazendo — e o que precisa de você."
        actions={
          <>
            {openCount > 0 && (
              <button
                type="button"
                onClick={() => ackAll.mutate()}
                disabled={ackAll.isPending}
                className={`${btn} border-warn/40 bg-warn/10 text-warn hover:bg-warn/20`}
              >
                <IconBellOff className="h-3.5 w-3.5" /> Silenciar todos ({openCount})
              </button>
            )}
            <QuietMenu quietUntil={data?.quiet_until ?? data?.now?.quiet_until ?? null} />
          </>
        }
      />

      {stale && (
        <div role="alert" className="rounded-lg border border-warn/40 bg-warn/10 px-4 py-2.5 text-body text-warn">
          Sem resposta do servidor do painel
          {ops.dataUpdatedAt ? ` — última resposta ${ago(ops.dataUpdatedAt / 1000, Date.now() / 1000)}` : ""}. Tentando de novo…
        </div>
      )}

      {!data ? (
        <OpsSkeleton error={ops.isError} />
      ) : (
        <>
          <HeroStrip ops={data} />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-4">
              <Incidents incidents={data.incidents ?? []} />
              {(data.day.payments > 0 || data.day.customers > 0 || data.day.refunded_minor > 0 || data.day.goal_minor) ?
                <Today day={data.day} events={events} /> : null}
              <Feed events={events} loading={history.isLoading} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <Pipeline sources={data.sources} latency={data.latency} rejected={data.rejected} />
              <DigestSummary digest={data.digest} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function OpsSkeleton({ error }: { error: boolean }) {
  return (
    <div className="grid gap-4" aria-busy={!error}>
      <div className="h-[380px] rounded-xl border border-edge bg-surface motion-safe:animate-pulse" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="h-64 rounded-xl border border-edge bg-surface motion-safe:animate-pulse" />
        <div className="h-64 rounded-xl border border-edge bg-surface motion-safe:animate-pulse" />
      </div>
      <span className="sr-only">{error ? "Sem conexão com o painel" : "Carregando"}</span>
    </div>
  );
}
