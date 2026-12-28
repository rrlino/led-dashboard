import { useEffect, useState, type ComponentType } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { TABS, useUI, type TabKey } from "./lib/store";
import { StatusBadge } from "./components/StatusBadge";
import { RailNav } from "./components/RailNav";
import { HeroDock } from "./components/HeroDock";
import { CommandPalette } from "./components/CommandPalette";
import { KpiWallBuilder } from "./features/KpiWallBuilder";
import { DualStatusBuilder } from "./features/DualStatusBuilder";
import { TextSender } from "./features/TextSender";
import { Images } from "./features/Images";
import { PixelArtStudio } from "./features/PixelArtStudio";
import { QRBeam } from "./features/QRBeam";
import { SlideshowBuilder } from "./features/SlideshowBuilder";
import { KpiClock } from "./features/KpiClock";
import { AnimationPicker } from "./features/AnimationPicker";
import { LogFeed } from "./features/LogFeed";
import { History } from "./features/History";
import { Ops } from "./features/Ops";
import { Studio } from "./features/Studio";

const CENTER: Record<TabKey, ComponentType> = {
  ops: Ops,
  studio: Studio,
  kpi_wall: KpiWallBuilder,
  bc_status: DualStatusBuilder,
  text: TextSender,
  image: Images,
  draw: PixelArtStudio,
  qr: QRBeam,
  queue: SlideshowBuilder,
  kpi_clock: KpiClock,
  mode: AnimationPicker,
  logs: LogFeed,
  history: History,
};

const LAYOUT: Partial<Record<TabKey, string>> = {
  ops: "mx-auto w-full max-w-[1560px] p-3 sm:p-5 xl:p-6",
  studio: "mx-auto w-full max-w-[1480px] px-3 pb-6 sm:px-5 xl:px-6",
  history: "mx-auto w-full max-w-5xl p-3 sm:p-6",
  logs: "p-3 sm:p-5",
};

const isTypingTarget = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable
  );
};

/**
 * Mission-control shell: icon rail (1-9) · active view · hero dock (content
 * tabs only — "Agora" carries the live panel in-page). The section lives in
 * ?tab= (deep-link + back), Ctrl/Cmd+K opens the command palette.
 */
export default function App() {
  const tab = useUI((s) => s.tab);
  const setTab = useUI((s) => s.setTab);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (paletteOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      if (/^[1-9]$/.test(e.key)) {
        const item = TABS[Number(e.key) - 1];
        if (item) setTab(item.key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen, setTab]);

  const Active = CENTER[tab];

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex h-screen flex-col overflow-hidden bg-panel">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-edge px-3 sm:gap-4 sm:px-4">
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="h-2.5 w-2.5 rounded-full bg-brand" aria-hidden="true" />
          <span className="hidden text-body font-semibold tracking-tight min-[420px]:inline">LED Central</span>
        </div>
        <div className="h-4 w-px bg-edge" aria-hidden="true" />
        <StatusBadge />
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="ml-auto hidden shrink-0 items-center gap-1.5 rounded-md border border-edge bg-surface2/60 px-2.5 py-1 text-meta text-muted transition-colors hover:border-brand/60 hover:text-ink sm:flex"
          title="Paleta de comandos"
        >
          <span aria-hidden="true">⌘</span>K
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <RailNav />

        <main className="min-w-0 flex-1 overflow-y-auto">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              className={LAYOUT[tab] ?? "mx-auto w-full max-w-3xl p-4 sm:p-6"}
            >
              <Active />
            </motion.div>
          </AnimatePresence>
        </main>

        {tab !== "ops" && tab !== "studio" && <HeroDock />}
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
    </MotionConfig>
  );
}
