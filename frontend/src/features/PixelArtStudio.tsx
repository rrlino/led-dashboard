import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSend } from "../hooks/useSend";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../lib/api";
import { PageHeader, btn, btnSend } from "./ops/ui";

const GRID = 64;

const PALETTE: { name: string; rgb: [number, number, number] }[] = [
  { name: "preto", rgb: [0, 0, 0] },
  { name: "branco", rgb: [255, 255, 255] },
  { name: "vermelho", rgb: [255, 40, 40] },
  { name: "laranja", rgb: [255, 150, 30] },
  { name: "amarelo", rgb: [255, 220, 60] },
  { name: "verde", rgb: [0, 255, 70] },
  { name: "ciano", rgb: [40, 220, 255] },
  { name: "azul", rgb: [50, 100, 255] },
  { name: "roxo", rgb: [180, 70, 255] },
  { name: "rosa", rgb: [255, 120, 200] },
  { name: "cinza", rgb: [110, 110, 120] },
  { name: "marrom", rgb: [120, 70, 30] },
];

const STORAGE_KEY = "led-dashboard:pixel-art";

const STAMP_LABEL: Record<string, string> = {
  heart: "coração",
  star: "estrela",
  invader: "invasor",
  smiley: "carinha",
  skull: "caveira",
  arrow: "seta",
};

type Tool = "brush" | "fill" | "stamp" | "picker";

// Stamps 8×8 — "." = transparent, "#" = cor atual.
const S = (rows: string[]) => rows;
const STAMPS: { name: string; rows: string[] }[] = [
  { name: "heart", rows: S([
    ".##..##.",
    "########",
    "########",
    "########",
    ".######.",
    "..####..",
    "...##...",
    "........",
  ]) },
  { name: "star", rows: S([
    "...##...",
    "...##...",
    ".######.",
    "..####..",
    "..#..#..",
    ".######.",
    "........",
    "........",
  ]) },
  { name: "invader", rows: S([
    "..#....#",
    "...#..#.",
    ".######.",
    "##.##.##",
    "########",
    "#.####.#",
    "#.#..#.#",
    "...##...",
  ]) },
  { name: "smiley", rows: S([
    ".######.",
    "#......#",
    "#.##.##.",
    "#......#",
    "#.####.#",
    "#......#",
    ".######.",
    "........",
  ]) },
  { name: "skull", rows: S([
    ".######.",
    "########",
    "##.##.##",
    "########",
    "..#..#..",
    ".######.",
    "...##...",
    "........",
  ]) },
  { name: "arrow", rows: S([
    "....##..",
    "...####.",
    ".######.",
    "########",
    "...####.",
    "....##..",
    "........",
    "........",
  ]) },
];

interface PixelState {
  // Flat 64*64 array of [r,g,b] triples; null = empty (transparent → black on panel).
  pixels: (string | null)[]; // hex strings, since they're cheap to compare
}

const emptyState = (): PixelState => ({ pixels: new Array(GRID * GRID).fill(null) });

function rgbToHex(rgb: [number, number, number]): string {
  return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
}

function loadInitial(): PixelState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as PixelState;
    if (!Array.isArray(parsed.pixels) || parsed.pixels.length !== GRID * GRID) return emptyState();
    return parsed;
  } catch {
    return emptyState();
  }
}

