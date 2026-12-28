import { useServerNow } from "../../hooks/useTicker";
import { compactBrl } from "../../lib/format";
import type { DayAggregate, HistoryEntry } from "../../lib/types";
import { Timeline } from "./Timeline";
import { Card, Label, Money } from "./ui";

export function Today({ day, events }: { day: DayAggregate; events: HistoryEntry[] }) {
  const now = useServerNow();
  const goalPct = day?.goal_minor ? Math.min(100, ((day.received_minor ?? 0) / day.goal_minor) * 100) : null;
  const dateLabel = new Date(now * 1000).toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <Card id="today" title="Hoje" aside={<span className="inline-block text-meta text-muted first-letter:uppercase">{dateLabel}</span>}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <Label>Recebido</Label>
          <div className="t-hero text-brand">
            <Money text={compactBrl(day?.received_minor ?? 0)} />
          </div>
        </div>
        <dl className="grid flex-1 grid-cols-3 gap-2 sm:ml-6">
          <Stat k="Pagamentos" v={String(day?.payments ?? 0)} />
          <Stat k="Clientes novos" v={String(day?.customers ?? 0)} tone={day?.customers ? "text-info" : undefined} />
          <Stat
            k="Estornos"
            v={day?.refunded_minor ? compactBrl(day.refunded_minor) : "—"}
            tone={day?.refunded_minor ? "text-warn" : undefined}
          />
        </dl>
      </div>

      {goalPct !== null && (
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-meta text-muted">
            <span>meta {compactBrl(day.goal_minor)}</span>
            <span className="font-mono text-ink">{goalPct.toFixed(0)}%</span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-surface2"
            role="progressbar"
            aria-label="Progresso da meta do dia"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(goalPct)}
          >
            <div className="h-full rounded-full bg-brand transition-[width] duration-700" style={{ width: `${goalPct}%` }} />
          </div>
        </div>
      )}

      <div className="mt-5">
        <Timeline events={events} now={now} />
      </div>
    </Card>
  );
}

function Stat({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-edge bg-surface2/50 px-2 py-2 sm:px-2.5">
      <dt className="t-eyebrow truncate tracking-normal text-muted sm:tracking-[0.08em]">{k}</dt>
      <dd className={`mt-0.5 truncate t-value ${tone ?? "text-ink"}`}>
        <Money text={v} />
      </dd>
    </div>
  );
}
