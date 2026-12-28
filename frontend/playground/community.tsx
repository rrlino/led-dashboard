import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, Check, Copy, Plus, X } from "lucide-react";
import { Framebuffer } from "../src/mirror/firmware";
import { paint, screen } from "./scenes";
import { decodeScene } from "./share";
import { submission, validName, type Entry } from "./submission";
import examples from "./examples.json";
import "./community.css";

const labels = {
  en: {
    gallery: "Community gallery",
    add: "Submit my scene",
    intro: "Open a scene in a new tab and make it yours.",
    all: "All",
    scenes: "Scenes",
    text: "Text",
    draw: "Drawings",
    photo: "Images",
    start: "Example",
    use: "Use scene",
    more: "Show more",
    back: "Back to simulator",
    unavailable: "Community scenes couldn’t load. Showing examples only.",
    choose: "Choose an image in the simulator before submitting.",
    explain:
      "You’ll open a public GitHub issue. Submit it there with your GitHub account. After review, your scene and username will appear here.",
    name: "Scene name",
    hint: "Start with a letter or number. Up to 40 characters.",
    consent: "I can share this work under the MIT license and let others reuse it.",
    next: "Continue to GitHub",
    close: "Close",
    copy: "Copy description",
    copied: "Copied!",
    manual: "Select the description and copy it manually.",
    long: "This scene is too long to prefill. Copy the description below and paste it into the GitHub issue before submitting.",
    invalid: "Use letters, numbers, spaces or simple punctuation.",
  },
  pt: {
    gallery: "Galeria da comunidade",
    add: "Enviar minha cena",
    intro: "Abra uma cena em outra aba e faça a sua versão.",
    all: "Tudo",
    scenes: "Cenas",
    text: "Texto",
    draw: "Desenhos",
    photo: "Imagens",
    start: "Exemplo",
    use: "Usar cena",
    more: "Mostrar mais",
    back: "Voltar ao simulador",
    unavailable: "Não foi possível carregar as cenas da comunidade. Exibindo só os exemplos.",
    choose: "Escolha uma imagem no simulador antes de enviar.",
    explain:
      "Você vai abrir uma issue pública no GitHub. Confirme o envio lá com sua conta. Após a revisão, sua cena e seu usuário aparecem aqui.",
    name: "Nome da cena",
    hint: "Comece com uma letra ou número. Até 40 caracteres.",
    consent: "Posso compartilhar esta criação sob a licença MIT e permitir que outras pessoas a reutilizem.",
    next: "Continuar no GitHub",
    close: "Fechar",
    copy: "Copiar descrição",
    copied: "Copiado!",
    manual: "Selecione a descrição e copie manualmente.",
    long: "Esta cena é longa demais para preencher a issue automaticamente. Copie a descrição abaixo e cole no GitHub antes de enviar.",
    invalid: "Use letras, números, espaços ou pontuação simples.",
  },
};
type Lang = keyof typeof labels;
const filters = ["all", "draw", "text", "photo", "scenes"] as const;

function Preview({ hash }: { hash: string }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    decodeScene(hash)
      .then(({ content, brightness, speed }) => {
        if (cancelled || !ref.current) return;
        const canvas = ref.current;
        const led = screen(canvas, 384);
        const frame = new Framebuffer();
        const draw = (ms: number) => {
          paint(frame, content, ms, Date.now());
          led.show(frame);
        };
        canvas.style.filter = "brightness(" + brightness / 90 + ")";
        draw(content.kind === "text" ? 900 : 2750);
        if (
          (content.kind === "text" || content.kind === "scenes") &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
          const link = canvas.closest("a");
          if (!link) return;
          let timer = 0;
          function start() {
            stop();
            const start = performance.now();
            timer = window.setInterval(() => draw(900 + (performance.now() - start) * speed), 80);
          }
          function stop() {
            clearInterval(timer);
          }
          link.addEventListener("mouseenter", start);
          link.addEventListener("mouseleave", stop);
          cleanup = () => {
            stop();
            link.removeEventListener("mouseenter", start);
            link.removeEventListener("mouseleave", stop);
          };
        }
      })
      .catch(() => {
        if (ref.current) ref.current.hidden = true;
      });
    let cleanup = () => {};
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [hash]);
  return <canvas aria-hidden="true" ref={ref} />;
}

