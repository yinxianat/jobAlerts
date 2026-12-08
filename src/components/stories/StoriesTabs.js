"use client";
/**
 * "My stories | Daily questions" tabs shared by /stories and /stories/questions (Daily Questions feed,
 * TEAM-BRIEF DQ-1). Plain links styled as tabs, so each page keeps its own URL and the browser Back button works.
 */
import Link from "next/link";

const TABS = [
  { href: "/stories", label: "My stories" },
  { href: "/stories/questions", label: "Daily questions" },
];

/** @param {{active:"/stories"|"/stories/questions"}} props */
export default function StoriesTabs({ active }) {
  return (
    <nav aria-label="Story Bank sections" className="mb-5 flex gap-1 border-b border-border">
      {TABS.map((t) => {
        const current = t.href === active;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={current ? "page" : undefined}
            className={`-mb-px inline-flex min-h-[44px] items-center border-b-2 px-3 text-[15px] font-semibold ${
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
