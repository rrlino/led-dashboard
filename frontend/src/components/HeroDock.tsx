import { useState, type ComponentType, type SVGProps } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorText } from "../lib/api";
import { dur, num1 } from "../lib/format";
import { ANIM_LABEL } from "./pickers";
import type { StatusResponse } from "../lib/types";
import { CURRENT_BUDGET_UNITS, usePanelFrame } from "../hooks/usePanelFrame";
import { useStatus } from "./StatusBadge";
import { LivePanel } from "./LivePanel";
import { QuickSend } from "./QuickSend";
import { curlPost, copyText } from "../lib/curl";
import {
  IconClear,
  IconClipboard,
  IconDemo,
  IconReset,
  IconStop,
} from "./icons";

/**
 * THE right dock — the permanent hero (blueprint principle #1: the preview is
 * never hidden behind a tab). Panel image, live telemetry, estimated current
 * against the 1.47M-unit budget, controls with copy-as-curl, quick send.
 */
export function HeroDock() {
  const frame = usePanelFrame(3_000);
  const { data: status } = useStatus(2_000);

  return (
    <aside className="hidden w-[380px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-edge bg-surface/40 p-5 lg:flex">
      <div className="flex items-center justify-between">
        <h2 className="t-eyebrow text-muted">
          Painel · 64×64
        </h2>
        <span className="t-meta">Interstate 75W</span>
      </div>

      <LivePanel />

      <Telemetry status={status} />

      <CurrentMeter units={frame.currentUnits} />

      <Controls />

      <QuickSend />
    </aside>
  );
}

/** ── Telemetry ─────────────────────────────────────────── */

function Telemetry({ status }: { status: StatusResponse | undefined }) {
  const d = status?.display;
  // uptime_s lives at the response root (server/app.py:1199) — not in the
  // hand-written DisplayStatus type, hence the defensive read.
  const uptimeS = (status as { uptime_s?: number } | undefined)?.uptime_s;

  const chips: { label: string; value: string; tone?: "brand" | "warn" | "danger" }[] = [
    { label: "fps", value: d ? (d.anim_fps ? d.anim_fps.toFixed(0) : "0") : "—" },
    { label: "envios", value: d ? String(d.push_count) : "—" },
    { label: "média", value: d ? `${d.avg_push_ms} ms` : "—" },
    {
      label: "erros",
      value: d ? String(d.error_count) : "—",
      tone: d && d.error_count > 0 ? "danger" : undefined,
    },
    { label: "ligado há", value: uptimeS !== undefined ? dur(uptimeS) : "—" },
    { label: "animação", value: d?.anim_mode ? ANIM_LABEL[d.anim_mode] ?? d.anim_mode : "—" },
    {
      label: "fila",
      value: status ? String(status.queue_size) : "—",
      tone: status && status.queue_size > 0 ? "brand" : undefined,
    },
    {
      label: "estado",
      value: d ? (d.animating ? "animando" : "parado") : "—",
      tone: d?.animating ? "brand" : undefined,
    },
  ];

  return (
    <div className="grid grid-cols-4 gap-1.5">
      {chips.map((c) => (
        <div key={c.label} className="rounded-md border border-edge bg-surface2/60 px-2 py-1.5">
          <div className="t-eyebrow text-muted">{c.label}</div>
          <div
            className={`truncate font-mono text-meta leading-4 ${
              c.tone === "brand"
                ? "text-brand"
                : c.tone === "danger"
                  ? "text-danger"
                  : c.tone === "warn"
                    ? "text-warn"
                    : "text-ink"
            }`}
            title={c.value}
          >
            {c.value}
          </div>
        </div>
      ))}
    </div>
  );
}

/** ── Estimated current ─────────────────────────────────── */