export function Community({
  lang,
  submit,
  disabled,
  hidden,
}: {
  lang: Lang;
  submit: () => void;
  disabled: boolean;
  hidden: boolean;
}) {
  const t = labels[lang];
  const [entries, setEntries] = useState<Entry[]>([]);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<(typeof filters)[number]>("all");
  const [count, setCount] = useState(12);
  useEffect(() => {
    if (location.hash === "#gallery") document.getElementById("gallery")?.scrollIntoView();
    const controller = new AbortController();
    fetch("./community.json", { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: Entry[] = await r.json();
        if (!Array.isArray(data)) throw Error();
        setEntries(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);
  const cards = [
    ...entries,
    ...examples.map((e, i) => ({ issue: -i - 1, name: e[lang], hash: e.hash, author: "" })),
  ];
  const list = cards.filter((e) => filter === "all" || e.hash.split(".", 6)[4] === filter);
  return (
    <section id="gallery" aria-labelledby="gallery-title" hidden={hidden}>
      <div className="community-heading">
        <div>
          <h2 id="gallery-title">{t.gallery}</h2>
          <p>{t.intro}</p>
        </div>
        <button className="submit-scene" disabled={disabled} onClick={submit}>
          <Plus />
          {t.add}
        </button>
      </div>
      {disabled && <p>{t.choose}</p>}
      {failed && <p role="status">{t.unavailable}</p>}
      <div className="filters">
        {filters.map((f) => (
          <button
            key={f}
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
              setCount(12);
            }}
          >
            {t[f]}
          </button>
        ))}
      </div>
      <div className="scene-grid">
        {list.slice(0, count).map((entry) => (
          <a key={entry.issue} target="_blank" rel="noopener noreferrer" href={"?lang=" + lang + entry.hash}>
            <div className="preview">
              <Preview hash={entry.hash} />
            </div>
            <div className="card-caption">
              <div>
                <strong>{entry.name}</strong>
                <span>{entry.author ? "@" + entry.author : t.start}</span>
              </div>
              <span className="use-scene">
                {t.use}
                <ArrowUpRight />
              </span>
            </div>
          </a>
        ))}
      </div>
      <div className="community-bottom">
        {count < list.length && <button onClick={() => setCount(count + 12)}>{t.more}</button>}
        <a href="#simulator">
          {t.back}
          <ArrowUp />
        </a>
      </div>
    </section>
  );
}

export function SubmitScene({ lang, hash, close }: { lang: Lang; hash: string; close: () => void }) {
  const t = labels[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState("");
  const [consent, setConsent] = useState(false);
  const [feedback, setFeedback] = useState("");
  const name = title.trim();
  const valid = validName(name);
  const draft = submission(name, hash);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(draft.body);
      setFeedback(t.copied);
    } catch {
      area.current?.select();
      setFeedback(t.manual);
    }
  }
  return (
    <dialog
      ref={dialog}
      onClose={close}
      aria-labelledby="submit-title"
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="share-content submission">
        <div className="row">
          <h2 id="submit-title">{t.add}</h2>
          <button className="icon" aria-label={t.close} onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <div className="submission-preview">
          <Preview hash={hash} />
          <p>{t.explain}</p>
        </div>
        <label>
          {t.name}
          <input
            type="text"
            maxLength={40}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setFeedback("");
            }}
          />
        </label>
        <small>{name && !valid ? t.invalid : t.hint}</small>
        <label className="permission">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} />
          {t.consent}
        </label>
        {valid && draft.needsPaste && (
          <>
            <p>{t.long}</p>
            <textarea
              ref={area}
              readOnly
              aria-label={t.copy}
              value={draft.body}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button className="copy-description" onClick={copy}>
              {feedback === t.copied ? <Check /> : <Copy />}
              {t.copy}
            </button>
            <span role="status">{feedback}</span>
          </>
        )}
        <a
          className="submit-scene"
          aria-disabled={!valid || !consent}
          href={valid && consent ? draft.href : undefined}
          target="_blank"
          rel="noreferrer"
        >
          {t.next}
          <ArrowUpRight />
        </a>
      </div>
    </dialog>
  );
}
