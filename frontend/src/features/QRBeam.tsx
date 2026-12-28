import { useEffect, useMemo, useState } from "react";
import { useSend } from "../hooks/useSend";
import QRCode from "qrcode";
import { api } from "../lib/api";
import { Field, NumberField, inputCls } from "../components/fields";
import { PageHeader, btnSend, seg } from "./ops/ui";

const PRESETS: { label: string; build: (v: string) => string }[] = [
  { label: "URL", build: (v) => (v.match(/^https?:\/\//) ? v : `https://${v}`) },
  { label: "Wi-Fi", build: (v) => {
    // Expects "SSID:password" or just "SSID"
    const [ssid, pass = ""] = v.split(":");
    return `WIFI:T:WPA;S:${ssid};P:${pass};;`;
  } },
  { label: "Texto", build: (v) => v },
  { label: "Telefone", build: (v) => `tel:${v}` },
  { label: "E-mail", build: (v) => `mailto:${v}` },
];

type EC = "L" | "M" | "Q" | "H";

export function QRBeam() {
  const [text, setText] = useState("https://example.org");
  const [preset, setPreset] = useState(0);
  const [ec, setEc] = useState<EC>("M");
  const [duration, setDuration] = useState(20);
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const [lastMeta, setLastMeta] = useState<string | null>(null);

  // Preview client-side (o painel recebe o pipeline server-side module-exact).
  const encoded = useMemo(() => {
    try {
      return PRESETS[preset].build(text);
    } catch {
      return text;
    }
  }, [text, preset]);

  useEffect(() => {
    let cancelled = false;
    if (!encoded.trim()) {
      setPngUrl(null);
      return;
    }
    QRCode.toDataURL(encoded, {
      errorCorrectionLevel: ec,
      margin: 2,
      width: 512,
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setPngUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPngUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [encoded, ec]);

  // 2026-10-12: o envio agora usa /api/v1/qr — o servidor desenha o QR na
    // grade do painel (escala inteira por módulo + quiet-zone + branco
    // calibrado ao orçamento de corrente). O caminho antigo (PNG 512px →
    // /api/v1/image) redimensionava módulos tortos e o cap de corrente
    // esmagava o branco p/ cinza — nunca escaneava.
  const sendMutation = useSend(async () => {
      if (!encoded.trim()) throw new Error("QR vazio");
      // brightness NÃO é enviado: /api/v1/qr calibra o branco ao orçamento
      // de corrente internamente (server fixa brightness=255) — dim extra
      // quebraria o scan. Contrato real: text, ec, duration.
      const res = await api.qr({ text: encoded, ec, duration });
      if (res.qr) {
        setLastMeta(`${res.qr.modules} módulos ×${res.qr.scale} px · margem ${res.qr.quiet} · branco ${res.qr.white}`);
      }
      return res;
    }, { ok: "QR no painel" });

  return (
    <div>
      <PageHeader title="QR" subtitle="Aponte a câmera do celular para o painel — link, Wi-Fi, texto, telefone ou e-mail." />
      <section className="flex flex-col gap-5 rounded-xl border border-edge bg-surface p-4 sm:p-5 lg:flex-row">
        <div className="flex flex-col gap-2">
          <div className="flex h-48 w-48 items-center justify-center overflow-hidden rounded-md border border-edge bg-white">
            {pngUrl ? (
              <img src={pngUrl} alt="Prévia do QR" className="pixelated h-full w-full" />
            ) : (
              <div className="text-meta text-black">digite para ver a prévia</div>
            )}
          </div>
          <div className="t-meta max-w-[12rem]">
            prévia · no painel cada módulo fica exato{lastMeta ? <span className="t-code"> · {lastMeta}</span> : null}
          </div>
        </div>

        <div className="flex flex-1 flex-col gap-4">
          <div role="group" aria-label="Tipo de conteúdo" className="flex flex-wrap gap-1.5">
            {PRESETS.map((p, i) => (
              <button key={p.label} type="button" aria-pressed={preset === i} onClick={() => setPreset(i)} className={seg(preset === i)}>
                {p.label}
              </button>
            ))}
          </div>

          <Field label={preset === 1 ? "Rede[:senha]" : "Conteúdo"} htmlFor="qr-content">
            <textarea
              id="qr-content"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              className={`${inputCls} h-auto py-2 font-mono`}
              placeholder={preset === 0 ? "https://example.org" : preset === 1 ? "MinhaRede:senha123" : "qualquer coisa"}
            />
          </Field>

          <div className="flex flex-wrap items-end gap-5">
            <Field label="Correção de erro" htmlFor="qr-ec">
              <select id="qr-ec" value={ec} onChange={(e) => setEc(e.target.value as EC)} className={`${inputCls} !w-36 font-mono`}>
                <option value="L">L · 7%</option>
                <option value="M">M · 15%</option>
                <option value="Q">Q · 25%</option>
                <option value="H">H · 30%</option>
              </select>
            </Field>
            <NumberField label="Duração" value={duration} onChange={setDuration} min={1} suffix="s" />
          </div>
          <p className="t-meta">Quanto mais curto o conteúdo, maiores e mais fáceis de ler os módulos.</p>

          <div className="t-code break-all text-muted">
            → {encoded.slice(0, 100)}
            {encoded.length > 100 ? "…" : ""}
          </div>

          <button
            type="button"
            onClick={() => sendMutation.send()}
            disabled={!encoded.trim()}
            className={`${btnSend} lg:w-auto lg:px-6`}
            title="Mostra o QR no painel agora"
          >
            {sendMutation.flashing ? "✓ Enviado" : "Enviar QR ao painel"}
          </button>
        </div>
      </section>
    </div>
  );
}
