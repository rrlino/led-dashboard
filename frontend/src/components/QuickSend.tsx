import { useEffect, useState } from "react";
import { useSend } from "../hooks/useSend";
import { api } from "../lib/api";
import { ANIMATION_MODES, type AnimationMode, type KpiWallRequest, type ModeRequest, type TextRequest } from "../lib/types";
import { ANIM_LABEL } from "./pickers";
import { inputCls } from "./fields";
import { btnNeutral, seg } from "../features/ops/ui";

/**
 * Persistent (localStorage) tiles for one-tap sends.
 *
 * Each tile carries a payload tagged with the endpoint to hit. Default tiles
 * ship with the dashboard so the sidebar is useful on first visit; the user
 * can add/remove their own.
 */

export interface QuickTile {
  id: string;
  label: string;
  emoji?: string;
  // Exactly one of these payload kinds is set.
  text?: Partial<TextRequest> & { text: string };
  kpi_wall?: Partial<KpiWallRequest> & { top: string; bottom: string };
  mode?: Partial<ModeRequest> & { mode: AnimationMode };
  emoji_payload?: { emoji: string };
}

const STORAGE_KEY = "led-dashboard:quick-tiles";

const DEFAULT_TILES: QuickTile[] = [
  { id: "def-party", label: "PARTY", emoji: "🎉", text: { text: "PARTY", color: [255, 255, 255], bg_mode: "sparkle" } },
  { id: "def-love", label: "I LOVE U", emoji: "💖", text: { text: "I LOVE U", color: [255, 180, 200], bg_mode: "heartbeat" } },
  { id: "def-matrix", label: "WAKE UP", emoji: "💀", text: { text: "WAKE UP", color: [255, 255, 255], bg_mode: "matrix" } },
  { id: "def-fire", label: "Fogo", emoji: "🔥", mode: { mode: "fire" } },
  { id: "def-rainbow", label: "Arco-íris", emoji: "🌈", mode: { mode: "rainbow" } },
  { id: "def-goal", label: "GOAL!", emoji: "🎯", text: { text: "GOAL!", color: [255, 220, 80], bg_mode: "diagonal_stripes" } },
];

function loadTiles(): QuickTile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_TILES;
    const parsed = JSON.parse(raw) as QuickTile[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_TILES;
    // Old default labels were English — translate them in place.
    const RENAME: Record<string, string> = { Fire: "Fogo", Rainbow: "Arco-íris" };
    return parsed.map((t) => (t.id.startsWith("def-") && RENAME[t.label] ? { ...t, label: RENAME[t.label] } : t));
  } catch {
    return DEFAULT_TILES;
  }
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export function QuickSend() {
  const [tiles, setTiles] = useState<QuickTile[]>(loadTiles);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tiles));
    } catch {
      // localStorage full or unavailable; ignore.
    }
  }, [tiles]);

  const send = useSend(async (t: QuickTile) => {
      if (t.text) return api.text(t.text as TextRequest);
      if (t.kpi_wall) return api.kpiWall(t.kpi_wall as KpiWallRequest);
      if (t.mode) return api.mode(t.mode as ModeRequest);
      if (t.emoji_payload) return api.emoji(t.emoji_payload);
      throw new Error("atalho vazio");
    }, { ok: (t) => `Enviado: ${t.label}` });

  const removeTile = (id: string) => setTiles((cur) => cur.filter((t) => t.id !== id));

  const addTile = (t: QuickTile) => {
    setTiles((cur) => [...cur, { ...t, id: uid() }]);
  };

  return (
    <div className="mt-5 border-t border-edge pt-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="t-eyebrow text-muted">Envio rápido</h3>
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          aria-pressed={editing}
          className="min-h-[32px] rounded px-2 text-meta text-muted hover:text-ink"
          title={editing ? "Terminar de editar os atalhos" : "Adicionar ou remover atalhos"}
        >
          {editing ? "pronto" : "editar"}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {tiles.map((t) => (
          <div key={t.id} className="group relative">
            <button
              type="button"
              onClick={() => !editing && send.send(t)}
              className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-md border border-edge bg-surface2 px-1 transition hover:border-brand/60"
              title={editing ? t.label : `Enviar “${t.label}” ao painel`}
            >
              <span className="text-label leading-none">{t.emoji ?? "•"}</span>
              <span className="w-full truncate text-center text-meta font-medium">{t.label}</span>
            </button>
            {editing && (
              <button
                type="button"
                onClick={() => removeTile(t.id)}
                className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full bg-danger text-body text-white sm:-right-1.5 sm:-top-1.5 sm:h-6 sm:w-6"
                aria-label={`Remover atalho ${t.label}`}
                title={`Remover atalho ${t.label}`}
              >
                ×
              </button>
            )}
          </div>
        ))}
      </div>

      {editing && (
        <div className="mt-3 space-y-2 border-t border-edge pt-3">
          <div className="t-field">Novo atalho</div>
          <TileEditor onSave={addTile} />
        </div>
      )}
    </div>
  );
}

