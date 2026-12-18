"use client";
/**
 * The Skill Mall's views (owner requests 2026-12-16 and 2026-12-18): "Cards" (/mall), "Sample stories"
 * (/mall/samples) and "Job prep" (/mall/prep, including one prep's page).
 * Links, not ARIA tabs: each view is its own page, so the current one is marked with aria-current.
 */
import Link from "next/link";

const VIEWS = [
  { href: "/mall", label: "Cards" },
  { href: "/mall/samples", label: "Sample stories" },
  { href: "/mall/prep", label: "Job prep" },
];

/** @param {{current:"/mall"|"/mall/samples"|"/mall/prep"}} props */
export default function MallTabs({ current }) {
  return (
    <nav aria-label="Skill Mall views" className="mb-5 flex gap-1 border-b border-border" data-testid="mall-tabs">
      {VIEWS.map((v) => {
        const on = v.href === current;
        return (
          <Link
            key={v.href}
            href={v.href}
            aria-current={on ? "page" : undefined}
            className={`-mb-px inline-flex min-h-[44px] items-center border-b-2 px-3 font-semibold no-underline ${
              on ? "border-accent text-accent" : "border-transparent text-muted hover:text-text"
            }`}
          >
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}
