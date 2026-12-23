"use client";
/**
 * Primary navigation (UX §3): a collapsible left sidebar at ≥ 1024 px and a bottom tab bar below it.
 * Owner decision 2026-12-16: interview prep is the main feature, so Skill Mall is the home and Jobs
 * and Companies moved into More. Owner decision 2026-12-23: Today also moved into More, so the main
 * tabs are Skill Mall · Stories · More.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon from "@/components/ui/icons.js";
import { useStoredState } from "#lib/client/hooks.js";
import { useUser, accountName } from "./UserContext.js";
import { signOut } from "./signOut.js";

const MAIN = [
  { href: "/mall", label: "Skill Mall", icon: "bag" },
  { href: "/stories", label: "Stories", icon: "pencil" },
];
const MORE = [
  { href: "/today", label: "Today", icon: "sun" },
  { href: "/jobs", label: "Jobs", icon: "briefcase" },
  { href: "/companies", label: "Companies", icon: "building" },
  { href: "/profile", label: "Profile", icon: "user" },
  { href: "/settings", label: "Settings", icon: "gear" },
];
const ADMIN = { href: "/admin", label: "Admin", icon: "shield" };

function isActive(pathname, href) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function items(user) {
  const isAdmin = Boolean(user?.isAdmin || user?.role === "ADMIN");
  return { main: MAIN, more: isAdmin ? [...MORE, ADMIN] : MORE };
}

/** "Signed in as yinxia.software", shown on every signed-in page. */
export function SignedInAs({ className = "" }) {
  const { user } = useUser();
  return (
    <p className={`min-w-0 truncate text-[14px] text-muted ${className}`} title={user?.email}>
      {user?.displayName ? <span className="font-semibold text-text">{user.displayName} · </span> : null}
      Signed in as <em className="font-semibold not-italic text-text">{accountName(user)}</em>
    </p>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useUser();
  const [collapsedValue, setCollapsed] = useStoredState("cp.sidebar", "open");
  const collapsed = collapsedValue === "collapsed";
  const { main, more } = items(user);
  const link = (item) => {
    const active = isActive(pathname, item.href);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          title={collapsed ? item.label : undefined}
          className={`flex min-h-[44px] items-center gap-3 rounded-md px-3 font-semibold no-underline ${active ? "bg-accent-soft text-accent" : "text-text hover:bg-surface"}`}
        >
          <Icon name={item.icon} size={20} />
          <span className={collapsed ? "sr-only" : "flex-1"}>{item.label}</span>
        </Link>
      </li>
    );
  };
  return (
    <nav
      aria-label="Main"
      data-collapsed={collapsed || undefined}
      className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-border bg-surface-2 px-3 py-5 lg:flex ${collapsed ? "w-[76px]" : "w-[232px]"}`}
    >
      <div className="mb-6 flex items-center justify-between gap-2 px-1">
        {!collapsed ? (
          <Link href="/mall" className="px-2 text-[18px] font-semibold tracking-tight text-text no-underline">
            CareerPlans
          </Link>
        ) : null}
        <button
          type="button"
          onClick={() => setCollapsed(collapsed ? "open" : "collapsed")}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface"
        >
          <Icon name={collapsed ? "chevronRight" : "chevronLeft"} size={20} />
        </button>
      </div>
      <ul className="flex flex-col gap-1">{main.map(link)}</ul>
      <ul className="mt-4 flex flex-col gap-1 border-t border-border pt-4">{more.map(link)}</ul>
      <div className="mt-auto border-t border-border pt-4">
        {!collapsed ? <SignedInAs className="px-3" /> : null}
        <button
          type="button"
          onClick={signOut}
          title={collapsed ? "Sign out" : undefined}
          className="mt-2 flex min-h-[44px] w-full items-center gap-3 rounded-md px-3 font-semibold text-text hover:bg-surface"
        >
          <Icon name="logout" size={20} />
          <span className={collapsed ? "sr-only" : ""}>Sign out</span>
        </button>
      </div>
    </nav>
  );
}

export function TabBar() {
  const pathname = usePathname();
  const { user } = useUser();
  const { main, more } = items(user);
  // The sheet remembers the page it was opened on, so navigating anywhere closes it without an effect.
  const [openOn, setOpenOn] = useState(null);
  const open = openOn === pathname;
  const setOpen = (next) => setOpenOn((cur) => ((typeof next === "function" ? next(cur === pathname) : next) ? pathname : null));
  const moreButton = useRef(null);
  const sheet = useRef(null);
  const moreActive = more.some((i) => isActive(pathname, i.href));
  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) moreButton.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      setOpenOn(null);
      moreButton.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    // Keep the page behind the sheet still, and move focus into the sheet.
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    sheet.current?.querySelector("a, button")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      root.style.overflow = prevOverflow;
    };
  }, [open]);

  const tabClass = (on) =>
    `relative flex h-full w-full min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-semibold leading-tight no-underline ${on ? "text-accent" : "text-muted"}`;
  const indicator = <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-accent" aria-hidden="true" />;

  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface-2 lg:hidden safe-bottom">
      {open ? (
        <>
          {/* Tap outside the sheet to close it. It stops at the tab bar, so the tabs stay usable. */}
          <div
            className="fixed inset-x-0 top-0 bg-black/40"
            style={{ bottom: "calc(var(--tabbar-h) + env(safe-area-inset-bottom))" }}
            aria-hidden="true"
            onClick={() => close()}
          />
          <div
            id="more-menu"
            ref={sheet}
            role="dialog"
            aria-label="More"
            className="anim-pop absolute inset-x-0 bottom-full max-h-[70vh] overflow-y-auto rounded-t-2xl border-t border-border bg-surface px-3 pb-3 pt-2 shadow-2"
          >
            <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-border" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2 pl-3">
              <SignedInAs />
              <button
                type="button"
                onClick={() => close(true)}
                aria-label="Close menu"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2"
              >
                <Icon name="x" size={20} />
              </button>
            </div>
            <ul className="mt-1 flex flex-col gap-1">
              {more.map((item) => {
                const active = isActive(pathname, item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={`flex min-h-[52px] items-center gap-3 rounded-lg px-3 text-[16px] font-semibold no-underline ${active ? "bg-accent-soft text-accent" : "text-text hover:bg-surface-2"}`}
                    >
                      <Icon name={item.icon} size={22} />
                      <span className="flex-1">{item.label}</span>
                      <Icon name="chevronRight" size={18} className="text-muted" />
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 border-t border-border pt-2">
              <button
                type="button"
                onClick={signOut}
                className="flex min-h-[52px] w-full items-center gap-3 rounded-lg px-3 text-[16px] font-semibold text-danger hover:bg-surface-2"
              >
                <Icon name="logout" size={22} />
                Sign out
              </button>
            </div>
          </div>
        </>
      ) : null}
      {/* One column per tab plus More, so every tab stays on one row however many there are. */}
      <ul className="mx-auto grid h-[var(--tabbar-h)] max-w-[560px]" style={{ gridTemplateColumns: `repeat(${main.length + 1}, minmax(0, 1fr))` }}>
        {main.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href} className="min-w-0">
              <Link href={item.href} aria-current={active ? "page" : undefined} className={tabClass(active)}>
                {active ? indicator : null}
                <Icon name={item.icon} size={22} />
                <span className="max-w-full truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
        <li className="min-w-0">
          <button
            ref={moreButton}
            type="button"
            aria-expanded={open}
            aria-controls="more-menu"
            onClick={() => setOpen((o) => !o)}
            className={tabClass(moreActive || open)}
          >
            {moreActive ? indicator : null}
            <Icon name="more" size={22} />
            <span className="max-w-full truncate">More</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