function CurrentMeter({ units }: { units: number | null }) {
  const pct = units === null ? null : Math.min(100, (units / CURRENT_BUDGET_UNITS) * 100);
  const tone =
    pct === null
      ? "bg-muted"
      : pct < 55
        ? "bg-brand"
        : pct < 85
          ? "bg-warn"
          : "bg-danger";

  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="t-eyebrow text-muted">
          corrente estimada
        </span>
        <span className="font-mono text-meta text-ink">
          {pct === null ? "—" : `${num1(pct)}%`}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface2" role="meter"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}
        aria-label="corrente estimada do painel">
        <div
          className={`h-full rounded-full transition-[width] duration-700 ${tone}`}
          style={{ width: pct === null ? 0 : `${Math.max(pct, 1.5)}%` }}
        />
      </div>
      <div className="t-meta mt-1">
        {units === null ? (
          "aguardando o primeiro quadro"
        ) : (
          <span className="font-mono">
            {(units / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} M /{" "}
            {(CURRENT_BUDGET_UNITS / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} M
          </span>
        )}
      </div>
    </div>
  );
}

/** ── Controls ──────────────────────────────────────────── */

interface ControlSpec {
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  hover: string;
  path: string;
  run: () => Promise<unknown>;
  success: string;
  /** What happens — shown as the button title. */
  title: string;
  /** Ask before running (with this text). */
  confirm?: string;
}

const ROUTERS: ControlSpec[] = [
  {
    label: "Parar",
    icon: IconStop,
    hover: "hover:border-warn/60 hover:text-warn",
    path: "/api/v1/stop",
    run: () => api.stop(),
    success: "Animação parada",
    title: "Para a animação atual; o painel fica no último quadro",
  },
  {
    label: "Apagar",
    icon: IconClear,
    hover: "hover:border-warn/60 hover:text-warn",
    path: "/api/v1/clear",
    run: () => api.clear(),
    success: "Painel apagado",
    title: "Apaga o painel (tela preta) até o próximo evento ou envio",
  },
  {
    label: "Reiniciar",
    icon: IconReset,
    hover: "hover:border-warn/60 hover:text-warn",
    path: "/api/v1/reset",
    run: () => api.reset(),
    success: "Pico reiniciado",
    title: "Reinicia o Pico — o painel pisca e volta em segundos",
    confirm: "Reinicia o Pico — o painel pisca e volta em segundos",
  },
  {
    label: "Demo",
    icon: IconDemo,
    hover: "hover:border-brand/60 hover:text-brand",
    path: "/api/v1/demo",
    run: () => api.demo(),
    success: "Demonstração no painel",
    title: "Roda a demonstração de efeitos no painel",
  },
];

function Controls() {
  const [confirming, setConfirming] = useState<ControlSpec | null>(null);
  return (
    <div>
      <div className="t-eyebrow mb-1.5 text-muted">Controles</div>
      <div className="grid grid-cols-4 gap-1.5">
        {ROUTERS.map((t) => (
          <ControlButton key={t.label} spec={t} onAsk={setConfirming} />
        ))}
      </div>
      {confirming && <ConfirmRow spec={confirming} onDone={() => setConfirming(null)} />}
    </div>
  );
}

function useControl(spec: ControlSpec) {
  return useMutation({
    mutationFn: spec.run,
    onSuccess: () => toast.success(spec.success),
    onError: (e) => toast.error(`${spec.label}: não funcionou`, { description: errorText(e) }),
  });
}

function ConfirmRow({ spec, onDone }: { spec: ControlSpec; onDone: () => void }) {
  const m = useControl(spec);
  return (
    <div role="alertdialog" aria-label={`Confirmar ${spec.label}`} className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-warn/40 bg-warn/[0.06] p-2">
      <span className="min-w-0 flex-1 text-meta text-warn">{spec.confirm}</span>
      <button
        type="button"
        autoFocus
        onClick={() => {
          m.mutate();
          onDone();
        }}
        className="min-h-[32px] rounded-md border border-warn/50 bg-warn/15 px-2.5 text-meta font-medium text-warn hover:bg-warn/25"
      >
        {spec.label}
      </button>
      <button type="button" onClick={onDone} className="min-h-[32px] rounded-md px-2.5 text-meta text-muted hover:text-ink">
        Cancelar
      </button>
    </div>
  );
}

function ControlButton({ spec, onAsk }: { spec: ControlSpec; onAsk: (s: ControlSpec) => void }) {
  const Icon = spec.icon;
  const m = useControl(spec);

  const onCopyCurl = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await copyText(curlPost(spec.path));
    if (ok) toast("curl copiado");
  };

  return (
    <div className="group relative">
      <button
        type="button"
        onClick={() => (spec.confirm ? onAsk(spec) : m.mutate())}
        disabled={m.isPending}
        title={spec.title}
        className={`flex w-full flex-col items-center gap-1.5 rounded-md border border-edge bg-surface2/60 py-2.5 text-muted transition-colors disabled:opacity-50 ${spec.hover}`}
      >
        <Icon className="h-4 w-4" />
        <span className="text-meta font-medium">{spec.label}</span>
      </button>
      <button
        type="button"
        onClick={onCopyCurl}
        title="Copiar como curl"
        aria-label={`Copiar curl de ${spec.label}`}
        className="absolute -right-1 -top-1 rounded border border-edge bg-surface p-1 text-muted opacity-0 transition-opacity hover:text-brand focus-visible:opacity-100 group-hover:opacity-100"
      >
        <IconClipboard className="h-3 w-3" />
      </button>
    </div>
  );
}
