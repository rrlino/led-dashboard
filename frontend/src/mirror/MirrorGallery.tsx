/**
 * Galeria de QA visual do espelho: todas as fixtures lado a lado, com a
 * timeline reiniciando sozinha para rever herald/strobe sem recarregar.
 */
import { useEffect, useMemo, useState } from "react";
import { LedMirror } from "./LedMirror";
import { mirrorFixtures } from "./__fixtures__";

const LOOP_MS = 15_000;

export function MirrorGallery({ size = 192 }: { size?: number }) {
  const [epoch, setEpoch] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = window.setInterval(() => setEpoch(Date.now() / 1000), LOOP_MS);
    return () => window.clearInterval(id);
  }, []);
  const fixtures = useMemo(() => mirrorFixtures(epoch), [epoch]);

  return (
    <div className="flex flex-wrap gap-6 p-4">
      {fixtures.map((f) => (
        <figure key={f.name} className="flex flex-col items-center gap-2">
          <LedMirror beat={f.beat} size={size} brightness={70} />
          <figcaption className="font-mono text-xs text-muted">{f.name}</figcaption>
        </figure>
      ))}
    </div>
  );
}
