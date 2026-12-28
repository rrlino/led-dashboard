import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useOps } from "../hooks/useOps";
import { useUI } from "../lib/store";
import { STATE_META } from "../features/ops/meta";

export function useStatus(intervalMs = 3_000) {
  return useQuery({
    queryKey: ["status"],
    queryFn: () => api.status(),
    refetchInterval: intervalMs,
  });
}

export function StatusBadge() {
  const { data, isError } = useOps();
  const setTab = useUI((s) => s.setTab);

  if (!data) {
    return (
      <div className="text-meta text-muted">{isError ? "sem conexão" : "conectando…"}</div>
    );
  }

  const st = STATE_META[data.state] ?? STATE_META.DIGEST;
  const open = data.incidents.filter((i) => i.status !== "resolved");
  const critical = open.some((i) => i.status === "open" && i.severity === "critical");
  return (
    <button
      type="button"
      onClick={() => setTab("ops")}
      className="flex min-w-0 items-center gap-2.5 rounded-md px-1.5 py-1 text-meta hover:bg-surface2/60 sm:gap-3"
      title="Abrir Agora"
    >
      <span className="flex items-center gap-1.5">
        <span className={`h-2 w-2 shrink-0 rounded-full ${st.dot}`} aria-hidden="true" />
        <span className={`truncate font-medium ${st.text}`}>{st.label}</span>
      </span>

      {open.length > 0 ? (
        <span
          className={`whitespace-nowrap rounded-full px-2 py-px text-meta font-semibold ${
            critical ? "bg-danger text-black" : "bg-warn/15 text-warn"
          }`}
        >
          {open.length} {open.length === 1 ? "incidente" : "incidentes"}
        </span>
      ) : (
        <span className="hidden whitespace-nowrap text-muted sm:inline">sem incidentes</span>
      )}

    </button>
  );
}
