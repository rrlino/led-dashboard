import { useState } from "react";
import { toast } from "sonner";
import type { SceneStyle } from "../../lib/types";
import { IconClear } from "../../components/icons";
import { Card, btnGhost, btnNeutral } from "../ops/ui";
import { BUILTIN_PRESETS, bgLabel, loadCustomPresets, newId, rgbCss, sameStyle, saveCustomPresets, transitionLabel, type Preset } from "./model";
import { BgThumb } from "./VisualPanel";

/** One-click looks (style only — the rotation stays yours). */
export function Presets({ style, onApply }: { style: SceneStyle; onApply: (s: SceneStyle) => void }) {
  const [custom, setCustom] = useState<Preset[]>(loadCustomPresets);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const all = [...BUILTIN_PRESETS, ...custom];
  const activeId = all.find((p) => sameStyle(p.style, style))?.id;

  const save = () => {
    const n = name.trim();
    if (!n) return;
    const next = [...custom, { id: newId(), name: n, style, custom: true }];
    setCustom(next);
    saveCustomPresets(next);
    setNaming(false);
    setName("");
    toast.success(`Visual “${n}” salvo neste navegador`);
  };
  const drop = (id: string) => {
    const before = custom;
    const gone = custom.find((p) => p.id === id);
    const next = custom.filter((p) => p.id !== id);
    setCustom(next);
    saveCustomPresets(next);
    toast(`Visual “${gone?.name ?? ""}” excluído`, {
      action: {
        label: "Desfazer",
        onClick: () => {
          setCustom(before);
          saveCustomPresets(before);
        },
      },
    });
  };

  return (
    <Card
      id="presets"
      title="Visuais prontos"
      aside={
        naming ? null : (
          <button type="button" className={btnGhost} onClick={() => setNaming(true)} disabled={!!activeId}>
            {activeId ? "Igual a um visual pronto" : "Salvar este visual"}
          </button>
        )
      }
    >
      <p className="t-meta mb-3">Um clique troca fundo, cor e transição. A roda continua a mesma.</p>
      {naming && (
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label className="sr-only" htmlFor="preset-name">
            Nome do visual
          </label>
          <input
            id="preset-name"
            autoFocus
            value={name}
            maxLength={24}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setNaming(false)}
            placeholder="Nome do visual"
            className="min-w-0 flex-1 rounded-md border border-edge bg-surface2 px-2.5 py-1.5 text-body text-ink placeholder:text-muted"
          />
          <button type="submit" className={btnNeutral} disabled={!name.trim()}>
            Salvar
          </button>
          <button type="button" className={btnGhost} onClick={() => setNaming(false)}>
            Cancelar
          </button>
        </form>
      )}
      <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 sm:pb-0 2xl:grid-cols-5">
        {all.map((p) => {
          const on = p.id === activeId;
          const c = p.style.bg ? [p.style.bg.r, p.style.bg.g, p.style.bg.b] as [number, number, number] : null;
          return (
            <div key={p.id} className="group relative w-[128px] shrink-0 snap-start sm:w-auto">
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onApply(p.style)}
                className={`flex w-full flex-col gap-1.5 rounded-lg border p-1.5 text-left transition-colors sm:flex-row sm:items-center sm:gap-2.5 sm:pr-2.5 ${
                  on ? "border-brand/60 bg-brand/[0.06]" : "border-edge hover:border-muted"
                }`}
              >
                <span className="w-full shrink-0 sm:w-[72px]">
                  {p.style.bg ? (
                    <BgThumb layer={p.style.bg} />
                  ) : (
                    <span className="flex aspect-square w-full items-center justify-center rounded-md border border-edge bg-black font-mono text-meta font-semibold text-ink" aria-hidden="true">
                      12
                    </span>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-body font-medium text-ink">{p.name}</span>
                  <span className="flex items-center gap-1.5 text-meta text-muted">
                    {c && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: rgbCss(c) }} aria-hidden="true" />}
                    <span className="truncate">{bgLabel(p.style.bg)} · {transitionLabel(p.style.transition)}</span>
                  </span>
                </span>
              </button>
              {p.custom && (
                <button
                  type="button"
                  onClick={() => drop(p.id)}
                  aria-label={`Excluir visual ${p.name}`}
                  title="Excluir visual"
                  className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-md bg-black/70 text-muted transition-opacity hover:text-ink sm:h-7 sm:w-7 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100"
                >
                  <IconClear className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
