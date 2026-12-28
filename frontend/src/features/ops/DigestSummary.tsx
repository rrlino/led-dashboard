import { secs } from "../../lib/format";
import { useServerNow } from "../../hooks/useTicker";
import { useUI } from "../../lib/store";
import type { DigestBlock } from "../../lib/types";
import { IconPalette } from "../../components/icons";
import { BgThumb } from "../studio/VisualPanel";
import { slideColor, slideLabel } from "../studio/RotationList";
import { bgLabel, rgbCss, sceneFromServer, transitionLabel } from "../studio/model";
import { Card, btnNeutral } from "./ui";

/** Compact read-out of the resting rotation; editing lives in the Estúdio. */
export function DigestSummary({ digest }: { digest: DigestBlock }) {
  const setTab = useUI((s) => s.setTab);
  const now = useServerNow();
  const scene = sceneFromServer(digest);
  const stale = (digest?.available ?? []).filter(
    (m) => scene.slides.some((s) => s.kind === "metric" && s.metric === m.metric) && (m.stale || !m.ts || now - m.ts > scene.max_age_h! * 3600),
  );

  const visible = (digest?.available ?? []).filter((m) =>
    !stale.includes(m) && scene.slides.some((s) => s.kind === "metric" && s.metric === m.metric),
  );

  return (
    <Card
      id="digest"
      title="Repouso"
      aside={
        <button type="button" className={btnNeutral} onClick={() => setTab("studio")}>
          <IconPalette className="h-3.5 w-3.5" /> Abrir no Estúdio
        </button>
      }
    >
      <div className="flex gap-3">
        <div className="w-[72px] shrink-0">
          {scene.style.bg ? (
            <BgThumb layer={scene.style.bg} />
          ) : (
            <div className="flex aspect-square items-center justify-center rounded-md border border-edge bg-black text-meta text-muted">
              sem fundo
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {visible.map((m) => (
            <div key={m.metric} className="mb-2 text-sm text-ink">
              {m.label} <strong className="font-mono">{m.display}</strong>
            </div>
          ))}
          <ol className="flex flex-wrap gap-1.5" aria-label="Ordem da roda">
            {scene.slides.map((s, i) => (
              <li
                key={s.id}
                className="flex items-center gap-1.5 rounded-md border border-edge bg-surface2/60 px-2 py-0.5 text-meta text-ink"
              >
                <span className="font-mono text-meta text-muted">{i + 1}</span>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: rgbCss(slideColor(s)) }} aria-hidden="true" />
                {slideLabel(s, digest?.available)}
              </li>
            ))}
          </ol>
          <div className="mt-2 text-meta text-muted">
            fundo {bgLabel(scene.style.bg).toLowerCase()} · {transitionLabel(scene.style.transition).toLowerCase()} ·{" "}
            {secs(scene.style.slot_ms)} por tela
          </div>
          {stale.length > 0 && (
            <div className="mt-1 text-meta text-warn">
              {stale.map((m) => m.label).join(", ")} sem atualização recente, fora da rotação.
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
