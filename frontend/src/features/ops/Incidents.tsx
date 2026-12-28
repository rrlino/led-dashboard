import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useServerNow } from "../../hooks/useTicker";
import { useOpsActions } from "../../hooks/useOps";
import { ago, clock, countdown, dur } from "../../lib/format";
import type { Incident } from "../../lib/types";
import { IconAlert, IconBellOff, IconCheck } from "../../components/icons";
import { Card, btn, btnGhost, btnNeutral } from "./ui";

/** Ecos com decay do engine (cfg echo_min = 2/5/15/30/60 min); depois, de hora em hora até ack. */
const ECHO_TOTAL = 5;
const DAY = 86_400;

const SEV_RANK = { critical: 0, warn: 1, info: 2 } as const;

export function splitIncidents(all: Incident[], now: number) {
  const active = all
    .filter((i) => i.status !== "resolved")
    .sort((a, b) => {
      const sa = a.status === "acked" ? 1 : 0;
      const sb = b.status === "acked" ? 1 : 0;
      if (sa !== sb) return sa - sb;
      if (SEV_RANK[a.severity] !== SEV_RANK[b.severity]) return SEV_RANK[a.severity] - SEV_RANK[b.severity];
      return b.opened_at - a.opened_at;
    });
  const resolved = all
    .filter((i) => i.status === "resolved" && (i.resolved_at ?? 0) > now - DAY)
    .sort((a, b) => (b.resolved_at ?? 0) - (a.resolved_at ?? 0));
  return { active, resolved };
}

export function Incidents({ incidents }: { incidents: Incident[] }) {
  const now = useServerNow();
  const { active, resolved } = splitIncidents(incidents, now);
  const announce = useNewIncidentAnnouncer(active);

  return (
    <Card
      id="incidents"
      title={
        <span className="flex items-center gap-2">
          Incidentes
          {active.length > 0 && (
            <span className="rounded bg-surface2 px-1.5 py-px font-mono text-meta tracking-normal text-ink ">
              {active.length}
            </span>
          )}
        </span>
      }
    >
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announce}
      </div>

      {active.length === 0 ? (
        <AllClear lastResolved={resolved[0]} />
      ) : (
        <ul className="flex flex-col gap-2.5">
          <AnimatePresence initial={false}>
            {active.map((i) => (
              <IncidentCard key={i.ref} inc={i} now={now} />
            ))}
          </AnimatePresence>
        </ul>
      )}

      {resolved.length > 0 && <ResolvedList items={resolved} now={now} />}
    </Card>
  );
}

/** Announce (politely) incidents that appear after the first render. */
function useNewIncidentAnnouncer(active: Incident[]) {
  const seen = useRef<Set<string> | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    const refs = active.filter((i) => i.status === "open").map((i) => i.ref);
    if (seen.current === null) {
      seen.current = new Set(refs);
      return;
    }
    const fresh = active.filter((i) => i.status === "open" && !seen.current!.has(i.ref));
    refs.forEach((r) => seen.current!.add(r));
    if (fresh.length) {
      setMsg(
        fresh
          .map((i) => `Novo incidente ${i.severity === "critical" ? "crítico" : "de aviso"}: ${i.system} — ${i.headline}`)
          .join(". "),
      );
    }
  }, [active]);
  return msg;
}

