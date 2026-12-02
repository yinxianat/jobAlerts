"use client";
/**
 * Small presentational pieces: Skeleton, Badge, Card, EmptyState, ErrorState,
 * FullPageError, PageSpinner, DevBox. Adapted from AhaReading
 * src/components/ui/Misc.js on 2026-11-27.
 */
import Link from "next/link";
import Icon from "./icons.js";
import Button from "./Button.js";
import ErrorAlert from "./ErrorAlert.js";

/**
 * Loading placeholder shaped like the content (UX §4.6: no whole-page spinners).
 * @param {{lines?:number, widths?:string[], height?:number, variant?:"text"|"card"|"row"|"block", count?:number, label?:string, className?:string}} props
 */
export function Skeleton({ lines = 3, widths, height = 14, variant = "text", count = 1, className = "", label = "Loading" }) {
  if (variant === "block") return <div className={`skeleton ${className}`} style={{ height }} aria-hidden="true" />;
  if (variant === "card" || variant === "row") {
    return (
      <div className={className} role="status" aria-label={label}>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className={`mb-3 rounded-md border border-border bg-surface p-4 ${variant === "row" ? "" : "shadow-1"}`} aria-hidden="true">
            <div className="skeleton mb-3" style={{ height: 18, width: "55%" }} />
            <div className="skeleton mb-2" style={{ height: 12, width: "35%" }} />
            {variant === "card" ? <div className="skeleton" style={{ height: 12, width: "80%" }} /> : null}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={className} role="status" aria-label={label}>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton mb-2.5" style={{ height, width: widths?.[i] || (i === lines - 1 ? "60%" : "100%") }} aria-hidden="true" />
      ))}
    </div>
  );
}

const BADGE = {
  neutral: "bg-surface-2 text-text",
  muted: "bg-surface-2 text-muted",
  accent: "bg-accent text-accent-fg",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  success: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
};

/**
 * Chip/badge. Radius 8 px (UX §2). Text always present (status is never colour only).
 * @param {{tone?:string, children:any, className?:string, title?:string}} props
 */
export function Badge({ tone = "neutral", children, className = "", title }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap ${BADGE[tone] || BADGE.neutral} ${className}`}>
      {children}
    </span>
  );
}

/**
 * @param {{href?:string, padding?:string, className?:string, children:any}} props
 */
export function Card({ href, padding = "p-4", className = "", children, ...rest }) {
  const classes = `block rounded-md border border-border bg-surface shadow-1 ${padding} ${href ? "hover:border-accent/50 transition-colors" : ""} ${className}`;
  if (href) {
    return (
      <Link href={href} className={`${classes} text-text no-underline`} {...rest}>
        {children}
      </Link>
    );
  }
  return (
    <div className={classes} {...rest}>
      {children}
    </div>
  );
}

/**
 * One sentence explaining why it's empty, plus the primary action (UX §4.6).
 * @param {{icon?:string, title:string, body?:any, action?:{label:string, href?:string, onClick?:() => void}, tone?:"success"}} props
 */
export function EmptyState({ icon = "info", title, body, action, tone }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <span className={`mb-3 inline-flex h-14 w-14 items-center justify-center rounded-full ${tone === "success" ? "bg-success-soft text-success" : "bg-surface-2 text-muted"}`}>
        <Icon name={icon} size={28} />
      </span>
      <p className="text-[18px] font-semibold">{title}</p>
      {body ? <p className="mt-1 max-w-[46ch] text-muted">{body}</p> : null}
      {action ? (
        <div className="mt-4">
          <Button href={action.href} onClick={action.onClick}>
            {action.label}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Load failure with retry (uses the error catalogue).
 * @param {{title?:string, error:any, onRetry:() => void, context?:string}} props
 */
export function ErrorState({ title, error, onRetry, context = "load" }) {
  return (
    <div className="py-4">
      <ErrorAlert error={error} context={context} onRetry={onRetry} title={title} />
    </div>
  );
}

/**
 * Route-level failure: the page cannot render its data.
 * @param {{title:string, body?:string, primary:{label:string, href?:string, onClick?:() => void}, secondary?:{label:string, href?:string, onClick?:() => void}, icon?:string}} props
 */
export function FullPageError({ title, body, primary, secondary, icon = "alert" }) {
  return (
    <div className="mx-auto flex min-h-[60dvh] max-w-[480px] flex-col items-center justify-center px-4 py-12 text-center">
      <span className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-surface-2 text-muted">
        <Icon name={icon} size={32} />
      </span>
      <h1 className="text-[24px] font-semibold leading-tight">{title}</h1>
      {body ? <p className="mt-2 text-muted">{body}</p> : null}
      <div className="mt-6 flex flex-col gap-2 sm:flex-row">
        <Button href={primary.href} onClick={primary.onClick}>
          {primary.label}
        </Button>
        {secondary ? (
          <Button variant="secondary" href={secondary.href} onClick={secondary.onClick}>
            {secondary.label}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Small centred loading line (used only before the account is known). */
export function PageSpinner({ label = "Loading…" }) {
  return (
    <div className="flex min-h-[40dvh] items-center justify-center gap-3 text-muted" role="status">
      <span className="spinner text-accent" aria-hidden="true" style={{ width: 20, height: 20 }} />
      <span>{label}</span>
    </div>
  );
}

/**
 * Development-only box for `devLink` / `devCode` from auth responses
 * (Brief decision 7 / v1 change 16): the server only sends them outside
 * production with DEV_EMAIL_LINKS=1. Rendered as text; the link is only
 * followed when it is same-origin.
 * @param {{devLink?:string|null, devCode?:string|null}} props
 */
export function DevBox({ devLink, devCode }) {
  if (!devLink && !devCode) return null;
  let sameOrigin = null;
  if (typeof devLink === "string" && typeof window !== "undefined") {
    try {
      const u = new URL(devLink, window.location.origin);
      if (u.origin === window.location.origin) sameOrigin = u.pathname + u.search;
    } catch {
      sameOrigin = null;
    }
  }
  return (
    <div className="mt-4 rounded-md border-2 border-dashed border-warning bg-warning-soft p-3 text-[14px]" data-testid="dev-box">
      <p className="font-semibold text-warning">Development only: no email was sent</p>
      {devCode ? (
        <p className="mt-1">
          Code: <code className="font-semibold tabular" data-testid="dev-code">{devCode}</code>
        </p>
      ) : null}
      {devLink ? (
        <p className="mt-1 break-anywhere">
          Link:{" "}
          {sameOrigin ? (
            <Link href={sameOrigin} data-testid="dev-link">
              {devLink}
            </Link>
          ) : (
            <code data-testid="dev-link">{devLink}</code>
          )}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Page header with a title, optional subtitle and actions on the right.
 * @param {{title:string, subtitle?:any, actions?:any}} props
 */
export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-tight break-anywhere">{title}</h1>
        {subtitle ? <div className="mt-1 text-muted">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
