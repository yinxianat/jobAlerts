"use client";
/**
 * "My stories | Daily questions | My phrases" tabs shared by /stories, /stories/questions (Daily Questions
 * feed, TEAM-BRIEF DQ-1) and /stories/phrases (English practice, 2026-12-15). Plain links styled as tabs, so each page keeps its own URL and the browser Back button works.
 */
import Link from "next/link";

const TABS = [
  { href: "/stories", label: "My stories" },
  { href: "/stories/questions", label: "Daily questions" },
  { href: "/stories/phrases", label: "My phrases" },
];

/** @param {{active:"/stories"|"/stories/questions"|"/stories/phrases"}} props */
export default function StoriesTabs({ active }) {
  return (
    <nav aria-label="Story Bank sections" className="scroll-x mb-5 flex gap-1 border-b border-border">
      {TABS.map((t) => {
        const current = t.href === active;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={current ? "page" : undefined}
            className={`-mb-px inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-[15px] font-semibold ${
              current ? "border-accent text-accent" : "border-transparent text-muted hover:text-text"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