function IncidentCard({ inc, now }: { inc: Incident; now: number }) {
  const { ack, resolve } = useOpsActions();
  const reduce = useReducedMotion();
  const acked = inc.status === "acked";
  const critical = inc.severity === "critical" && !acked;

  const accent = acked
    ? "border-warn/25 bg-warn/[0.04]"
    : critical
      ? "border-danger/50 bg-danger/[0.07] motion-safe:animate-crit-pulse"
      : inc.severity === "warn"
        ? "border-warn/40 bg-warn/[0.05]"
        : "border-info/35 bg-info/[0.04]";
  const bar = acked ? "bg-warn/50" : critical ? "bg-danger" : inc.severity === "warn" ? "bg-warn" : "bg-info";
  const sysTone = acked ? "text-warn/90" : critical ? "text-danger" : inc.severity === "warn" ? "text-warn" : "text-info";

  const echoesExhausted = inc.next_echo_at === null && inc.echoes_done >= ECHO_TOTAL;
  const nextEcho = inc.next_echo_at ? inc.next_echo_at - now : null;

  return (
    <motion.li
      layout={!reduce}
      initial={reduce ? false : { opacity: 0, y: -8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, x: 24, transition: { duration: 0.18 } }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className={`relative overflow-hidden rounded-lg border ${accent}`}
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-[3px] ${bar}`} />
      <div className={`flex flex-col gap-3 py-3 pl-4 pr-3 sm:flex-row sm:items-start ${acked ? "opacity-75" : ""}`}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className={`w-full t-eyebrow sm:w-auto ${sysTone}`}>{inc.system}</span>
            <span className="hidden text-edge sm:inline" aria-hidden="true">/</span>
            <span className="min-w-0 text-label text-ink">{inc.headline}</span>
            {inc.count > 1 && (
              <span
                title={`disparou ${inc.count} vezes enquanto aberto`}
                className={`rounded px-1.5 py-px font-mono text-meta font-semibold ${
                  critical ? "bg-danger/15 text-danger" : "bg-surface2 text-ink"
                }`}
              >
                ×{inc.count}
              </span>
            )}
            {acked && (
              <span className="rounded border border-warn/30 px-1.5 py-px t-eyebrow text-warn">
                silenciado
              </span>
            )}
          </div>
          {inc.detail && <div className="mt-1 text-body text-muted">{inc.detail}</div>}

          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-muted">
            <span title={`aberto às ${clock(inc.opened_at, true)}`}>
              aberto <span className="text-ink">{ago(inc.opened_at, now)}</span>
            </span>
            {inc.count > 1 && <span>último disparo {ago(inc.last_seen, now)}</span>}
            {acked ? (
              <span>silenciado {ago(inc.acked_at, now)}</span>
            ) : critical ? (
              // só crítico ecoa; warn fica no repouso (âmbar) sem repetir
              <span className="flex items-center gap-1.5">
                <EchoDots done={inc.echoes_done} critical={critical} />
                {nextEcho !== null && nextEcho > 0
                  ? <span>
                      {inc.echoes_done >= ECHO_TOTAL ? "eco horário em " : "próximo eco em "}
                      <span className="font-mono text-ink">{countdown(nextEcho)}</span>
                    </span>
                  : echoesExhausted
                    ? <span>ecos esgotados</span>
                    : <span>eco a caminho</span>}
              </span>
            ) : null}
            {inc.source && (
              <span>
                fonte <span className="t-code">{inc.source}</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 gap-2 sm:flex-col sm:items-stretch">
          {!acked && (
            <button
              type="button"
              onClick={() => ack.mutate(inc)}
              disabled={ack.isPending}
              className={`${btn} min-h-[40px] border-warn/40 bg-warn/10 text-warn hover:bg-warn/20 sm:min-h-0`}
              title="Para os ecos; o incidente continua aberto até resolver"
            >
              <IconBellOff className="h-3.5 w-3.5" /> Silenciar
            </button>
          )}
          <button
            type="button"
            onClick={() => resolve.mutate(inc)}
            disabled={resolve.isPending}
            className={`${btn} min-h-[40px] border-brand/35 bg-brand/10 text-brand hover:bg-brand/20 sm:min-h-0`}
            title="Resolve o incidente; o painel mostra RESOLVIDO"
          >
            <IconCheck className="h-3.5 w-3.5" /> Resolver
          </button>
        </div>
      </div>
    </motion.li>
  );
}

function EchoDots({ done, critical }: { done: number; critical: boolean }) {
  return (
    <span className="flex gap-0.5" aria-label={`${done} de ${ECHO_TOTAL} ecos`} role="img">
      {Array.from({ length: ECHO_TOTAL }, (_, i) => (
        // i < done preenche; passado o 5º, todos ficam cheios (fase horária)
        <span
          key={i}
          className={`h-1.5 w-3 rounded-sm ${i < done ? (critical ? "bg-danger/80" : "bg-warn/80") : "bg-edge"}`}
        />
      ))}
    </span>
  );
}

function AllClear({ lastResolved }: { lastResolved?: Incident }) {
  const now = useServerNow();
  const { testAlarm } = useOpsActions();
  const [confirm, setConfirm] = useState(false);
  const [sev, setSev] = useState<"critical" | "warn">("critical");

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-brand/20 bg-brand/[0.04] px-4 py-3.5 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand">
          <IconCheck className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="text-label font-medium text-ink">Nenhum incidente aberto</div>
          <div className="text-meta text-muted">
            {lastResolved?.resolved_at
              ? `último resolvido ${ago(lastResolved.resolved_at, now)} · ${lastResolved.system}`
              : "nada nas últimas 24 h"}
          </div>
        </div>
      </div>

      {!confirm ? (
        <button type="button" className={btnGhost} onClick={() => setConfirm(true)}>
          <IconAlert className="h-3.5 w-3.5" /> Disparar alarme de teste
        </button>
      ) : (
        <div
          role="group"
          aria-label="Confirmar alarme de teste"
          className="flex flex-wrap items-center gap-2 rounded-md border border-edge bg-surface2/70 p-2"
        >
          <label className="flex items-center gap-1.5 text-meta text-muted">
            <span className="sr-only">Gravidade</span>
            <select
              value={sev}
              onChange={(e) => setSev(e.target.value as "critical" | "warn")}
              className="rounded border border-edge bg-surface px-1.5 py-1 text-meta text-ink"
            >
              <option value="critical">Crítico (pisca forte)</option>
              <option value="warn">Aviso</option>
            </select>
          </label>
          <button
            type="button"
            autoFocus
            disabled={testAlarm.isPending}
            onClick={() => testAlarm.mutate(sev, { onSettled: () => setConfirm(false) })}
            className={`${btn} border-warn/40 bg-warn/10 text-warn hover:bg-warn/20`}
          >
            Disparar no painel
          </button>
          <button type="button" className={btnNeutral} onClick={() => setConfirm(false)}>
            Cancelar
          </button>
        </div>
      )}
    </div>
  );
}

function ResolvedList({ items, now }: { items: Incident[]; now: number }) {
  const [open, setOpen] = useState(false);
  const durations = items.map((i) => (i.resolved_at ?? now) - i.opened_at);
  const mttr = durations.reduce((a, b) => a + b, 0) / Math.max(1, durations.length);

  return (
    <div className="mt-3 border-t border-edge pt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="resolved-list"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[40px] w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1 py-1 text-left text-meta text-muted hover:text-ink"
      >
        <span className="flex items-center gap-2 whitespace-nowrap">
          <span aria-hidden="true" className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>›</span>
          Resolvidos nas últimas 24 h
          <span className="font-mono text-ink">{items.length}</span>
        </span>
        <span className="ml-auto whitespace-nowrap" title="Tempo médio até resolver">
          MTTR <span className="text-brand">{dur(mttr)}</span>
        </span>
      </button>
      {open && (
        <ul id="resolved-list" className="mt-2 flex flex-col gap-1">
          {items.map((i) => (
            <li
              key={i.ref}
              className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 py-1.5 text-meta hover:bg-surface2/60"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-brand/70" aria-hidden="true" />
              <span className="min-w-0 truncate">
                <span className="font-medium text-muted">{i.system}</span>{" "}
                <span className="text-ink">{i.headline}</span>
              </span>
              <span className="whitespace-nowrap text-muted">
                {ago(i.resolved_at, now)} · durou <span className="text-brand">{dur((i.resolved_at ?? now) - i.opened_at)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
