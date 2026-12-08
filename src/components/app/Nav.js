"use client";
/**
 * Primary navigation (UX §3): a collapsible left sidebar at ≥ 1024 px and a
 * bottom tab bar below it (Today · Jobs · Companies · More). Phase-1 items
 * only: no Ask button and no entries for later phases.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon from "@/components/ui/icons.js";
import { useStoredState } from "#lib/client/hooks.js";
import { useUser, accountName } from "./UserContext.js";
import { signOut } from "./signOut.js";

const MAIN = [
  { href: "/today", label: "Today", icon: "sun" },
  { href: "/jobs", label: "Jobs", icon: "briefcase" },
  { href: "/companies", label: "Companies", icon: "building" },
  { href: "/stories", label: "Stories", icon: "pencil" },
];
const MORE = [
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
          <Link href="/today" className="px-2 text-[18px] font-semibold tracking-tight text-text no-underline">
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
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  const moreActive = more.some((i) => isActive(pathname, i.href));

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    const onClick = (e) => menuRef.current && !menuRef.current.contains(e.target) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onClick);
    };
  }, [open]);

  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface-2 lg:hidden safe-bottom" ref={menuRef}>
      {open ? (
        <div id="more-menu" className="anim-pop absolute inset-x-2 bottom-full mb-2 rounded-lg border border-border bg-surface p-2 shadow-2">
          <SignedInAs className="px-3 py-2" />
          <ul>
            {more.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  aria-current={isActive(pathname, item.href) ? "page" : undefined}
                  className="flex min-h-[48px] items-center gap-3 rounded-md px-3 font-semibold text-text no-underline hover:bg-surface-2"
                >
                  <Icon name={item.icon} size={20} />
                  {item.label}
                </Link>
              </li>
            ))}
            <li>
              <button type="button" onClick={signOut} className="flex min-h-[48px] w-full items-center gap-3 rounded-md px-3 font-semibold text-text hover:bg-surface-2">
                <Icon name="logout" size={20} />
                Sign out
              </button>
            </li>
          </ul>
        </div>
      ) : null}
      <ul className="mx-auto grid h-14 max-w-[560px] grid-cols-4">
        {main.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href} className="relative">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex h-full flex-col items-center justify-center gap-0.5 text-[12px] font-semibold no-underline ${active ? "text-accent" : "text-muted"}`}
              >
                {active ? <span className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-accent" aria-hidden="true" /> : null}
                <Icon name={item.icon} size={22} />
                {item.label}
              </Link>
            </li>
          );
        })}
        <li className="relative">
          <button
            type="button"
            aria-expanded={open}
            aria-controls="more-menu"
            onClick={() => setOpen((o) => !o)}
            className={`flex h-full w-full flex-col items-center justify-center gap-0.5 text-[12px] font-semibold ${moreActive || open ? "text-accent" : "text-muted"}`}
          >
            {moreActive ? <span className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-accent" aria-hidden="true" /> : null}
            <Icon name="more" size={22} />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}
