import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorText } from "../../lib/api";
import { useUI } from "../../lib/store";
import { clock, dayLabel, sameDay, startOfDay } from "../../lib/format";
import type { HistoryEntry } from "../../lib/types";
import { useServerNow } from "../../hooks/useTicker";
import { IconReplay } from "../../components/icons";
import { LatencyBadge } from "./LatencyBadge";
import { factTime, typeMeta, type FeedGroup } from "./meta";
import { Card, seg } from "./ui";

type Filter = "all" | Exclude<FeedGroup, "other">;
const FILTERS: { k: Filter; label: string }[] = [
  { k: "all", label: "Tudo" },
  { k: "money", label: "Dinheiro" },
  { k: "alert", label: "Alertas" },
  { k: "customer", label: "Clientes" },
];
const MAX_ROWS = 25;

function shortDay(t: number, now: number) {
  const d = Math.round((startOfDay(now) - startOfDay(t)) / 86_400);
  return d === 1 ? "ontem" : new Date(t * 1000).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

export function useReplay() {
  return useMutation({
    mutationFn: (id: number) => api.historyReplay(id),
    onSuccess: () => toast.success("Reenviado ao painel"),
    onError: (e) => toast.error("Não consegui reenviar", { description: errorText(e) }),
  });
}

export function Feed({ events, loading }: { events: HistoryEntry[]; loading: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const setTab = useUI((s) => s.setTab);
  const replay = useReplay();
  const now = useServerNow();

  const rows = events
    .filter((e) => e.type !== "kpi")
    .filter((e) => filter === "all" || typeMeta(e).group === filter)
    .slice(0, MAX_ROWS);

  return (
    <Card
      id="feed"
      title="Últimos eventos"
      aside={
        <div role="group" aria-label="Filtrar eventos" className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.k}
              type="button"
              aria-pressed={filter === f.k}
              onClick={() => setFilter(f.k)}
              className={seg(filter === f.k)}
            >
              {f.label}
            </button>
          ))}
        </div>
      }
    >
      {loading && events.length === 0 ? (
        <div className="py-6 text-center text-body text-muted">carregando…</div>
      ) : rows.length === 0 ? (
        <div className="py-6 text-center text-body text-muted">Nada nesta categoria ainda.</div>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {rows.map((e) => {
            const m = typeMeta(e);
            const t = factTime(e);
            return (
              <li
                key={e.id}
                className="grid grid-cols-[minmax(0,1fr)_auto_40px] items-center gap-x-2.5 gap-y-0.5 rounded-md px-2 py-2 hover:bg-surface2/60 sm:grid-cols-[52px_104px_minmax(0,1fr)_auto_36px] sm:py-1.5"
              >
                <span className="hidden font-mono text-meta text-muted sm:inline" title={sameDay(t, now) ? undefined : dayLabel(t)}>
                  {sameDay(t, now) ? clock(t) : <span className="text-warn">{shortDay(t, now)}</span>}
                </span>
                <span className="hidden items-center gap-1.5 text-meta text-muted sm:flex">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${m.dot}`} aria-hidden="true" />
                  <span className="truncate">{m.label}</span>
                </span>
                <span className="flex min-w-0 items-center gap-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full sm:hidden ${m.dot}`} aria-hidden="true" />
                  <span className="min-w-0 break-words text-body text-ink sm:truncate" title={e.summary}>
                    {e.summary || "—"}
                  </span>
                </span>
                <span className="justify-self-end">
                  <LatencyBadge e={e} />
                </span>
                <button
                  type="button"
                  onClick={() => replay.mutate(e.id)}
                  disabled={replay.isPending}
                  aria-label={`Reenviar ao painel: ${e.summary}`}
                  title="Reenviar ao painel"
                  className="row-span-2 flex h-10 w-10 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-brand disabled:opacity-40 sm:row-span-1 sm:h-8 sm:w-8"
                >
                  <IconReplay className="h-4 w-4" />
                </button>
                <span className="col-span-2 t-code pl-4 text-muted sm:hidden">
                  {sameDay(t, now) ? clock(t) : shortDay(t, now)} · {m.label}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 flex justify-end">
        <button type="button" onClick={() => setTab("history")} className="text-meta text-muted hover:text-ink">
          Histórico completo →
        </button>
      </div>
    </Card>
  );
}
