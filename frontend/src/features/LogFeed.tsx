import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { PageHeader, btnNeutral } from "./ops/ui";
import type { LogEntry } from "../lib/types";

const LEVELS = ["ALL", "INFO", "WARNING", "ERROR", "DEBUG"] as const;
type LevelFilter = (typeof LEVELS)[number];
type SortDir = "new" | "old";

const RING_CAP = 500;
const POLL_MS = 2_000;

/**
 * Live log viewer — the honest home for the "filter / sort / search" template
 * requirement: this is the only real stream of records in the dashboard.
 *
 * - Polls /api/v1/logs?since=N; merges new entries into an in-memory ring.
 * - Client-side fuzzy substring search (case-insensitive, multi-term AND).
 * - Level filter + time sort — all without refetching.
 */
export function LogFeed() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const lastSeqRef = useRef(0);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<LevelFilter>("ALL");
  const [sort, setSort] = useState<SortDir>("new");
  const [autoscroll, setAutoscroll] = useState(true);
  const [pollError, setPollError] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Delta-poll into a bounded ring. Errors flip a UI flag without losing data.
  const poll = useCallback(async () => {
    try {
      const resp = await api.logs(lastSeqRef.current, 200);
      setPollError(false);
      if (resp.entries.length === 0) return;
      setEntries((prev) => {
        const merged = [...prev, ...resp.entries].slice(-RING_CAP);
        return merged;
      });
      lastSeqRef.current = Math.max(lastSeqRef.current, resp.last_seq);
    } catch {
      setPollError(true);
    }
  }, []);

  useEffect(() => {
    poll();
    const id = window.setInterval(poll, POLL_MS);
    return () => window.clearInterval(id);
  }, [poll]);

  // Filter + sort purely client-side.
  const visible = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const filtered = entries.filter((e) => {
      if (level !== "ALL" && e.level.toUpperCase() !== level) return false;
      if (terms.length === 0) return true;
      const hay = `${e.level} ${e.name} ${e.message}`.toLowerCase();
      // AND across terms, each term matches anywhere (cheap fuzzy).
      return terms.every((t) => hay.includes(t));
    });
    const sorted = [...filtered].sort((a, b) =>
      sort === "new" ? b.ts - a.ts : a.ts - b.ts,
    );
    return sorted;
  }, [entries, level, query, sort]);

  // Autoscroll on new entries.
  useEffect(() => {
    if (!autoscroll || !scrollRef.current) return;
    const el = scrollRef.current;
    el.scrollTop = sort === "new" ? 0 : el.scrollHeight;
  }, [visible.length, autoscroll, sort]);

  return (
    <div>
      <PageHeader
        title="Logs"
        subtitle="O que o servidor do painel está registrando, ao vivo."
        actions={
          <span className={`t-meta ${pollError ? "text-warn" : ""}`}>
            <span className="font-mono">{visible.length}</span> {visible.length === 1 ? "linha" : "linhas"}
            {pollError ? " · sem conexão, tentando de novo" : ""}
          </span>
        }
      />
      <section className="flex flex-col rounded-xl border border-edge bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-edge px-3 py-3 sm:px-4">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="buscar (todas as palavras)"
            aria-label="Buscar nos logs (todas as palavras)"
            className="h-10 min-w-0 flex-1 rounded-md border border-edge bg-surface2 px-2.5 text-body text-ink placeholder:text-muted focus:border-brand focus:outline-none sm:h-9 sm:max-w-xs"
          />
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value as LevelFilter)}
            aria-label="Nível"
            className="h-10 rounded-md border border-edge bg-surface2 px-2 text-body text-ink focus:border-brand focus:outline-none sm:h-9"
          >
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l === "ALL" ? "Todos" : l}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setSort((s) => (s === "new" ? "old" : "new"))}
            className={`${btnNeutral} min-h-[40px] sm:min-h-[36px]`}
            title="Inverter ordem"
            aria-label="Inverter ordem"
          >
            {sort === "new" ? "↓ recentes" : "↑ antigos"}
          </button>
          <label className="inline-flex min-h-[40px] items-center gap-1.5 text-body text-muted">
            <input type="checkbox" checked={autoscroll} onChange={(e) => setAutoscroll(e.target.checked)} className="h-4 w-4 accent-brand" />
            seguir
          </label>
        </div>

        <div ref={scrollRef} className="max-h-[70vh] overflow-y-auto font-mono text-meta leading-relaxed">
          {visible.length === 0 && <div className="px-4 py-6 font-sans text-body text-muted">Nenhuma linha bate com o filtro.</div>}
          {visible.map((e) => (
            <LogRow key={e.seq} entry={e} />
          ))}
        </div>
      </section>
    </div>
  );
}

function LogRow({ entry }: { entry: LogEntry }) {
  const levelColor =
    entry.level === "ERROR"
      ? "text-danger"
      : entry.level === "WARNING"
        ? "text-warn"
        : entry.level === "DEBUG"
          ? "text-muted"
          : "text-brand";
  const ts = new Date(entry.ts * 1000).toLocaleTimeString("pt-BR", { hour12: false });
  return (
    <div className="flex gap-3 border-b border-edge/40 px-3 py-1 hover:bg-surface2/60 sm:px-4">
      <span className="text-muted shrink-0">{ts}</span>
      <span className={`shrink-0 w-14 ${levelColor}`}>{entry.level}</span>
      <span className="text-muted shrink-0">{entry.name}</span>
      <span className="text-ink break-all">{entry.message}</span>
    </div>
  );
}
