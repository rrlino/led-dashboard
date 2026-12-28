/**
 * THE hero: big live view of the physical panel (GET /api/v1/preview PNG),
 * framed as a device — LED bezel, subtle scanlines, faint brand glow.
 * Frame data comes from usePanelFrame() so the image and the estimated
 * current are always the same fetch. Presentational by design.
 */
export function PreviewPane({ url }: { url: string | null }) {
  return (
    <div className="panel-bezel relative aspect-square w-full select-none">
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden rounded-[10px] bg-black">
        {url ? (
          <img
            src={url}
            alt="Painel LED ao vivo"
            className="pixelated h-full w-full"
            draggable={false}
          />
        ) : (
          <span className="t-meta motion-safe:animate-pulse">
            conectando…
          </span>
        )}
      </div>
      {/* CRT-ish scanlines — very subtle, pointer-transparent */}
      <div className="scanlines pointer-events-none absolute inset-0 rounded-[10px]" />
    </div>
  );
}

/** Server-rendered builder preview (content tabs): black square, LED pixels. */
export function RenderPreview({
  url,
  active = true,
  empty = "digite para ver a prévia",
  alt = "Prévia do painel",
}: {
  url: string | null;
  active?: boolean;
  empty?: string;
  alt?: string;
}) {
  return (
    <div
      className={`flex aspect-square w-full max-w-[420px] items-center justify-center overflow-hidden rounded-lg border border-edge bg-black transition-opacity ${
        active ? "opacity-100" : "opacity-40"
      }`}
    >
      {url ? <img src={url} alt={alt} className="pixelated h-full w-full" /> : <span className="t-meta">{empty}</span>}
    </div>
  );
}
