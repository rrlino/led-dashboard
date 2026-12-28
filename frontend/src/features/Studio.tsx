import { useEffect, useMemo, useRef, useState } from "react";
import { useOps, useOpsActions } from "../hooks/useOps";
import { DEFAULT_SCENE, type SceneDraft } from "../lib/types";
import { useSceneActions, useScenes } from "../hooks/useScenes";
import { btnGhost, btnNeutral, btnPrimary } from "./ops/ui";
import { IconReset } from "../components/icons";
import { PreviewStage } from "./studio/PreviewStage";
import { Presets } from "./studio/Presets";
import { RotationList, slideLabel, type SlideCtx } from "./studio/RotationList";
import { VisualPanel } from "./studio/VisualPanel";
import { diffScene, normalizeScene, sameScene, sceneFromServer } from "./studio/model";
import { SceneLibraryBar } from "./studio/SceneLibraryBar";
import { Agenda } from "./studio/Agenda";
import { usePreviewCfg } from "./studio/usePreviewCfg";

const SHOW_SECONDS = 30;

/**
 * Estúdio — design what the panel shows when nothing is happening: the
 * rotation (Roda), the layers behind it (fundo, placas) and how screens
 * change (transição). Everything previews live in the mirror; nothing touches
 * the panel until "Aplicar" (or "Mostrar 30 s" for a trial).
 */
export function Studio() {
  const ops = useOps();
  if (!ops.data) {
    return (
      <div className="grid gap-5 lg:grid-cols-[minmax(0,460px)_minmax(0,1fr)]" aria-busy="true">
        <div className="aspect-square rounded-xl border border-edge bg-surface motion-safe:animate-pulse" />
        <div className="h-96 rounded-xl border border-edge bg-surface motion-safe:animate-pulse" />
      </div>
    );
  }
  return <StudioEditor />;
}

