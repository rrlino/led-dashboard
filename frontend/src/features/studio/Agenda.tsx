import { useMemo, useState } from "react";
import { useSceneActions, useScenes } from "../../hooks/useScenes";
import { useServerNow } from "../../hooks/useTicker";
import { DEFAULT_SCENE, type ScheduleEntry } from "../../lib/types";
import { IconChevronDown, IconChevronUp, IconClear } from "../../components/icons";
import { Card, btn, btnGhost, btnNeutral } from "../ops/ui";
import {
  DAY_SHORT,
  covers,
  entrySummary,
  newEntryId,
  panelNow,
  sceneColor,
  winner,
} from "./schedule";

interface AgendaDraft {
  entries: ScheduleEntry[];
  incident_scene: string | null;
}

const same = (a: AgendaDraft, b: AgendaDraft) => JSON.stringify(a) === JSON.stringify(b);

/** Cenas por horário: ordered entries (first match wins) + week strip + incident scene. */
export function Agenda() {
  const { data } = useScenes();
  const { schedule } = useSceneActions();
  const saved: AgendaDraft = useMemo(
    () => ({ entries: data?.schedule ?? [], incident_scene: data?.incident_scene ?? null }),
    [data?.schedule, data?.incident_scene],
  );
  const [draft, setDraft] = useState<AgendaDraft | null>(null);
  const cur = draft ?? saved;
  const dirty = draft !== null && !same(draft, saved);
  const names = useMemo(() => [DEFAULT_SCENE, ...(data?.library ?? []).map((l) => l.name)], [data?.library]);

  const setEntries = (entries: ScheduleEntry[]) => setDraft({ ...cur, entries });
  const patch = (id: string, p: Partial<ScheduleEntry>) => setEntries(cur.entries.map((e) => (e.id === id ? { ...e, ...p } : e)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= cur.entries.length) return;
    const next = [...cur.entries];
    [next[i], next[j]] = [next[j], next[i]];
    setEntries(next);
  };
  const add = () =>
    setEntries([
      ...cur.entries,
      { id: newEntryId(), scene: names[1] ?? DEFAULT_SCENE, days: [0, 1, 2, 3, 4], start: "08:00", end: "19:00" },
    ]);

  const save = () => {
    const body = { ...cur };
    setDraft(null);
    schedule.mutate(body, { onError: () => setDraft(body) });
  };

  return (
    <Card
      id="agenda"
      title="Agenda de cenas"
      aside={
        dirty ? (
          <span className="flex items-center gap-1.5">
            <button type="button" className={btnGhost} onClick={() => setDraft(null)}>
              Descartar
            </button>
            <button type="button" onClick={save} className={`${btn} border-brand/40 bg-brand/15 text-brand hover:bg-brand/25`}>
              Salvar agenda
            </button>
          </span>
        ) : null
      }
    >
      <p className="mb-3 text-meta leading-relaxed text-muted">
        A primeira linha que bate com o dia e a hora vence. Fora de qualquer horário, vale a cena{" "}
        <span className="text-ink">Padrão</span>. Horário do painel (Londres).
      </p>

      <WeekStrip entries={cur.entries} names={names} />

      <ol className="mt-4 flex flex-col gap-2" aria-label="Horários, em ordem de prioridade">
        {cur.entries.map((e, i) => (
          <EntryRow
            key={e.id}
            e={e}
            index={i}
            total={cur.entries.length}
            names={names}
            shadowed={isShadowed(cur.entries, i)}
            onPatch={(p) => patch(e.id, p)}
            onMove={(d) => move(i, d)}
            onRemove={() => setEntries(cur.entries.filter((x) => x.id !== e.id))}
          />
        ))}
      </ol>
      {cur.entries.length === 0 && (
        <div className="mt-3 rounded-lg border border-dashed border-edge px-3 py-4 text-center text-body text-muted">
          Sem horários — o painel usa a cena Padrão o tempo todo.
        </div>
      )}
      <button type="button" className={`${btnNeutral} mt-3`} onClick={add}>
        + Adicionar horário
      </button>

      <div className="mt-5 border-t border-edge pt-4">
        <label htmlFor="incident-scene" className="flex items-center gap-2 text-body text-ink">
          <span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />
          Durante incidente crítico
        </label>
        <p id="incident-scene-hint" className="t-meta mt-0.5">
          Troca a cena enquanto houver incidente crítico aberto e não silenciado. Ex.: Limpo — sem fundo, o alarme não compete com o matrix.
        </p>
        <select
          id="incident-scene"
          aria-describedby="incident-scene-hint"
          value={cur.incident_scene ?? ""}
          onChange={(ev) => setDraft({ ...cur, incident_scene: ev.target.value || null })}
          className="mt-2 w-full max-w-xs rounded-md border border-edge bg-surface2 px-2.5 py-1.5 text-body text-ink"
        >
          <option value="">Nenhuma (segue a agenda)</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
    </Card>
  );
}

