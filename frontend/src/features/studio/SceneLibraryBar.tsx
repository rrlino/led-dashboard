import { useState } from "react";
import { DEFAULT_SCENE, type ActiveScene, type ScheduleEntry } from "../../lib/types";
import { btn, btnGhost } from "../ops/ui";
import { activeSceneLabel, sceneColor } from "./schedule";

/**
 * Library bar: which scene is being edited, switch / save-as / delete, and
 * which scene is on the panel right now.
 */
export function SceneLibraryBar({
  names,
  editing,
  dirtyNames,
  active,
  schedule,
  onSelect,
  onSaveAs,
  onDelete,
  busy,
}: {
  names: string[];
  editing: string;
  dirtyNames: Set<string>;
  active: ActiveScene | undefined;
  schedule: ScheduleEntry[];
  onSelect: (name: string) => void;
  onSaveAs: (name: string) => void;
  onDelete: (name: string) => void;
  busy: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "saveas" | "delete">("idle");
  const [name, setName] = useState("");
  const trimmed = name.trim();
  const reserved = trimmed.toLocaleLowerCase("pt-BR") === DEFAULT_SCENE.toLocaleLowerCase("pt-BR");
  const exists = names.includes(trimmed);
  const valid = trimmed.length >= 1 && trimmed.length <= 24 && !reserved;
  const usedBy = schedule.filter((e) => e.scene === editing).length;
  const editingOnAir = active?.name === editing;
  const savingOnAir = exists && active?.name === trimmed;

  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 text-body">
      {mode === "saveas" ? (
        <form
          className="flex w-full flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onSaveAs(trimmed);
            setMode("idle");
            setName("");
          }}
        >
          <label htmlFor="scene-name" className="text-meta text-muted">
            Salvar rascunho como
          </label>
          <input
            id="scene-name"
            autoFocus
            maxLength={24}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setMode("idle")}
            placeholder="ex.: Expediente"
            aria-invalid={!!trimmed && !valid}
            className="w-44 rounded-md border border-edge bg-surface2 px-2.5 py-1 text-body text-ink placeholder:text-muted"
          />
          <button type="submit" disabled={!valid || busy} className={`${btn} border-brand/40 bg-brand/15 text-brand hover:bg-brand/25`}>
            {exists ? "Substituir" : "Salvar"}
          </button>
          <button type="button" className={btnGhost} onClick={() => setMode("idle")}>
            Cancelar
          </button>
          <span className={`text-meta ${reserved ? "text-warn" : "text-muted"}`}>
            {reserved
              ? "“Padrão” é reservado — use Aplicar para mudar a cena padrão."
              : savingOnAir
                ? `Substitui “${trimmed}” — já está no painel, muda na hora.`
                : exists
                  ? `Já existe “${trimmed}” — vai ser substituída.`
                  : `${trimmed.length}/24`}
          </span>
        </form>
      ) : mode === "delete" ? (
        <div role="alertdialog" aria-label="Confirmar exclusão" className="flex w-full flex-wrap items-center gap-2">
          <span className="text-meta text-warn">
            Excluir a cena “{editing}”?
            {editingOnAir ? " Está no ar agora — o painel volta para a Padrão." : ""}
            {usedBy ? ` ${usedBy === 1 ? "1 horário da agenda usa" : `${usedBy} horários da agenda usam`} esta cena e sai${usedBy === 1 ? "" : "em"} junto.` : ""}
          </span>
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={() => {
              onDelete(editing);
              setMode("idle");
            }}
            className={`${btn} border-warn/40 bg-warn/10 text-warn hover:bg-warn/20`}
          >
            Excluir cena
          </button>
          <button type="button" className={btnGhost} onClick={() => setMode("idle")}>
            Cancelar
          </button>
        </div>
      ) : (
        <>
          <label className="flex min-w-0 items-center gap-2">
            <span className="text-meta text-muted">Cena</span>
            <span className="relative flex items-center">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 h-2 w-2 rounded-full"
                style={{ background: sceneColor(editing, names) }}
              />
              <select
                value={editing}
                onChange={(e) => onSelect(e.target.value)}
                className="max-w-[200px] rounded-md border border-edge bg-surface2 py-1 pl-6 pr-2 text-body font-medium text-ink"
                aria-label="Cena em edição"
              >
                {names.map((n) => (
                  <option key={n} value={n}>
                    {n}
                    {dirtyNames.has(n) ? " •" : ""}
                    {active?.name === n ? "  (no ar)" : ""}
                  </option>
                ))}
              </select>
            </span>
          </label>
          <button type="button" className={btnGhost} onClick={() => setMode("saveas")}>
            Salvar como…
          </button>
          {editing !== DEFAULT_SCENE && (
            <button type="button" className={btnGhost} onClick={() => setMode("delete")}>
              Excluir
            </button>
          )}
          <span className="ml-auto flex min-w-0 items-center gap-1.5 text-meta text-muted" aria-live="polite">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${active?.reason === "incident" ? "bg-danger" : "bg-brand"}`}
              aria-hidden="true"
            />
            <span className="truncate">
              No ar: <span className="text-ink">{activeSceneLabel(active)}</span>
            </span>
          </span>
        </>
      )}
    </div>
  );
}
