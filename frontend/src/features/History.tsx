import { useState } from "react";
import { useHistory } from "../hooks/useOps";
import { clock, dayLabel, sameDay } from "../lib/format";
import type { HistoryEntry, HistoryKind } from "../lib/types";
import { IconReplay } from "../components/icons";
import { LatencyBadge } from "./ops/LatencyBadge";
import { useReplay } from "./ops/Feed";
import { planLabel, typeMeta } from "./ops/meta";
import { PageHeader, seg } from "./ops/ui";
import { sourceName } from "./ops/Pipeline";

const KINDS: { k: HistoryKind; label: string }[] = [
  { k: "events", label: "Eventos" },
  { k: "kpi", label: "KPIs" },
];

/** Time-of-fact cell: shows the day too when it differs from the row's day. */
function FactCell({ e }: { e: HistoryEntry }) {
  if (!e.occurred_at) return <span className="text-muted">—</span>;
  const other = !sameDay(e.occurred_at, e.ts);
  return (
    <span className={other ? "text-warn" : undefined} title={other ? dayLabel(e.occurred_at) : undefined}>
      {other ? `${dayLabel(e.occurred_at)} ` : ""}
      {clock(e.occurred_at, true)}
    </span>
  );
}

export function History() {
  const [kind, setKind] = useState<HistoryKind>("events");
  const q = useHistory(100, kind, 15_000);
  const replay = useReplay();
  const items: HistoryEntry[] = q.data?.history ?? [];

  const groups: { day: string; items: HistoryEntry[] }[] = [];
  for (const e of items) {
    const day = new Date(e.ts * 1000).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(e);
    else groups.push({ day, items: [e] });
  }

  return (
    <div>
      <PageHeader
        title="Histórico"
        subtitle={
          kind === "events"
            ? "Ocorreu = hora do fato na origem · Exibido = quando o painel mostrou · Latência = a diferença."
            : "Mudanças de valor dos KPIs. KPI não é anunciado — entra no repouso."
        }
        actions={
          <div role="group" aria-label="Tipo" className="flex gap-1">
            {KINDS.map((k) => (
              <button key={k.k} type="button" aria-pressed={kind === k.k} onClick={() => setKind(k.k)} className={seg(kind === k.k)}>
                {k.label}
              </button>
            ))}
          </div>
        }
      />
    <div className="flex flex-col gap-4 rounded-xl border border-edge bg-surface p-4 sm:p-5">
      <div className="t-meta">
        {q.isLoading ? "carregando…" : `${items.length} registros · atualiza a cada 15 s`}
      </div>

      {!q.isLoading && items.length === 0 && (
        <div className="py-8 text-center text-body text-muted">
          Nada ainda — dispare um evento (<span className="t-code">led-notify payment 3900 "Cliente"</span>) e ele aparece aqui.
        </div>
      )}

      {items.length > 0 && (
        <div className="-mx-1 overflow-x-hidden">
          <div className="hidden grid-cols-[72px_88px_88px_64px_minmax(0,1fr)_auto_36px] gap-x-3 px-2 pb-1 t-eyebrow text-muted md:grid">
            <span>recebido</span>
            <span>ocorreu</span>
            <span>exibido</span>
            <span>latência</span>
            <span>evento</span>
            <span>fonte · como saiu</span>
            <span className="sr-only">ações</span>
          </div>
          {groups.map((g) => (
            <div key={g.day} className="mb-3">
              <div className="sticky top-0 z-10 bg-surface px-2 py-1.5 text-meta font-medium text-muted first-letter:uppercase">
                {g.day}
              </div>
              <ul className="flex flex-col gap-1">
                {g.items.map((e) => {
                  const m = typeMeta(e);
                  return (
                    <li
                      key={e.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto_40px] items-center gap-x-3 gap-y-1 rounded-md border border-edge bg-surface2/50 px-2 py-2 font-mono text-meta md:grid-cols-[72px_88px_88px_64px_minmax(0,1fr)_auto_40px] md:py-1.5"
                    >
                      <span className="hidden text-muted md:inline">{clock(e.ts, true)}</span>
                      <span className="hidden md:inline">
                        <FactCell e={e} />
                      </span>
                      <span className="hidden md:inline">
                        {e.shown_at ? clock(e.shown_at, true) : <span className="font-sans text-warn">nunca</span>}
                      </span>
                      <span className="hidden md:inline">
                        <LatencyBadge e={e} />
                      </span>
                      <span className="flex min-w-0 items-center gap-2 font-sans">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${m.dot}`} aria-hidden="true" />
                        <span className="sr-only md:not-sr-only md:shrink-0 md:text-meta md:text-muted">{m.label}</span>
                        <span className="line-clamp-2 text-body leading-snug text-ink md:line-clamp-none md:truncate" title={e.summary}>
                          {e.summary || "—"}
                        </span>
                      </span>
                      <span className="hidden truncate text-meta text-muted md:inline">
                        <span className="font-sans">{sourceName(e.source)} · {planLabel(e.plan)}</span>
                      </span>
                      {/* mobile: compact meta line under the summary */}
                      <span className="md:hidden">
                        <LatencyBadge e={e} />
                      </span>
                      <button
                        type="button"
                        disabled={replay.isPending}
                        onClick={() => replay.mutate(e.id)}
                        aria-label={`Reenviar ao painel: ${e.summary}`}
                        title="Reenviar ao painel"
                        className="flex h-10 w-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-brand disabled:opacity-40 md:h-8 md:w-8"
                      >
                        <IconReplay className="h-4 w-4" />
                      </button>
                      <span className="col-span-3 -mt-0.5 text-meta text-muted md:hidden">
                        {clock(e.ts)}
                        {e.occurred_at && Math.abs(e.ts - e.occurred_at) > 60 ? (
                          <>
                            {" "}· ocorreu <FactCell e={e} />
                          </>
                        ) : null}{" "}
                        · <span className="font-sans">{sourceName(e.source)} · {planLabel(e.plan)}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
    </div>
  );
}