/** True when an earlier entry covers every minute this one would (it never wins). */
function isShadowed(entries: ScheduleEntry[], i: number): boolean {
  const e = entries[i];
  if (!e.days.length) return false;
  for (let d = 0; d < 7; d++)
    for (let m = 0; m < 1440; m += 15) if (covers(e, d, m) && winner(entries, d, m).entry?.id === e.id) return false;
  return true;
}

function EntryRow({
  e,
  index,
  total,
  names,
  shadowed,
  onPatch,
  onMove,
  onRemove,
}: {
  e: ScheduleEntry;
  index: number;
  total: number;
  names: string[];
  shadowed: boolean;
  onPatch: (p: Partial<ScheduleEntry>) => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
}) {
  const color = sceneColor(e.scene, names);
  const toggleDay = (d: number) => onPatch({ days: e.days.includes(d) ? e.days.filter((x) => x !== d) : [...e.days, d].sort() });
  const missing = !names.includes(e.scene);
  const timeCls = "h-10 w-[112px] rounded-md border border-edge bg-surface px-2 font-mono text-body text-ink sm:h-8";

  return (
    <li className="relative rounded-lg border border-edge bg-surface2/50 py-2.5 pl-3 pr-2">
      <span aria-hidden="true" className="absolute inset-y-2 left-0 w-[3px] rounded-r" style={{ background: color }} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="hidden w-4 text-center font-mono text-meta text-muted sm:block">{index + 1}</span>
        <div role="group" aria-label="Dias da semana" className="grid w-full grid-cols-7 gap-1 sm:flex sm:w-auto">
          {DAY_SHORT.map((d, i) => {
            const on = e.days.includes(i);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => toggleDay(i)}
                className={`h-10 rounded-md border text-meta font-medium transition-colors sm:h-7 sm:w-9 ${
                  on ? "border-transparent text-black" : "border-edge text-muted hover:text-ink"
                }`}
                style={on ? { background: color } : undefined}
              >
                {d}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5">
          <label className="sr-only" htmlFor={`${e.id}-start`}>
            Início
          </label>
          <input id={`${e.id}-start`} type="time" step={60} value={e.start} onChange={(ev) => onPatch({ start: ev.target.value })} className={timeCls} />
          <span className="text-muted">–</span>
          <label className="sr-only" htmlFor={`${e.id}-end`}>
            Fim
          </label>
          <input id={`${e.id}-end`} type="time" step={60} value={e.end} onChange={(ev) => onPatch({ end: ev.target.value })} className={timeCls} />
        </div>
        <label className="sr-only" htmlFor={`${e.id}-scene`}>
          Cena
        </label>
        <select
          id={`${e.id}-scene`}
          value={e.scene}
          onChange={(ev) => onPatch({ scene: ev.target.value })}
          className="h-10 min-w-0 flex-1 rounded-md border border-edge bg-surface px-2 text-body text-ink sm:h-8 sm:max-w-[180px]"
        >
          {missing && <option value={e.scene}>{e.scene} (não existe)</option>}
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <div className="ml-auto flex">
          <button type="button" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Subir horário ${index + 1}`} className="flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink disabled:opacity-25 sm:h-8 sm:w-7">
            <IconChevronUp className="h-4 w-4" />
          </button>
          <button type="button" disabled={index === total - 1} onClick={() => onMove(1)} aria-label={`Descer horário ${index + 1}`} className="flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink disabled:opacity-25 sm:h-8 sm:w-7">
            <IconChevronDown className="h-4 w-4" />
          </button>
          <button type="button" onClick={onRemove} aria-label={`Remover horário ${index + 1}`} className="flex h-10 w-10 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink sm:h-8 sm:w-7">
            <IconClear className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="t-meta mt-1.5 sm:pl-7">
        {entrySummary(e)}
        {!e.days.length && <span className="text-warn"> · escolha pelo menos um dia</span>}
        {shadowed && <span className="text-warn"> · nunca vence: um horário acima já cobre tudo</span>}
        {missing && <span className="text-warn"> · cena não existe mais</span>}
      </div>
    </li>
  );
}

const BIN = 15; // minutes
const BINS = 1440 / BIN;

/** 7×24 week strip: each row a day, colored by the winning scene; gaps = Padrão; overlaps marked. */
export function WeekStrip({ entries, names }: { entries: ScheduleEntry[]; names: string[] }) {
  const tick = useServerNow();
  const now = useMemo(() => panelNow(new Date(tick * 1000)), [Math.floor(tick / 30)]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(
    () =>
      Array.from({ length: 7 }, (_, day) => {
        const runs: { scene: string; from: number; to: number; overlap: boolean }[] = [];
        for (let b = 0; b < BINS; b++) {
          const w = winner(entries, day, b * BIN);
          const scene = w.entry?.scene ?? DEFAULT_SCENE;
          const last = runs[runs.length - 1];
          if (last && last.scene === scene && last.overlap === w.overlap) last.to = b + 1;
          else runs.push({ scene, from: b, to: b + 1, overlap: w.overlap });
        }
        return runs;
      }),
    [entries],
  );
  const used = [...new Set(rows.flat().map((r) => r.scene))];
  const anyOverlap = rows.some((r) => r.some((x) => x.overlap));
  const hhmm = (bin: number) => `${String(Math.floor((bin * BIN) / 60) % 24).padStart(2, "0")}:${String((bin * BIN) % 60).padStart(2, "0")}`;

  return (
    <div>
      <div className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-2 gap-y-1" role="img" aria-label="Semana: cena por horário">
        {rows.map((runs, day) => (
          <div key={day} className="contents">
            <span className={`text-right text-meta leading-5 ${day === now.day ? "font-semibold text-ink" : "text-muted"}`}>{DAY_SHORT[day]}</span>
            <div className="relative flex h-5 overflow-hidden rounded-sm bg-surface2">
              {runs.map((r, i) => (
                <div
                  key={i}
                  title={`${DAY_SHORT[day]} ${hhmm(r.from)}–${hhmm(r.to)} · ${r.scene}${r.overlap ? " · horários sobrepostos (vence o de cima)" : ""}`}
                  className="relative h-full"
                  style={{
                    width: `${((r.to - r.from) / BINS) * 100}%`,
                    background: sceneColor(r.scene, names),
                    opacity: r.scene === DEFAULT_SCENE ? 0.55 : 0.85,
                  }}
                >
                  {r.overlap && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-1.5"
                      style={{ background: "repeating-linear-gradient(135deg, #ffb020 0 3px, transparent 3px 6px)" }}
                    />
                  )}
                </div>
              ))}
              {day === now.day && (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-[-2px] w-[2px] bg-ink shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
                  style={{ left: `${(now.minute / 1440) * 100}%` }}
                />
              )}
            </div>
          </div>
        ))}
        <span />
        <div className="relative h-4 font-mono text-meta text-muted">
          {[0, 6, 12, 18, 24].map((h) => (
            <span
              key={h}
              className="absolute top-0.5"
              style={{ left: `${(h / 24) * 100}%`, transform: h === 0 ? "none" : h === 24 ? "translateX(-100%)" : "translateX(-50%)" }}
            >
              {String(h).padStart(2, "0")}h
            </span>
          ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-muted">
        {used.map((n) => (
          <span key={n} className="flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-sm" style={{ background: sceneColor(n, names), opacity: n === DEFAULT_SCENE ? 0.55 : 0.85 }} />
            {n === DEFAULT_SCENE ? "Padrão (fora da agenda)" : n}
          </span>
        ))}
        {anyOverlap && (
          <span className="flex items-center gap-1.5 text-warn">
            <span className="h-2.5 w-3.5 rounded-sm" style={{ background: "repeating-linear-gradient(135deg, #ffb020 0 3px, transparent 3px 6px)" }} />
            sobreposição (vence o de cima)
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-[2px] bg-ink" /> agora
        </span>
      </div>
    </div>
  );
}
