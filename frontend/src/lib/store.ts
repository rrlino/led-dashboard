import { create } from "zustand";

export type TabKey =
  | "ops"
  | "studio"
  | "history"
  | "logs"
  | "kpi_wall"
  | "bc_status"
  | "text"
  | "image"
  | "draw"
  | "qr"
  | "queue"
  | "kpi_clock"
  | "mode";

export type TabSection = "operacao" | "conteudo";

export interface TabSpec {
  key: TabKey;
  label: string;
  section: TabSection;
}

/**
 * Order = rail order = hotkey order (1-9). Operations first: the operator's
 * home is "Agora" (key 1); content builders come after the divider.
 */
export const TABS: TabSpec[] = [
  { key: "ops", label: "Agora", section: "operacao" },
  { key: "studio", label: "Estúdio", section: "operacao" },
  { key: "history", label: "Histórico", section: "operacao" },
  { key: "logs", label: "Logs", section: "operacao" },
  { key: "kpi_wall", label: "KPI", section: "conteudo" },
  { key: "bc_status", label: "Duplo", section: "conteudo" },
  { key: "text", label: "Texto", section: "conteudo" },
  { key: "image", label: "Imagem", section: "conteudo" },
  { key: "draw", label: "Desenho", section: "conteudo" },
  { key: "qr", label: "QR", section: "conteudo" },
  { key: "queue", label: "Sequência", section: "conteudo" },
  { key: "kpi_clock", label: "Relógio", section: "conteudo" },
  { key: "mode", label: "Modos", section: "conteudo" },
];

export const SECTION_LABEL: Record<TabSection, string> = {
  operacao: "Operação",
  conteudo: "Conteúdo",
};

const TAB_KEYS = TABS.map((t) => t.key) as string[];
export const DEFAULT_TAB: TabKey = "ops";

/** Old deep links that moved. ?tab=events used to be the wrapper view. */
const REDIRECTS: Record<string, TabKey> = { events: "ops" };

/**
 * URL routing: the active section lives in ?tab=<key> (query param — no new
 * router dependency). Deep links work on first load, setTab pushes history so
 * back/forward navigate sections, and popstate keeps the store in sync.
 */
function tabFromLocation(): TabKey {
  const q = new URLSearchParams(window.location.search).get("tab");
  if (q && REDIRECTS[q]) {
    writeUrl(REDIRECTS[q], true);
    return REDIRECTS[q];
  }
  return q && TAB_KEYS.includes(q) ? (q as TabKey) : DEFAULT_TAB;
}

function writeUrl(tab: TabKey, replace: boolean) {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  try {
    if (replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  } catch {
    // file:// or sandboxed contexts can reject history writes — tab still works.
  }
}

interface UIState {
  tab: TabKey;
  setTab: (t: TabKey) => void;
  syncFromUrl: () => void;
}

export const useUI = create<UIState>((set) => ({
  tab: tabFromLocation(),
  setTab: (tab) => {
    writeUrl(tab, false);
    set({ tab });
  },
  syncFromUrl: () => set({ tab: tabFromLocation() }),
}));

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => useUI.getState().syncFromUrl());
}
