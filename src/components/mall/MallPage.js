"use client";
/**
 * /mall, the Skill Mall (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL v1"): the app's home. One card per
 * interview theme, with its picture and how far it's collected (from the user's own stories). "My cart" holds the
 * cards the user is building now. Tap a card → /mall/[key] to learn the words and add a story.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { api } from "#lib/client/api.js";
import { useApi } from "#lib/client/hooks.js";
import { CARD_LEVEL_LABEL, SKILL_CARDS, SKILL_CARD_BY_KEY } from "#lib/catalog/skill-cards.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import Icon from "@/components/ui/icons.js";
import { ErrorState, PageHeader, Skeleton } from "@/components/ui/Misc.js";
import { Segmented } from "@/components/ui/Tabs.js";
import CardArt from "./CardArt.js";
import MallTabs from "./MallTabs.js";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "BEHAVIORAL", label: "Behavioral" },
  { value: "TECHNICAL", label: "Technical" },
  { value: "new", label: "Not started" },
];

/** Three dots for the level (0–3), with the level's name for screen readers and as text. */
export function LevelDots({ level, stories, className = "" }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] text-muted ${className}`}>
      <span className="inline-flex gap-0.5" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span key={n} className={`h-2 w-2 rounded-full ${n <= level ? "bg-accent" : "bg-border"}`} />
        ))}
      </span>
      <span>
        {CARD_LEVEL_LABEL[level]}
        {stories ? ` · ${stories} ${stories === 1 ? "story" : "stories"}` : ""}
      </span>
    </span>
  );
}

/** Add to / remove from the cart. */
export function CartButton({ cardKey, inCart, onCart, compact = false }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const label = SKILL_CARD_BY_KEY[cardKey]?.label ?? cardKey;
  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      const res = await api(`/api/mall/cart/${encodeURIComponent(cardKey)}`, { method: inCart ? "DELETE" : "PUT", redirectOn401: false });
      onCart(res.cart);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={inCart}
        aria-label={inCart ? `Remove ${label} from my cart` : `Add ${label} to my cart`}
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-md border px-3 text-[14px] font-semibold disabled:opacity-50 ${
          inCart ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-text hover:bg-surface-2"
        }`}
      >
        <Icon name={inCart ? "check" : "cart"} size={18} />
        {compact ? (inCart ? "In cart" : "Add") : inCart ? "In my cart" : "Add to cart"}
      </button>
      {error ? <ErrorAlert error={error} onRetry={toggle} onDismiss={() => setError(null)} compact className="mt-2" /> : null}
    </div>
  );
}

function Card({ card, progress, inCart, onCart }) {
  return (
    <li className="flex flex-col overflow-hidden rounded-md border border-border bg-surface" data-testid="mall-card">
      <Link href={`/mall/${card.key}`} className="group flex flex-1 flex-col no-underline">
        <CardArt art={card.art} tone={card.tone} className="h-24 transition-transform group-hover:scale-[1.02]" />
        <div className="flex flex-1 flex-col p-3">
          <span className="text-[16px] font-semibold text-text">{card.label}</span>
          <span className="mt-0.5 text-[14px] text-muted">{card.hint}</span>
          <LevelDots level={progress?.level ?? 0} stories={progress?.stories ?? 0} className="mt-2" />
        </div>
      </Link>
      <div className="px-3 pb-3">
        <CartButton cardKey={card.key} inCart={inCart} onCart={onCart} compact />
      </div>
    </li>
  );
}

export default function MallPage() {
  const { status, data, error, refresh, setData } = useApi("/api/mall");
  const [filter, setFilter] = useState("all");
  const onCart = (cart) => setData((d) => ({ ...d, cart }));
  const cart = useMemo(() => new Set(data?.cart ?? []), [data]);

  const shown = SKILL_CARDS.filter((c) =>
    filter === "all" ? true : filter === "new" ? (data?.progress?.[c.key]?.level ?? 0) === 0 : c.kind === filter
  );

  return (
    <div className="max-w-[1100px]">
      <PageHeader title="Skill Mall" subtitle="Pick a card. Learn how to talk about it in English. Add your stories, one at a time." />
      <MallTabs current="/mall" />
      {status === "error" && !data ? <ErrorState title="We couldn't load your cards." error={error} onRetry={refresh} /> : null}
      {!data && status !== "error" ? <Skeleton lines={6} height={22} label="Loading your cards" /> : null}
      {data ? (
        <div className="space-y-6">
          <section aria-labelledby="mall-cart-title" className="rounded-md border border-border bg-surface p-4" data-testid="mall-cart">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="mall-cart-title" className="flex items-center gap-2 text-[18px] font-semibold">
                <Icon name="cart" size={20} /> My cart
              </h2>
              <p className="text-[14px] text-muted" data-testid="mall-collected">
                You&apos;ve started {data.collected} of {data.total} cards.
              </p>
            </div>
            {data.cart.length ? (
              <ul className="scroll-x mt-3 flex gap-3 pb-1">
                {data.cart.map((k) => {
                  const c = SKILL_CARD_BY_KEY[k];
                  return (
                    <li key={k} className="w-[150px] shrink-0">
                      <Link href={`/mall/${k}`} className="block overflow-hidden rounded-md border border-border no-underline">
                        <CardArt art={c.art} tone={c.tone} className="h-14" />
                        <span className="block px-2 pt-1.5 text-[14px] font-semibold text-text">{c.label}</span>
                        <LevelDots level={data.progress[k]?.level ?? 0} className="px-2 pb-2" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-1 text-[15px] text-muted">Add the cards you want to work on now. Each one gets a story when you&apos;re ready.</p>
            )}
          </section>

          <div className="flex flex-wrap items-center gap-3">
            <Segmented ariaLabel="Show cards" options={FILTERS} value={filter} onChange={setFilter} />
          </div>

          {shown.length ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="mall-grid">
              {shown.map((c) => (
                <Card key={c.key} card={c} progress={data.progress[c.key]} inCart={cart.has(c.key)} onCart={onCart} />
              ))}
            </ul>
          ) : (
            <p className="text-muted">Every card has a story. Nice work.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
