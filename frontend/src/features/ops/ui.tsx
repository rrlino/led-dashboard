import type { ReactNode } from "react";

export function Card({
  title,
  aside,
  children,
  className = "",
  id,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  id: string;
}) {
  return (
    <section
      aria-labelledby={`${id}-title`}
      className={`min-w-0 rounded-xl border border-edge bg-surface p-4 sm:p-5 ${className}`}
    >
      <header className="mb-3.5 flex min-h-[32px] flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={`${id}-title`} className="t-card-title">
          {title}
        </h2>
        {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

/** Eyebrow label — only for the label above a number. */
export function Label({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`t-eyebrow text-muted ${className}`}>
      {children}
    </div>
  );
}

export function Chip({
  children,
  tone = "neutral",
  title,
}: {
  children: ReactNode;
  tone?: "neutral" | "night" | "warn" | "brand" | "info" | "danger";
  title?: string;
}) {
  const cls = {
    neutral: "border-edge bg-surface2 text-muted",
    night: "border-night/35 bg-night/10 text-night",
    warn: "border-warn/35 bg-warn/10 text-warn",
    brand: "border-brand/30 bg-brand/10 text-brand",
    info: "border-info/35 bg-info/10 text-info",
    danger: "border-danger/40 bg-danger/10 text-danger",
  }[tone];
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-meta ${cls}`}
    >
      {children}
    </span>
  );
}

export const btn =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-3 py-1.5 text-meta font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40";
export const btnNeutral = `${btn} border-edge bg-surface2 text-ink hover:border-muted`;
export const btnPrimary = `${btn} border-brand/50 bg-brand text-black hover:brightness-110 disabled:border-edge disabled:bg-surface2 disabled:text-muted`;
/** Big full-width send button of the content tabs. */
export const btnSend = "inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-brand px-4 text-body font-semibold text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";

/** Segmented control / tile option (replaces rounded-full pills). */
export const seg = (on: boolean) =>
  `inline-flex min-h-[32px] items-center justify-center rounded-md border px-2.5 text-meta font-medium transition-colors ${
    on ? "border-brand/60 bg-brand/[0.08] text-ink" : "border-edge bg-surface2/50 text-muted hover:border-muted hover:text-ink"
  }`;

/** Page heading used by every tab — outside the cards. */
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h1 className="t-page-title">{title}</h1>
        {subtitle && <p className="t-meta mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
export const btnGhost = `${btn} border-transparent text-muted hover:bg-surface2 hover:text-ink`;

/** Money for big numbers: "R$" smaller and lighter than the digits. */
export function Money({ text }: { text: string }) {
  const m = text.match(/^(-?)R\$\s?(.*)$/);
  if (!m) return <>{text}</>;
  return (
    <>
      {m[1]}
      <span className="t-currency">R$</span>
      {m[2]}
    </>
  );
}