export function PixelArtStudio() {
  const [state, setState] = useState<PixelState>(loadInitial);
  const [color, setColor] = useState<string>(rgbToHex(PALETTE[6].rgb));
  const [tool, setTool] = useState<Tool>("brush");
  const [isErasing, setIsErasing] = useState(false);
  const [brushSize, setBrushSize] = useState(1);
  const [mirror, setMirror] = useState(false);
  const [stamp, setStamp] = useState<string | null>(null);
  const [brightness, setBrightness] = useState(80);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [artName, setArtName] = useState("");
  const undoStack = useRef<PixelState[]>([]);
  const drawingRef = useRef(false);
  const queryClient = useQueryClient();

  // Auto-save (debounced via effect).
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch {
        // localStorage might be full; ignore.
      }
    }, 400);
    return () => window.clearTimeout(id);
  }, [state]);

  // Whenever pixels change, mark dirty for next preview poll.
  const pushUndo = useCallback((current: PixelState) => {
    undoStack.current.push(current);
    if (undoStack.current.length > 50) undoStack.current.shift();
  }, []);

  const undo = useCallback(() => {
    setState((cur) => {
      const prev = undoStack.current.pop();
      return prev ?? cur;
    });
  }, []);

  const setPixel = (x: number, y: number, hex: string | null) => {
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return;
    setState((cur) => {
      const idx = y * GRID + x;
      if (cur.pixels[idx] === hex) return cur;
      const next = { pixels: cur.pixels.slice() };
      next.pixels[idx] = hex;
      return next;
    });
  };

  // Pincel com tamanho + espelho horizontal (simetria).
  const paintAt = (x: number, y: number, hex: string | null) => {
    const half = Math.floor((brushSize - 1) / 2);
    for (let dy = 0; dy < brushSize; dy++) {
      for (let dx = 0; dx < brushSize; dx++) {
        const px = x - half + dx;
        const py = y - half + dy;
        setPixel(px, py, hex);
        if (mirror) setPixel(GRID - 1 - px, py, hex);
      }
    }
  };

  // Cola um stamp 8×8 centrado no clique.
  const pasteStamp = (x: number, y: number, rows: string[], hex: string) => {
    const ox = x - 4;
    const oy = y - 4;
    rows.forEach((row, sy) => {
      for (let sx = 0; sx < row.length; sx++) {
        if (row[sx] !== "#") continue;
        const px = ox + sx;
        const py = oy + sy;
        setPixel(px, py, hex);
        if (mirror) setPixel(GRID - 1 - px, py, hex);
      }
    });
  };

  const fill = (x: number, y: number, hex: string | null) => {
    setState((cur) => {
      const idx = y * GRID + x;
      const target = cur.pixels[idx];
      if (target === hex) return cur;
      const next = { pixels: cur.pixels.slice() };
      const stack = [[x, y]];
      while (stack.length) {
        const [cx, cy] = stack.pop()!;
        if (cx < 0 || cy < 0 || cx >= GRID || cy >= GRID) continue;
        const ci = cy * GRID + cx;
        if (next.pixels[ci] !== target) continue;
        next.pixels[ci] = hex;
        stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
      }
      return next;
    });
  };

  const handleCell = (x: number, y: number) => {
    if (tool === "picker") {
      const got = state.pixels[y * GRID + x];
      if (got) {
        setColor(got);
        setIsErasing(false);
        setTool("brush");
      }
      return;
    }
    if (tool === "stamp" && stamp) {
      const st = STAMPS.find((s) => s.name === stamp);
      if (st) {
        pushUndo(state);
        pasteStamp(x, y, st.rows, color);
      }
      return;
    }
    const hex = isErasing ? null : color;
    if (tool === "fill") {
      pushUndo(state);
      fill(x, y, hex);
      if (mirror) fill(GRID - 1 - x, y, hex);
    } else {
      paintAt(x, y, hex);
    }
  };

  // Build a PNG from current pixels; returns data URL.
  const buildPng = useCallback((src: PixelState): string => {
    const canvas = document.createElement("canvas");
    canvas.width = GRID;
    canvas.height = GRID;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, GRID, GRID);
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const hex = src.pixels[y * GRID + x];
        if (hex) {
          ctx.fillStyle = hex;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
    return canvas.toDataURL("image/png");
  }, []);

  // Canvas IS the source of truth — render to a data URL directly, no server
  // round-trip needed for preview. Refreshes whenever state changes.
  useEffect(() => {
    setPreviewUrl(buildPng(state));
  }, [buildPng, state]);

  const sendMutation = useSend(async (src: PixelState) => {
      const dataUrl = buildPng(src);
      const base64 = dataUrl.split(",")[1];
      return api.image({ base64, brightness });
    }, { ok: "Desenho enviado ao painel" });

  const onSend = () => sendMutation.send(state);

  // ── Galeria: salvar/reabrir pixel arts no servidor (images/) ──
  const imagesQuery = useQuery({
    queryKey: ["images"],
    queryFn: () => api.images(),
  });

  const slug = (artName.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "art").slice(0, 30);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const dataUrl = buildPng(state);
      const blob = await (await fetch(dataUrl)).blob();
      const form = new FormData();
      form.append("file", blob, `px-${slug}.png`);
      return api.imageUpload(form);
    },
    onSuccess: () => {
      toast.success(`Salvo na galeria como px-${slug}.png`);
      queryClient.invalidateQueries({ queryKey: ["images"] });
    },
    onError: () => toast.error("Não consegui salvar — sem conexão com o painel"),
  });

  const loadMutation = useMutation({
    mutationFn: async (filename: string) => {
      // Busca a PNG da galeria e reamostra exatamente 64×64 (pixel a pixel).
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = api.imageUrl(filename);
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = GRID;
      canvas.height = GRID;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0, GRID, GRID);
      const data = ctx.getImageData(0, 0, GRID, GRID).data;
      const pixels: (string | null)[] = new Array(GRID * GRID).fill(null);
      for (let i = 0; i < GRID * GRID; i++) {
        const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
        if (r + g + b > 24) {
          pixels[i] = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
        }
      }
      return pixels;
    },
    onSuccess: (pixels) => {
      pushUndo(state);
      setState({ pixels });
      toast.success("Aberto no editor");
    },
    onError: () => toast.error("Não consegui abrir a imagem"),
  });

  const onClear = () => {
    pushUndo(state);
    setState(emptyState());
  };

  // Keyboard: Z = undo, E = toggle erase, B = brush, F = fill
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "z" || e.key === "Z") {
        e.preventDefault();
        undo();
      } else if (e.key === "e" || e.key === "E") {
        setIsErasing((v) => !v);
      } else if (e.key === "b" || e.key === "B") {
        setTool("brush");
        setIsErasing(false);
      } else if (e.key === "f" || e.key === "F") {
        setTool("fill");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  const cellSize = useMemo(() => 8, []); // CSS pixels per cell; 64*8 = 512px grid

  return (
    <div>
      <PageHeader
        title="Desenho"
        subtitle="Desenhe pixel a pixel em 64×64 — salva sozinho neste navegador. Atalhos: Z desfazer · B pincel · F balde · E borracha."
      />
      <section className="flex flex-col gap-4 rounded-xl border border-edge bg-surface p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[auto_1fr]">
          <div className="flex flex-col items-start gap-2">
            {/* Live preview (what will actually appear on the panel) */}
            <div className="h-40 w-40 overflow-hidden rounded-md border border-edge bg-black">
              {previewUrl ? (
                <img src={previewUrl} alt="Prévia do painel" className="pixelated h-full w-full" />
              ) : (
                <div className="t-meta flex h-full w-full items-center justify-center">vazio</div>
              )}
            </div>
            <div className="t-meta">prévia no painel</div>
          </div>

          {/* Grid */}
          <div className="overflow-x-auto">
            <div
              className="inline-grid touch-none select-none border border-edge bg-black"
              style={{
                gridTemplateColumns: `repeat(${GRID}, ${cellSize}px)`,
                gridTemplateRows: `repeat(${GRID}, ${cellSize}px)`,
              }}
              onMouseLeave={() => drawingRef.current && (drawingRef.current = false)}
              onMouseUp={() => (drawingRef.current = false)}
            >
              {state.pixels.map((hex, i) => {
                const x = i % GRID;
                const y = Math.floor(i / GRID);
                return (
                  <div
                    key={i}
                    style={{
                      width: cellSize,
                      height: cellSize,
                      background: hex ?? "transparent",
                    }}
                    className="cursor-crosshair"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (tool === "brush") {
                        pushUndo(state);
                        drawingRef.current = true;
                      }
                      handleCell(x, y);
                    }}
                    onMouseEnter={() => {
                      if (drawingRef.current) handleCell(x, y);
                    }}
                  />
                );
              })}
            </div>
          </div>
        </div>

        {/* Palette */}
        <div>
          <div className="t-field mb-1.5">Cor</div>
          <div className="flex flex-wrap gap-1.5">
            {PALETTE.map((p) => (
              <button
                key={p.name}
                type="button"
                title={p.name}
                aria-label={p.name}
                aria-pressed={color === rgbToHex(p.rgb) && !isErasing}
                onClick={() => {
                  setColor(rgbToHex(p.rgb));
                  setIsErasing(false);
                }}
                className={`h-9 w-9 rounded-md transition sm:h-7 sm:w-7 ${
                  color === rgbToHex(p.rgb) && !isErasing
                    ? "ring-2 ring-white ring-offset-2 ring-offset-surface"
                    : "ring-1 ring-edge hover:scale-110"
                }`}
                style={{ background: rgbToHex(p.rgb) }}
              />
            ))}
          </div>
        </div>

        {/* Tools */}
        <div>
          <div className="t-field mb-1.5">Ferramentas</div>
          <div className="flex flex-wrap gap-1.5">
            <ToolBtn active={tool === "brush" && !isErasing} onClick={() => { setTool("brush"); setIsErasing(false); }} title="Pincel (B)">
              pincel
            </ToolBtn>
            <ToolBtn active={tool === "fill"} onClick={() => setTool("fill")} title="Balde: pinta a área toda (F)">
              balde
            </ToolBtn>
            <ToolBtn active={isErasing} onClick={() => setIsErasing((v) => !v)} title="Borracha (E)">
              borracha
            </ToolBtn>
            <ToolBtn active={tool === "picker"} onClick={() => setTool("picker")} title="Conta-gotas: pega a cor de um pixel">
              conta-gotas
            </ToolBtn>
            {[1, 2, 3].map((n) => (
              <ToolBtn key={n} active={brushSize === n} onClick={() => { setBrushSize(n); setTool("brush"); setIsErasing(false); }} title={`Pincel de ${n} px`}>
                <span className="font-mono">{n} px</span>
              </ToolBtn>
            ))}
            <ToolBtn active={mirror} onClick={() => setMirror((v) => !v)} title="Espelha o traço na outra metade">
              ⇄ espelho
            </ToolBtn>
            <ToolBtn onClick={undo} title="Desfaz o último traço (Z)">desfazer</ToolBtn>
            <ToolBtn onClick={onClear} danger title="Apaga o desenho inteiro (dá para desfazer)">
              limpar
            </ToolBtn>
          </div>
        </div>

        {/* Stamps — clica o carimbo, depois o canvas (cola 8×8 na cor atual) */}
        <div>
          <div className="t-field mb-1.5">Carimbos</div>
          <div className="flex flex-wrap gap-1.5">
            {STAMPS.map((st) => (
              <ToolBtn
                key={st.name}
                active={tool === "stamp" && stamp === st.name}
                onClick={() => { setStamp(st.name); setTool("stamp"); setIsErasing(false); }}
                title="Clique no desenho para carimbar (8×8, na cor atual)"
              >
                {STAMP_LABEL[st.name] ?? st.name}
              </ToolBtn>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-edge pt-4">
          <label className="flex items-center gap-2">
            <span className="t-field">Brilho</span>
            <input
              type="range"
              min={10}
              max={255}
              value={brightness}
              onChange={(e) => setBrightness(Number(e.target.value))}
              className="w-28 accent-brand"
            />
            <span className="w-8 font-mono text-meta text-ink">{brightness}</span>
          </label>
        </div>

        <button type="button" onClick={onSend} className={btnSend} title="Mostra o desenho no painel agora">
          {sendMutation.flashing ? "✓ Enviado" : "Enviar ao painel"}
        </button>

        {/* Gallery: save named art + reopen to edit */}
        <div className="flex flex-col gap-2 border-t border-edge pt-4">
          <div className="t-field">Galeria</div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="art-name">
              Nome do desenho
            </label>
            <input
              id="art-name"
              value={artName}
              onChange={(e) => setArtName(e.target.value)}
              placeholder="nome do desenho (ex.: invasor)"
              className="h-10 w-56 rounded-md border border-edge bg-surface2 px-2.5 text-body text-ink placeholder:text-muted sm:h-9"
            />
            <ToolBtn onClick={() => saveMutation.mutate()} active={saveMutation.isPending} title="Salva o desenho na galeria de imagens">
              {saveMutation.isPending ? "Salvando…" : "Salvar na galeria"}
            </ToolBtn>
            <span className="t-meta">
              salva como <span className="t-code">px-{slug}.png</span> · reabre a qualquer hora
            </span>
          </div>
          {imagesQuery.data?.images?.length ? (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {imagesQuery.data.images
                .filter((f: string) => /\.(png|gif|jpg|jpeg|webp)$/i.test(f))
                .map((f: string) => (
                  <button
                    key={f}
                    type="button"
                    title={`Abrir “${f}” no editor (o desenho atual vai para o desfazer)`}
                    aria-label={`Abrir ${f} no editor`}
                    onClick={() => loadMutation.mutate(f)}
                    disabled={loadMutation.isPending}
                    className="shrink-0 overflow-hidden rounded-md border border-edge ring-1 ring-transparent transition hover:border-brand hover:ring-brand/50"
                  >
                    <img src={api.imageUrl(f)} alt="" className="pixelated h-12 w-12 bg-black" />
                  </button>
                ))}
            </div>
          ) : (
            <span className="t-meta">
              {imagesQuery.isLoading ? "carregando galeria…" : "galeria vazia — desenhe e salve"}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}

function ToolBtn({
  active,
  onClick,
  children,
  danger,
  title,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  danger?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`${btn} min-h-[40px] sm:min-h-[32px] ${
        active
          ? "border-brand/60 bg-brand/[0.12] text-ink"
          : danger
            ? "border-edge bg-surface2 text-ink hover:border-danger/60 hover:text-danger"
            : "border-edge bg-surface2 text-ink hover:border-muted"
      }`}
    >
      {children}
    </button>
  );
}