const KIND_LABEL = { text: "Texto", kpi_wall: "Dois números", mode: "Animação", emoji: "Emoji" } as const;

function TileEditor({ onSave }: { onSave: (t: QuickTile) => void }) {
  const [label, setLabel] = useState("");
  const [emoji, setEmoji] = useState("✨");
  const [kind, setKind] = useState<"text" | "kpi_wall" | "mode" | "emoji">("text");
  const [text, setText] = useState("");
  const [mode, setMode] = useState<AnimationMode>("rainbow");
  const [top, setTop] = useState("");
  const [bottom, setBottom] = useState("");

  const save = () => {
    if (!label.trim()) return;
    const t: QuickTile = { id: "", label: label.trim(), emoji: emoji || undefined };
    if (kind === "text") t.text = { text: text || label };
    else if (kind === "kpi_wall") t.kpi_wall = { top: top || "100", bottom: bottom || "R$ 18K" };
    else if (kind === "mode") t.mode = { mode };
    else t.emoji_payload = { emoji: emoji || "✨" };
    onSave(t);
    setLabel("");
    setText("");
    setTop("");
    setBottom("");
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input
          value={emoji}
          onChange={(e) => setEmoji(e.target.value)}
          aria-label="Emoji"
          className={`${inputCls} !w-14 text-center`}
          maxLength={2}
        />
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Nome" aria-label="Nome" className={inputCls} />
      </div>
      <div role="group" aria-label="Tipo" className="flex flex-wrap gap-1">
        {(["text", "kpi_wall", "mode", "emoji"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={seg(kind === k)}>
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {kind === "text" ? (
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="texto a enviar (se vazio, usa o nome)"
          aria-label="Texto"
          className={inputCls}
        />
      ) : kind === "kpi_wall" ? (
        <div className="flex gap-1.5">
          <input value={top} onChange={(e) => setTop(e.target.value)} placeholder="em cima (100)" aria-label="Linha de cima" className={`${inputCls} font-mono`} />
          <input value={bottom} onChange={(e) => setBottom(e.target.value)} placeholder="embaixo (R$ 18K)" aria-label="Linha de baixo" className={`${inputCls} font-mono`} />
        </div>
      ) : kind === "emoji" ? (
        <div className="t-meta">envia o emoji do campo acima direto para o painel</div>
      ) : (
        <select value={mode} onChange={(e) => setMode(e.target.value as AnimationMode)} aria-label="Animação" className={inputCls}>
          {ANIMATION_MODES.map((m) => (
            <option key={m} value={m}>
              {ANIM_LABEL[m]}
            </option>
          ))}
        </select>
      )}
      <button type="button" onClick={save} className={`${btnNeutral} min-h-[40px] w-full sm:min-h-[32px]`}>
        Adicionar atalho
      </button>
    </div>
  );
}