function StudioEditor() {
  const { data } = useOps();
  const { digest: apply, sceneShow } = useOpsActions();
  const scenes = useScenes();
  const { save: saveScene, remove: removeScene } = useSceneActions();
  const library = scenes.data?.library ?? [];
  const names = useMemo(() => [DEFAULT_SCENE, ...library.map((l) => l.name)], [library]);
  const active = scenes.data?.active ?? data?.scenes?.active;

  // Which scene is being edited, and an independent draft per scene (switching never loses work).
  const [editing, setEditing] = useState<string>(DEFAULT_SCENE);
  const [drafts, setDrafts] = useState<Record<string, SceneDraft>>({});
  const libEntry = library.find((l) => l.name === editing);
  useEffect(() => {
    if (editing !== DEFAULT_SCENE && scenes.data && !libEntry) setEditing(DEFAULT_SCENE);
  }, [editing, libEntry, scenes.data]);
  const savedDefault = useMemo(() => sceneFromServer(data?.digest), [data?.digest]);
  const saved = useMemo(
    () => (editing === DEFAULT_SCENE || !libEntry ? savedDefault : normalizeScene(libEntry.scene)),
    [editing, libEntry, savedDefault],
  );
  const draft = drafts[editing] ?? null;
  const setDraft = (d: SceneDraft | null) =>
    setDrafts((all) => {
      const next = { ...all };
      if (d) next[editing] = d;
      else delete next[editing];
      return next;
    });
  const cur = draft ?? saved;
  const dirty = draft !== null && !sameScene(draft, saved);
  const isDefault = editing === DEFAULT_SCENE;
  const emptyRoda = cur.slides.length === 0;
  const dirtyNames = new Set(
    Object.entries(drafts)
      .filter(([n, d]) => {
        const base = n === DEFAULT_SCENE ? savedDefault : normalizeScene(library.find((l) => l.name === n)?.scene);
        return !sameScene(d, base);
      })
      .map(([n]) => n),
  );
  const preview = usePreviewCfg(cur);
  const [selected, setSelected] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);

  const ctx: SlideCtx = {
    available: data?.digest.available ?? [],
    receivedMinor: data?.day.received_minor ?? 0,
    payments: data?.day.payments ?? 0,
    maxAgeH: cur.max_age_h ?? 6,
    style: cur.style,
  };
  const changes = dirty ? diffScene(saved, cur, (s) => slideLabel(s, ctx.available)) : [];

  const edit = (patch: Partial<SceneDraft>) => setDraft({ ...cur, ...patch });

  const doApply = () => {
    if (!dirty || emptyRoda || apply.isPending || saveScene.isPending) return;
    const before = draft;
    setDraft(null);
    setShowDiff(false);
    if (isDefault) {
      apply.mutate(
        {
          slides: cur.slides,
          style: cur.style,
          max_age_h: cur.max_age_h,
          metrics: cur.slides.flatMap((s) => (s.kind === "metric" ? [s.metric] : [])),
        },
        { onError: () => setDraft(before) },
      );
    } else {
      saveScene.mutate({ name: editing, ...cur }, { onError: () => setDraft(before) });
    }
  };
  const saveAs = (name: string) => {
    const body = { name, ...cur };
    saveScene.mutate(body, {
      onSuccess: () => {
        setDrafts((all) => {
          const next = { ...all };
          delete next[editing];
          delete next[name];
          return next;
        });
        setEditing(name);
      },
    });
  };
  const deleteScene = (name: string) =>
    removeScene.mutate(name, {
      onSuccess: () => {
        setDrafts((all) => {
          const next = { ...all };
          delete next[name];
          return next;
        });
        setEditing(DEFAULT_SCENE);
      },
    });
  const applyRef = useRef(doApply);
  applyRef.current = doApply;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        applyRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      {/* Action bar — sticky so "Aplicar" is always one click away */}
      <div className="sticky top-0 z-20 -mx-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-edge bg-panel/90 px-3 pb-2.5 pt-3 backdrop-blur sm:-mx-5 sm:px-5 xl:-mx-6 xl:px-6">
        <div className="min-w-0">
          <h1 className="t-page-title">Estúdio</h1>
          <p className="t-meta hidden sm:block">A tela de repouso: o que o painel gira quando nada está acontecendo.</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => dirty && setShowDiff((v) => !v)}
              aria-expanded={dirty ? showDiff : undefined}
              className={`whitespace-nowrap rounded-full px-2.5 py-1 text-meta ${
                dirty ? "bg-warn/15 text-warn hover:bg-warn/25" : "hidden bg-surface2 text-muted sm:inline-block"
              }`}
            >
              {dirty ? (
                <>
                  <span className="font-mono">{changes.length}</span>{" "}
                  <span className="hidden sm:inline">
                    {changes.length === 1 ? "alteração" : "alterações"} {isDefault ? "não aplicada" : "não salva"}
                    {changes.length === 1 ? "" : "s"}
                  </span>
                  <span className="sm:hidden">{changes.length === 1 ? "mudança" : "mudanças"}</span>
                </>
              ) : (
                isDefault ? "Tudo aplicado" : "Tudo salvo"
              )}
            </button>
            {dirty && showDiff && (
              <ul className="absolute right-0 z-30 mt-1.5 w-72 rounded-lg border border-edge bg-surface2 p-2 text-meta text-ink shadow-2xl">
                {changes.map((c, i) => (
                  <li key={i} className="px-1.5 py-1">
                    {c}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {dirty && (
            <button type="button" className={`${btnGhost} !px-2 sm:!px-3`} onClick={() => setDraft(null)} title="Descartar alterações">
              <IconReset className="h-3.5 w-3.5 sm:hidden" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Descartar</span>
            </button>
          )}
          <button
            type="button"
            className={btnNeutral}
            onClick={() => sceneShow.mutate({ ...cur, seconds: SHOW_SECONDS })}
            title={`Mostra o rascunho no painel por ${SHOW_SECONDS} s e depois volta ao repouso`}
          >
            Mostrar {SHOW_SECONDS}{"\u202F"}s
          </button>
          <button
            type="button"
            onClick={doApply}
            disabled={!dirty || emptyRoda}
            aria-describedby={emptyRoda ? "apply-hint" : undefined}
            className={btnPrimary}
            title={
              emptyRoda
                ? "A roda precisa de pelo menos 1 tela"
                : isDefault
                  ? "Aplica a cena Padrão no painel — ⌘S"
                  : `Salva a cena “${editing}” — ⌘S`
            }
          >
            <span className="sm:hidden">{isDefault ? "Aplicar" : "Salvar"}</span>
            <span className="hidden sm:inline">{isDefault ? "Aplicar no painel" : "Salvar cena"}</span>
            <kbd className="hidden rounded bg-black/15 px-1 font-mono text-meta sm:inline">⌘S</kbd>
          </button>
          {emptyRoda && (
            <span id="apply-hint" className="w-full text-right text-meta text-warn">
              A roda precisa de pelo menos 1 tela
            </span>
          )}
        </div>
        <div className="w-full border-t border-edge pt-2.5">
          <SceneLibraryBar
            names={names}
            editing={editing}
            dirtyNames={dirtyNames}
            active={active}
            schedule={scenes.data?.schedule ?? []}
            onSelect={(n) => {
              setEditing(n);
              setSelected(null);
            }}
            onSaveAs={saveAs}
            onDelete={deleteScene}
            busy={saveScene.isPending || removeScene.isPending}
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,468px)_minmax(0,1fr)]">
        <section aria-label="Prévia" className="min-w-0 lg:sticky lg:top-[136px] lg:self-start">
          <PreviewStage preview={preview} slides={cur.slides} available={ctx.available} />
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          <Presets style={cur.style} onApply={(style) => edit({ style })} />
          <RotationList
            slides={cur.slides}
            onChange={(slides) => edit({ slides })}
            ctx={ctx}
            selected={selected}
            onSelect={(id, i) => {
              setSelected(id);
              if (id) preview.scrubTo(id ?? i);
            }}
            onAdded={(i) => preview.scrubAfterRebuild(cur.slides[i]?.id ?? i)}
          />
          <VisualPanel style={cur.style} onChange={(style) => edit({ style })} />
          <Agenda />
        </div>
      </div>
    </div>
  );
}
