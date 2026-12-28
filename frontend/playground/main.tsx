import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  Gauge,
  Globe2,
  Image as Photo,
  Images,
  LayoutGrid,
  Maximize,
  Minimize,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Share2,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@fontsource/jetbrains-mono/500.css";
import { Framebuffer } from "../src/mirror/firmware";
import { paint, screen } from "./scenes";
import { motions, scenes, type Content, type Scene, type Motion } from "./model";
import { decodeScene, encodeScene, type SharedScene } from "./share";
import { Community, SubmitScene } from "./community";
import { project } from "./submission";
import mark from "./mark.svg";
import "./style.css";

const repo = "https://github.com/" + project;
const modes = ["scenes", "text", "draw", "photo"] as const;
const icons = [Images, Type, Pencil, Photo];
const colors = ["#ff5429", "#ffba28", "#59e384", "#0fd5ef", "#5484ff", "#b171ff", "#ff62b2", "#ffffff"];
const languages = {
  en: {
    gallery: "Gallery",
    submit: "Submit to gallery",
    share: "Share",
    shareTitle: "Share scene",
    shareNote: "Anyone with the link can open, edit and share their own copy.",
    photoNote: "The link includes only the 64 × 64 pixels on the panel. Your original file stays here.",
    longLink: "Some apps may cut off long links. If that happens, send the PNG instead.",
    copy: "Copy link",
    copied: "Link copied!",
    manual: "Select the link and copy it manually.",
    send: "Share via…",
    dismiss: "Close",
    invalid: "This scene link is incomplete or invalid. Try copying the full link again.",
    shareError: "Couldn’t create the link. Try a newer browser or download the PNG.",
    docs: "Guide",
    title: "LED Playground",
    subtitle: "Try a scene or make your own on a 64 × 64 LED matrix.",
    scenes: "Scenes",
    text: "Text",
    draw: "Draw",
    photo: "Image",
    sunset: "Sunset",
    orbit: "Orbit",
    matrix: "Matrix",
    clock: "Clock",
    fire: "Fire",
    rainbow: "Rainbow",
    brightness: "Brightness",
    speed: "Speed",
    glow: "LED glow",
    settings: "Display",
    reset: "Reset controls",
    save: "Download 64 × 64 PNG",
    expand: "Expand panel",
    close: "Exit expanded view",
    play: "Play",
    pause: "Pause",
    prev: "Previous scene",
    next: "Next scene",
    message: "Your message",
    animation: "Animation",
    color: "Color",
    scroll: "Scroll",
    bounce: "Bounce",
    wave: "Rainbow wave",
    zoom: "Zoom",
    crop: "Fill panel",
    fit: "Fit image",
    upload: "Choose an image",
    local: "Sharing includes only the 64 × 64 preview.",
    change: "Change image",
    drop: "or drop a PNG, JPEG or WebP here",
    error: "Choose a PNG, JPEG or WebP of up to 10 MB.",
    erase: "Eraser",
    clear: "Clear",
    undo: "Undo",
    tip: "Draw on the panel. Each square lights up 4 × 4 LEDs.",
    brush: "Brush",
    guide: "Set up a real panel",
    live: "Live",
    paused: "Paused",
    empty: "Choose an image to preview",
    hint: "Up to 10 characters for this effect.",
    project: "Open source under MIT",
    language: "Mudar para português",
  },
  pt: {
    gallery: "Galeria",
    submit: "Enviar à galeria",
    share: "Compartilhar",
    shareTitle: "Compartilhar cena",
    shareNote: "Quem tiver o link pode abrir, editar e compartilhar a própria cópia.",
    photoNote: "O link inclui só os 64 × 64 pixels do painel. O arquivo original fica aqui.",
    longLink: "Alguns apps cortam links longos. Se isso acontecer, envie o PNG.",
    copy: "Copiar link",
    copied: "Link copiado!",
    manual: "Selecione o link e copie manualmente.",
    send: "Enviar por…",
    dismiss: "Fechar",
    invalid: "Link de cena incompleto ou inválido. Tente copiar o link inteiro de novo.",
    shareError: "Não deu para criar o link. Tente um navegador mais recente ou baixe o PNG.",
    docs: "Guia",
    title: "Simulador LED",
    subtitle: "Escolha uma cena ou crie a sua em 64 × 64 LEDs.",
    scenes: "Cenas",
    text: "Texto",
    draw: "Desenho",
    photo: "Imagem",
    sunset: "Pôr do sol",
    orbit: "Órbita",
    matrix: "Matrix",
    clock: "Relógio",
    fire: "Fogo",
    rainbow: "Arco-íris",
    brightness: "Brilho",
    speed: "Velocidade",
    glow: "Luz difusa",
    settings: "Tela",
    reset: "Restaurar controles",
    save: "Baixar PNG de 64 × 64",
    expand: "Ampliar painel",
    close: "Sair da tela ampliada",
    play: "Reproduzir",
    pause: "Pausar",
    prev: "Cena anterior",
    next: "Próxima cena",
    message: "Mensagem",
    animation: "Animação",
    color: "Cor",
    scroll: "Rolagem",
    bounce: "Pulo",
    wave: "Onda colorida",
    zoom: "Zoom",
    crop: "Preencher",
    fit: "Ajustar",
    upload: "Escolher imagem",
    local: "Ao compartilhar, só a prévia de 64 × 64 vai no link.",
    change: "Trocar imagem",
    drop: "ou solte um PNG, JPEG ou WebP aqui",
    error: "Escolha um PNG, JPEG ou WebP de até 10 MB.",
    erase: "Borracha",
    clear: "Limpar",
    undo: "Desfazer",
    tip: "Desenhe no painel. Cada bloco acende 4 × 4 LEDs.",
    brush: "Pincel",
    guide: "Montar um painel físico",
    live: "Ao vivo",
    paused: "Pausado",
    empty: "Escolha uma imagem",
    hint: "Até 10 caracteres neste efeito.",
    project: "Código aberto sob licença MIT",
    language: "Switch to English",
  },
};
type Language = keyof typeof languages;
function initialLanguage(): Language {
  const param = new URLSearchParams(location.search).get("lang");
  if (param === "en" || param === "pt") return param;
  return navigator.language.startsWith("pt") ? "pt" : "en";
}
function GitHub() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="currentColor">
      <path d="M12 .6a11.7 11.7 0 0 0-3.7 22.8c.59.1.8-.26.8-.57v-2.26c-3.26.71-3.95-1.39-3.95-1.39-.53-1.35-1.3-1.71-1.3-1.71-1.06-.73.08-.71.08-.71 1.18.08 1.8 1.2 1.8 1.2 1.04 1.79 2.74 1.27 3.41.97.1-.76.41-1.27.75-1.56-2.6-.3-5.34-1.3-5.34-5.79 0-1.28.46-2.33 1.21-3.15-.12-.3-.52-1.49.12-3.11 0 0 .99-.32 3.22 1.2a11.14 11.14 0 0 1 5.86 0c2.23-1.52 3.22-1.2 3.22-1.2.64 1.62.24 2.81.12 3.11a4.55 4.55 0 0 1 1.21 3.15c0 4.5-2.74 5.49-5.35 5.78.42.36.8 1.08.8 2.17v3.3c0 .32.21.68.81.57A11.7 11.7 0 0 0 12 .6Z" />
    </svg>
  );
}
function Thumbnail({ scene }: { scene: Scene }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const frame = new Framebuffer();
    paint(frame, { kind: "scenes", scene }, 2780, Date.now());
    screen(ref.current!, 256).show(frame);
  }, [scene]);
  return <canvas ref={ref} aria-hidden="true" />;
}
function Slider({
  icon,
  label,
  min,
  max,
  value,
  step,
  unit,
  update,
}: {
  icon: React.ReactNode;
  label: string;
  min: number;
  max: number;
  value: number;
  step: number;
  unit: string;
  update: (v: number) => void;
}) {
  return (
    <label className="setting">
      {icon}
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--level": ((value - min) * 100) / (max - min) + "%" } as React.CSSProperties}
        onChange={(e) => update(e.currentTarget.valueAsNumber)}
      />
      <output>
        {value}
        {unit}
      </output>
    </label>
  );
}
function IconButton({
  label,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button className="icon" aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}
function startArt() {
  const cells = Array<string>(256).fill("");
  [
    "..xxx..xxx..",
    ".xxxxxxxxxx.",
    "xxxwxxxxxxxx",
    "xxwxxxxxxxxx",
    "xxxxxxxxxxxx",
    ".xxxxxxxxxx.",
    "..xxxxxxxx..",
    "...xxxxxx...",
    "....xxxx....",
    ".....xx.....",
  ].forEach((row, y) => {
    [...row].forEach((c, x) => {
      if (c !== ".") cells[(y + 3) * 16 + x + 2] = c === "w" ? "#ffbaa1" : "#ff3929";
    });
  });
  return cells;
}
function fitPhoto(bitmap: ImageBitmap, fill: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  const factor = 64 / (fill ? Math.min : Math.max)(bitmap.width, bitmap.height);
  const w = bitmap.width * factor,
    h = bitmap.height * factor;
  ctx.fillRect(0, 0, 64, 64);
  ctx.imageSmoothingEnabled = factor < 1;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, (64 - w) / 2, (64 - h) / 2, w, h);
  return ctx.getImageData(0, 0, 64, 64);
}
function ShareDialog({
  url,
  photo,
  submit,
  t,
  close,
}: {
  url: string;
  photo: boolean;
  submit: () => void;
  t: typeof languages.en;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback(t.copied);
    } catch {
      input.current?.select();
      setFeedback(t.manual);
    }
  }
  async function send() {
    try {
      await navigator.share({ url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) await copy();
    }
  }
  return (
    <dialog
      ref={dialog}
      onClose={close}
      aria-labelledby="share-title"
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="share-content">
        <div className="row">
          <h2 id="share-title">{t.shareTitle}</h2>
          <IconButton label={t.dismiss} onClick={() => dialog.current?.close()}>
            <X />
          </IconButton>
        </div>
        <p>{t.shareNote}</p>
        {photo && <p>{t.photoNote}</p>}
        {url.length > 2000 && <p>{t.longLink}</p>}
        <input
          ref={input}
          aria-label={t.shareTitle}
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
          onClick={(e) => e.currentTarget.select()}
        />
        <div className="row actions">
          <button onClick={copy}>
            {feedback === t.copied ? <Check /> : <Copy />}
            {t.copy}
          </button>
          {typeof navigator.share === "function" && (
            <button onClick={send}>
              <Share2 />
              {t.send}
            </button>
          )}
        </div>
        <div role="status">{feedback}</div>
        <button className="gallery-action" onClick={submit}>
          <LayoutGrid />
          {t.submit}
        </button>
      </div>
    </dialog>
  );
}

