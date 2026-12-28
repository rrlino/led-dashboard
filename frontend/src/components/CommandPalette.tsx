import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { api, errorText } from "../lib/api";
import { ANIMATION_MODES, type AnimationMode } from "../lib/types";
import { TABS, useUI, type TabKey } from "../lib/store";
import { fuzzyScore } from "../lib/fuzzy";
import { copyText, curlPost } from "../lib/curl";

const HISTORY_KEY = "led-dashboard:palette-history:v1";
const HISTORY_MAX = 20;

class UsageError extends Error {}

interface CommandContext {
  setTab: (t: TabKey) => void;
}

interface Command {
  id: string;
  /** First token typed in the palette. */
  name: string;
  /** Arg grammar shown in the list, e.g. "<top> | <bottom>". */
  usage?: string;
  group: "ir para" | "enviar" | "controles";
  /** Old command words still accepted (history, muscle memory). */
  alias?: string[];
  /** Extra fuzzy haystack. */
  keywords: string;
  /** Returns the success toast label (undefined = silent success). */
  run: (args: string, ctx: CommandContext) => Promise<string | void> | string | void;
  /** Empty/omitted = no curl for this command (navigation). */
  curlFor?: (args: string) => string;
}

function matchMode(args: string): AnimationMode {
  if (!args) return "rainbow";
  if ((ANIMATION_MODES as readonly string[]).includes(args)) return args as AnimationMode;
  const scored = ANIMATION_MODES.map((m) => ({ m, s: fuzzyScore(args, m) }))
    .filter((x): x is { m: AnimationMode; s: number } => x.s !== null)
    .sort((a, b) => b.s - a.s);
  if (scored.length === 0) {
    throw new UsageError(`modo desconhecido "${args}" — opções: ${ANIMATION_MODES.join(", ")}`);
  }
  return scored[0].m;
}

function splitKpiWall(args: string): { top: string; bottom: string } {
  const [top = "", bottom = ""] = args.split("|").map((s) => s.trim());
  return { top, bottom };
}

const COMMANDS: Command[] = [
  ...TABS.map(
    (t): Command => ({
      id: `goto:${t.key}`,
      name: "ir",
      alias: ["goto"],
      usage: t.label.toLowerCase(),
      group: "ir para",
      keywords: `ir para aba seção goto ${t.label} ${t.key}`,
      run: (_args, ctx) => {
        ctx.setTab(t.key);
        return `→ ${t.label}`;
      },
      curlFor: () => "",
    }),
  ),
  {
    id: "text",
    name: "texto",
    alias: ["text"],
    usage: "<mensagem>",
    group: "enviar",
    keywords: "texto text mensagem enviar olá",
    run: async (args) => {
      if (!args) throw new UsageError("uso: texto <mensagem>");
      await api.text({ text: args });
      return "Texto enviado ao painel";
    },
    curlFor: (args) => curlPost("/api/v1/text", { text: args }),
  },
  {
    id: "kpi_wall",
    name: "numeros",
    alias: ["kpi_wall"],
    usage: "<em cima> | <embaixo>",
    group: "enviar",
    keywords: "kpi wall kpi_wall dois números numbers",
    run: async (args) => {
      const { top, bottom } = splitKpiWall(args);
      if (!top && !bottom) throw new UsageError("uso: numeros <em cima> | <embaixo>");
      await api.kpiWall({ top, bottom });
      return "Dois números no painel";
    },
    curlFor: (args) => curlPost("/api/v1/kpi_wall", splitKpiWall(args)),
  },
  {
    id: "qr",
    name: "qr",
    usage: "<texto>",
    group: "enviar",
    keywords: "qrcode link url wifi beam",
    run: async (args) => {
      if (!args) throw new UsageError("uso: qr <texto>");
      await api.qr({ text: args });
      return "QR no painel";
    },
    curlFor: (args) => curlPost("/api/v1/qr", { text: args }),
  },
  {
    id: "mode",
    name: "animacao",
    alias: ["mode"],
    usage: "<nome>",
    group: "enviar",
    keywords: `animação animation mode ${ANIMATION_MODES.join(" ")}`,
    run: async (args) => {
      const mode = matchMode(args);
      await api.mode({ mode });
      return `Animação: ${mode}`;
    },
    curlFor: (args) => curlPost("/api/v1/mode", { mode: matchMode(args) }),
  },
  {
    id: "emoji",
    name: "emoji",
    usage: "[emoji]",
    group: "enviar",
    keywords: "carinha party sticker",
    run: async (args) => {
      const emoji = args || "🚀";
      await api.emoji({ emoji });
      return `Emoji ${emoji} no painel`;
    },
    curlFor: (args) => curlPost("/api/v1/emoji", { emoji: args || "🚀" }),
  },
  {
    id: "stop",
    name: "parar",
    alias: ["stop"],
    group: "controles",
    keywords: "parar stop pausa animação",
    run: async () => {
      await api.stop();
      return "Animação parada";
    },
    curlFor: () => curlPost("/api/v1/stop"),
  },
  {
    id: "clear",
    name: "apagar",
    alias: ["clear"],
    group: "controles",
    keywords: "apagar clear limpar preto",
    run: async () => {
      await api.clear();
      return "Painel apagado";
    },
    curlFor: () => curlPost("/api/v1/clear"),
  },
  {
    id: "reset",
    name: "reiniciar",
    alias: ["reset"],
    group: "controles",
    keywords: "reiniciar reset restart pico",
    run: async () => {
      await api.reset();
      return "Pico reiniciado";
    },
    curlFor: () => curlPost("/api/v1/reset"),
  },
  {
    id: "demo",
    name: "demo",
    group: "controles",
    keywords: "demo demonstração",
    run: async () => {
      await api.demo();
      return "Demonstração no painel";
    },
    curlFor: () => curlPost("/api/v1/demo"),
  },
];

function loadHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveHistory(h: string[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
  } catch {
    // localStorage unavailable — history is best-effort.
  }
}

/** Split "cmd arg arg…" into the command word and the raw arg string. */
function splitInput(input: string): { head: string; args: string } {
  const trimmed = input.trim();
  if (!trimmed) return { head: "", args: "" };
  const sp = trimmed.indexOf(" ");
  if (sp === -1) return { head: trimmed, args: "" };
  return { head: trimmed.slice(0, sp), args: trimmed.slice(sp + 1).trim() };
}

/**
 * Ctrl/Cmd+K command palette (blueprint §Command palette). Hand-rolled
 * overlay — no new dependencies. Fuzzy filter, arg grammar after the command
 * word, ↑ history (last 20, localStorage), Esc closes, every executed command
 * toasts with a "copiar curl" action.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [input, setInput] = useState("");
  const [sel, setSel] = useState(0);
  const [history, setHistory] = useState<string[]>(loadHistory);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const histIdx = useRef(-1);
  const setTab = useUI((s) => s.setTab);

  useEffect(() => {
    if (open) {
      setInput("");
      setSel(0);
      histIdx.current = -1;
      // Wait a frame so the motion overlay is mounted before focusing.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const { head, args } = splitInput(input);

  const matches =
    head === ""
      ? COMMANDS
      : COMMANDS.map((c) => {
          const s = fuzzyScore(head, `${c.name} ${c.alias?.join(" ") ?? ""} ${c.keywords}`);
          if (s === null) return null;
          let score = s + (head === c.name || c.alias?.includes(head) ? 30 : 0);
          // "goto kpi" — narrow the section list by the arg.
          if (c.id.startsWith("goto:") && args) {
            const as = fuzzyScore(args, c.usage ?? "");
            if (as === null) return null;
            score += as;
          }
          return { c, score };
        })
          .filter((x): x is { c: Command; score: number } => x !== null)
          .sort((a, b) => b.score - a.score)
          .map((x) => x.c);

  useEffect(() => {
    setSel((s) => Math.min(s, Math.max(matches.length - 1, 0)));
  }, [matches.length]);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-idx="${sel}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const pushHistory = (raw: string) => {
    setHistory((h) => {
      const next = [raw, ...h.filter((x) => x !== raw)].slice(0, HISTORY_MAX);
      saveHistory(next);
      return next;
    });
  };

  const execute = async (cmd: Command, cmdArgs: string) => {
    const raw = input.trim();
    try {
      const label = await cmd.run(cmdArgs, { setTab });
      const curl = cmd.curlFor?.(cmdArgs) ?? "";
      if (label !== undefined) {
        toast.success(label, {
          ...(curl
            ? {
                action: {
                  label: "copiar curl",
                  onClick: () => {
                    void copyText(curl).then((ok) => ok && toast("curl copiado"));
                  },
                },
              }
            : {}),
        });
      }
      if (raw) pushHistory(raw);
      onClose();
    } catch (e) {
      if (e instanceof UsageError) {
        toast.error(e.message);
      } else {
        toast.error("O comando não funcionou", {
          description: errorText(e),
        });
        onClose();
      }
    }
  };

  const runHistory = (raw: string) => {
    const { head: h, args: a } = splitInput(raw);
    const cmd = COMMANDS.find((c) => c.name === h || c.alias?.includes(h));
    if (!cmd) return;
    setInput(raw);
    void execute(cmd, a);
  };

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(s + 1, matches.length - 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (input === "" && history.length > 0) {
        // History navigation on an empty input.
        histIdx.current = Math.min(histIdx.current + 1, history.length - 1);
        setInput(history[histIdx.current] ?? "");
      } else {
        setSel((s) => Math.max(s - 1, 0));
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const cmd = matches[sel];
      if (cmd) void execute(cmd, args);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
        >
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Paleta de comandos"
            className="relative mx-auto mt-[14vh] w-[min(580px,92vw)] overflow-hidden rounded-xl border border-edge bg-surface shadow-2xl"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
          >
            <div className="flex items-center gap-3 border-b border-edge px-4">
              <span className="font-mono text-body text-brand">›</span>
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  histIdx.current = -1;
                  setSel(0);
                }}
                onKeyDown={onInputKey}
                placeholder="digite um comando… (ir, texto, numeros, qr, animacao, emoji, parar, apagar, reiniciar, demo)"
                className="w-full bg-transparent py-3.5 font-mono text-body text-ink placeholder:text-muted focus:outline-none"
                spellCheck={false}
                autoComplete="off"
              />
              <kbd className="rounded border border-edge bg-surface2 px-1.5 py-0.5 font-mono text-meta text-muted">
                esc
              </kbd>
            </div>

            <div ref={listRef} className="max-h-[320px] overflow-y-auto p-1.5">
              {head === "" && history.length > 0 && (
                <>
                  <div className="px-2.5 pb-1 pt-2 t-eyebrow text-muted">
                    recentes
                  </div>
                  {history.map((h) => (
                    <button
                      key={`h:${h}`}
                      type="button"
                      onClick={() => runHistory(h)}
                      className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left font-mono text-meta text-ink hover:bg-surface2"
                    >
                      <span className="text-muted">↺</span>
                      {h}
                    </button>
                  ))}
                  <div className="mx-2.5 my-1.5 h-px bg-edge" />
                </>
              )}

              {matches.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  data-idx={i}
                  onClick={() => void execute(c, args)}
                  onMouseEnter={() => setSel(i)}
                  className={`flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left ${
                    i === sel ? "bg-surface2" : ""
                  }`}
                >
                  <span
                    className={`font-mono text-meta ${i === sel ? "text-brand" : "text-ink"}`}
                  >
                    {c.name}
                  </span>
                  {c.usage && <span className="font-mono text-meta text-muted">{c.usage}</span>}
                  <span className="ml-auto t-eyebrow text-muted">
                    {c.group}
                  </span>
                </button>
              ))}

              {head !== "" && matches.length === 0 && (
                <div className="px-3 py-6 text-center font-mono text-meta text-muted">
                  sem comandos para "{head}"
                </div>
              )}
            </div>

            <div className="flex items-center gap-4 border-t border-edge px-4 py-2 text-meta text-muted">
              <span className="flex items-center gap-1.5">
                <Kbd>↑↓</Kbd> navegar
              </span>
              <span className="flex items-center gap-1.5">
                <Kbd>↵</Kbd> executar
              </span>
              <span className="flex items-center gap-1.5">
                <Kbd>↑</Kbd> histórico
              </span>
              <span className="ml-auto">cada execução oferece ‘copiar curl’</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border border-edge bg-surface2 px-1.5 py-px font-mono text-meta text-muted">
      {children}
    </kbd>
  );
}