function App({ initial, invalid }: { initial?: SharedScene; invalid: boolean }) {
  const [lang, setLang] = useState(initialLanguage);
  const t = languages[lang];
  const start = initial?.content;
  const [link, setLink] = useState("");
  const [submission, setSubmission] = useState("");
  const [notice, setNotice] = useState<"invalid" | "shareError" | null>(invalid ? "invalid" : null);
  const [mode, setMode] = useState<Content["kind"]>(start?.kind ?? "scenes");
  const [scene, setScene] = useState<Scene>(start?.kind === "scenes" ? start.scene : "sunset");
  const [brightness, setBrightness] = useState(initial?.brightness ?? 90),
    [speed, setSpeed] = useState(initial?.speed ?? 1),
    [glow, setGlow] = useState(initial?.glow ?? true);
  const [paused, setPaused] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [expanded, setExpanded] = useState(false);
  const [color, setColor] = useState(start?.kind === "text" ? start.color : colors[0]),
    [motion, setMotion] = useState<Motion>(start?.kind === "text" ? start.motion : "scroll"),
    [message, setMessage] = useState(start?.kind === "text" ? start.message : "HELLO WORLD");
  const [pixels, setPixels] = useState(() => (start?.kind === "draw" ? start.pixels : startArt())),
    [erase, setErase] = useState(false),
    [undo, setUndo] = useState<string[][]>([]);
  const [fill, setFill] = useState(false),
    [photo, setPhoto] = useState<ImageData | null>(start?.kind === "photo" ? start.photo : null),
    [failed, setFailed] = useState(false);
  const bitmap = useRef<ImageBitmap | null>(null),
    file = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null),
    raw = useRef<HTMLCanvasElement | null>(null);
  const cursor = useRef<number | null>(null),
    time = useRef(0),
    clock = useRef(Date.now());
  const expandBtn = useRef<HTMLButtonElement>(null);
  const animated = mode === "scenes" || mode === "text";
  const content: Content =
    mode === "scenes"
      ? { kind: mode, scene }
      : mode === "text"
        ? { kind: mode, motion, color, message: message.slice(0, motion === "scroll" ? 48 : 10) }
        : mode === "draw"
          ? { kind: mode, pixels }
          : { kind: mode, photo };
  const latest = useRef({ content, speed, paused });
  latest.current = { content, speed, paused };
  const name = mode === "scenes" ? t[scene] : t[mode];
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t.title + " · LED Dashboard";
  }, [lang, t]);
  useEffect(() => {
    const led = screen(canvas.current!, 1024);
    raw.current = led.small;
    const frame = new Framebuffer();
    let last = 0,
      raf = 0,
      prev: Content | undefined;
    function tick(now: number) {
      raf = requestAnimationFrame(tick);
      if (now - last < 1000 / 30) return;
      const { content: c, speed: v, paused: pause } = latest.current;
      const dt = Math.min(100, now - (last || now));
      last = now;
      const still = c.kind === "draw" || c.kind === "photo";
      if (prev === c && (pause || still)) return;
      if (
        prev === c &&
        c.kind === "scenes" &&
        c.scene === "clock" &&
        Math.floor(clock.current / 1000) === Math.floor(Date.now() / 1000)
      )
        return;
      if (prev?.kind !== c.kind || (c.kind === "scenes" && prev.kind === "scenes" && prev.scene !== c.scene))
        time.current = 0;
      if (!pause) {
        time.current += dt * v;
        clock.current = Date.now();
      }
      paint(frame, c, time.current, clock.current);
      led.show(frame);
      prev = c;
    }
    tick(performance.now());
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    expandBtn.current?.focus();
    document.body.style.overflow = "hidden";
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") setExpanded(false);
    }
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = "";
      expandBtn.current?.focus();
    };
  }, [expanded]);
  function changeScene(by: number) {
    setScene(scenes[(scenes.indexOf(scene) + by + scenes.length) % scenes.length]);
  }
  async function share(toGallery = false) {
    setNotice(null);
    try {
      const url = new URL(location.pathname, location.origin);
      url.hash = await encodeScene({ content, brightness, speed, glow });
      if (toGallery) setSubmission(url.hash);
      else setLink(url.href);
    } catch {
      setNotice("shareError");
    }
  }
  function save() {
    if (!raw.current) return;
    const a = document.createElement("a");
    a.href = raw.current.toDataURL("image/png");
    a.download = "led-" + (mode === "scenes" ? scene : mode) + ".png";
    a.click();
  }
  function remember() {
    setUndo((stack) => [...stack.slice(-39), pixels]);
  }
  function draw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (mode !== "draw") return;
    const el = e.currentTarget,
      rect = el.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) * 16) / rect.width),
      y = Math.floor(((e.clientY - rect.top) * 16) / rect.height);
    if (x < 0 || x > 15 || y < 0 || y > 15) return;
    if (e.type === "pointerdown") {
      el.setPointerCapture(e.pointerId);
      remember();
      cursor.current = null;
    } else if (!el.hasPointerCapture(e.pointerId)) return;
    const i = y * 16 + x;
    if (cursor.current === i) return;
    const prev = cursor.current ?? i,
      px = prev % 16,
      py = Math.floor(prev / 16);
    cursor.current = i;
    const n = Math.max(1, Math.abs(px - x), Math.abs(py - y));
    setPixels((old) => {
      const next = [...old];
      for (let k = 0; k <= n; k++)
        next[Math.round(py + ((y - py) * k) / n) * 16 + Math.round(px + ((x - px) * k) / n)] = erase
          ? ""
          : color;
      return next;
    });
  }
  async function load(file?: File) {
    if (!file) return;
    setFailed(false);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setFailed(true);
      return;
    }
    try {
      const img = await createImageBitmap(file);
      bitmap.current?.close();
      bitmap.current = img;
      setPhoto(fitPhoto(img, fill));
    } catch {
      setFailed(true);
    }
  }
  const docs =
    repo + (lang === "pt" ? "/blob/main/docs/README.pt-BR.md" : "#run-the-full-dashboard-without-hardware");
  const guide =
    repo +
    (lang === "pt" ? "/blob/main/docs/README.pt-BR.md#com-o-painel-físico" : "/blob/main/docs/HARDWARE.md");
  const palette = (
    <div className="palette" aria-label={t.color}>
      {colors.map((c) => (
        <button
          key={c}
          aria-label={c}
          style={{ backgroundColor: c }}
          aria-pressed={c === color && !erase}
          onClick={() => {
            setColor(c);
            setErase(false);
          }}
        />
      ))}
    </div>
  );
  return (
    <>
      <header id="simulator" hidden={expanded}>
        <nav>
          <a className="brand" href="./">
            <img src={mark} alt="" /> LED Dashboard
          </a>
          <div className="links">
            <a className="gallery-link" href="#gallery">
              <LayoutGrid />
              {t.gallery}
            </a>
            <button
              title={t.language}
              aria-label={t.language}
              onClick={() => {
                const l = lang === "pt" ? "en" : "pt";
                setLang(l);
                const u = new URL(location.href);
                u.searchParams.set("lang", l);
                history.replaceState(null, "", u);
              }}
            >
              <Globe2 />
              {lang === "pt" ? "PT" : "EN"}
            </button>
            <a href={docs} target="_blank" rel="noreferrer">
              <BookOpen />
              {t.docs}
            </a>
            <a href={repo} className="github" target="_blank" rel="noreferrer">
              <GitHub />
              GitHub
              <ArrowUpRight size={15} />
            </a>
          </div>
        </nav>
      </header>
      <main className={expanded ? "expanded" : ""}>
        <section className="viewer" aria-label={name}>
          <div className="housing">
            <i />
            <i />
            <i />
            <i />
            <div className="glass" style={{ filter: "brightness(" + brightness / 90 + ")" }}>
              <canvas
                aria-label={name + " 64 × 64"}
                className={mode === "draw" ? "drawing" : ""}
                ref={canvas}
                onPointerDown={draw}
                onPointerMove={draw}
              />
              {glow && <div className="glow" />}
              {mode === "photo" && !photo && (
                <button className="empty" onClick={() => file.current?.click()}>
                  <Upload />
                  {t.empty}
                </button>
              )}
            </div>
            <small className="engrave">HUB75 · 64 × 64</small>
            <span
              title={!animated ? name : paused ? t.paused : t.live}
              className={"led " + (paused && animated ? "idle" : "")}
            />
          </div>
          <div className="transport">
            <button
              className="share"
              aria-label={t.shareTitle}
              title={t.shareTitle}
              disabled={mode === "photo" && !photo}
              onClick={() => share()}
            >
              <Share2 />
              <span>{t.share}</span>
            </button>
            <div className="row">
              {mode === "scenes" && (
                <IconButton label={t.prev} onClick={() => changeScene(-1)}>
                  <ChevronLeft />
                </IconButton>
              )}
              {animated && (
                <IconButton
                  className="play"
                  label={paused ? t.play : t.pause}
                  onClick={() => setPaused(!paused)}
                >
                  {paused ? <Play fill="currentColor" /> : <Pause fill="currentColor" />}
                </IconButton>
              )}
              {mode === "scenes" && (
                <IconButton label={t.next} onClick={() => changeScene(1)}>
                  <ChevronRight />
                </IconButton>
              )}
            </div>
            <div className="row end">
              <IconButton label={t.save} disabled={mode === "photo" && !photo} onClick={save}>
                <Download />
              </IconButton>
              <button
                className="icon"
                ref={expandBtn}
                title={expanded ? t.close : t.expand}
                aria-label={expanded ? t.close : t.expand}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Minimize /> : <Maximize />}
              </button>
            </div>
          </div>
          {notice && (
            <div className="notice" role="alert">
              {t[notice]}
              <IconButton label={t.dismiss} onClick={() => setNotice(null)}>
                <X />
              </IconButton>
            </div>
          )}
        </section>
        <section className="controls" hidden={expanded}>
          <h1>
            {t.title}
            <svg viewBox="0 0 32 32" width="30" height="30" fill="currentColor" aria-hidden="true">
              <path d="M3 0h5v10H3zM16 4h5v5h-5zM11 9h5v5h-5zM18 17h11v5H18z" />
            </svg>
          </h1>
          <p className="subtitle">{t.subtitle}</p>
          <div className="tabs">
            {modes.map((m, i) => {
              const Icon = icons[i];
              return (
                <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                  <Icon />
                  {t[m]}
                </button>
              );
            })}
          </div>
          <div className="work">
            {mode === "scenes" && (
              <div className="gallery">
                {scenes.map((s) => (
                  <button key={s} aria-pressed={scene === s} onClick={() => setScene(s)}>
                    <span className="thumb">
                      <Thumbnail scene={s} />
                      {scene === s && (
                        <b>
                          <Check size={12} strokeWidth={3.4} />
                        </b>
                      )}
                    </span>
                    {t[s]}
                  </button>
                ))}
              </div>
            )}
            {mode === "text" && (
              <div className="editor">
                <label>
                  {t.message}
                  <input
                    type="text"
                    value={message}
                    maxLength={48}
                    onChange={(e) => {
                      setMessage(e.target.value);
                      time.current = 0;
                    }}
                  />
                </label>
                {motion !== "scroll" && message.length > 10 && <small>{t.hint}</small>}
                <label>
                  {t.animation}
                  <select
                    value={motion}
                    onChange={(e) => {
                      setMotion(e.target.value as Motion);
                      time.current = 0;
                    }}
                  >
                    {motions.map((v) => (
                      <option key={v} value={v}>
                        {t[v]}
                      </option>
                    ))}
                  </select>
                </label>
                {motion !== "wave" && (
                  <div>
                    {t.color}
                    {palette}
                  </div>
                )}
              </div>
            )}
            {mode === "draw" && (
              <div className="editor">
                <p>{t.tip}</p>
                <div className="tools">
                  <button aria-pressed={!erase} onClick={() => setErase(false)}>
                    <Pencil />
                    {t.brush}
                  </button>
                  <button aria-pressed={erase} onClick={() => setErase(true)}>
                    <Eraser />
                    {t.erase}
                  </button>
                </div>
                {palette}
                <div className="tools">
                  <button
                    disabled={!undo.length}
                    onClick={() => {
                      setPixels(undo[undo.length - 1]);
                      setUndo(undo.slice(0, -1));
                    }}
                  >
                    <Undo2 />
                    {t.undo}
                  </button>
                  <button
                    onClick={() => {
                      remember();
                      setPixels(Array(256).fill(""));
                    }}
                  >
                    <Trash2 />
                    {t.clear}
                  </button>
                </div>
              </div>
            )}
            {mode === "photo" && (
              <div className="editor">
                <input
                  ref={file}
                  hidden
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    load(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <button
                  className="drop"
                  onClick={() => file.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    load(e.dataTransfer.files[0]);
                  }}
                >
                  <Upload />
                  {photo ? t.change : t.upload}
                  <small>{t.drop}</small>
                </button>
                {photo && bitmap.current && (
                  <div className="tools">
                    {[false, true].map((crop) => (
                      <button
                        key={String(crop)}
                        aria-pressed={fill === crop}
                        onClick={() => {
                          setFill(crop);
                          if (bitmap.current) setPhoto(fitPhoto(bitmap.current, crop));
                        }}
                      >
                        {crop ? t.crop : t.fit}
                      </button>
                    ))}
                  </div>
                )}
                <small role="status">{failed ? t.error : t.local}</small>
              </div>
            )}
          </div>
          <section className="settings" aria-label={t.settings}>
            <Slider
              icon={<Sun />}
              label={t.brightness}
              min={5}
              max={100}
              step={1}
              unit="%"
              value={brightness}
              update={setBrightness}
            />
            {animated && !(mode === "scenes" && scene === "clock") && (
              <Slider
                icon={<Gauge />}
                label={t.speed}
                min={0.25}
                max={2.5}
                step={0.25}
                value={speed}
                update={setSpeed}
                unit="×"
              />
            )}
            <div className="setting">
              <Sparkles />
              <span>{t.glow}</span>
              <button
                aria-label={t.glow}
                className="switch"
                role="switch"
                aria-checked={glow}
                onClick={() => setGlow(!glow)}
              >
                <i />
              </button>
              <IconButton
                label={t.reset}
                onClick={() => {
                  setSpeed(1);
                  setBrightness(90);
                  setGlow(true);
                  time.current = 0;
                }}
              >
                <RotateCcw />
              </IconButton>
            </div>
          </section>
        </section>
      </main>
      <Community
        lang={lang}
        hidden={expanded}
        disabled={mode === "photo" && !photo}
        submit={() => share(true)}
      />
      {link && (
        <ShareDialog
          url={link}
          photo={mode === "photo"}
          t={t}
          close={() => setLink("")}
          submit={() => {
            setSubmission(new URL(link).hash);
            setLink("");
          }}
        />
      )}
      {submission && <SubmitScene hash={submission} lang={lang} close={() => setSubmission("")} />}
      <footer hidden={expanded}>
        <span>{t.project}</span>
        <a href={guide} target="_blank" rel="noreferrer">
          {t.guide}
          <ArrowUpRight />
        </a>
      </footer>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
async function openScene() {
  const hash = location.hash;
  let initial: SharedScene | undefined;
  let invalid = false;
  if (hash.startsWith("#v")) {
    try {
      initial = await decodeScene(hash);
    } catch {
      invalid = true;
    }
  }
  if (location.hash === hash) root.render(<App key={hash} initial={initial} invalid={invalid} />);
}
window.addEventListener("hashchange", () => {
  if (location.hash === "#gallery" || location.hash === "#simulator") return;
  void openScene();
});
void openScene();
