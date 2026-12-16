"use client";
/**
 * Simple story view: "Rephrase with AI coach" (owner request 2026-12-16, TEAM-BRIEF "SIMPLE STORY VIEW").
 * Sends the words on screen (saved or not), shows a suggested title, better wordings (your words → a better way
 * to say it, and why) and a final draft. The title and draft are editable; [Save title and final version] saves
 * both through the editor's normal save. Facts that aren't in the user's words are listed as "Check these".
 * Nothing is sent to the AI until the user presses a button (or chose the coach when saving a new story).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "#lib/client/api.js";
import { useNow } from "#lib/client/hooks.js";
import { REPHRASE_STYLES } from "#lib/stories/rephrase-shared.js";
import { storyTagLabel } from "#lib/catalog/stories.js";
import { STORY_LIMITS } from "#lib/stories/validate.js";
import Alert from "@/components/ui/Alert.js";
import Button from "@/components/ui/Button.js";
import ErrorAlert from "@/components/ui/ErrorAlert.js";
import { TextArea, TextField } from "@/components/ui/Field.js";
import { useUser } from "@/components/app/UserContext.js";

const SLOW_AFTER_MS = 25_000;

/**
 * @param {{storyId:string, text:string, autoStart?:boolean, onSave:(fields:{title:string, finalText:string}) => Promise<boolean>,
 *   onPending:(pending:boolean) => void, onOpenChange?:(open:boolean) => void, hasFinal:boolean, card?:string|null,
 *   tags?:string[], onUseCard?:(key:string, mode:"add"|"move") => Promise<boolean>}} props `onPending(true)` while an edited
 *   result isn't saved; `onOpenChange(true)` while a result is shown. `card` (Skill Mall): the coach also says whether
 *   the story fits that card, and suggests better cards, which `onUseCard` adds to the story (or moves it to).
 */
export default function SimpleCoach({ storyId, text, autoStart = false, onSave, onPending, onOpenChange, hasFinal, card = null, tags = [], onUseCard }) {
  const { aiUsage, user } = useUser();
  const now = useNow(1000);
  const [busySince, setBusySince] = useState(null);
  const [error, setError] = useState(null);
  const [lastStyle, setLastStyle] = useState(null);
  const [result, setResult] = useState(null); // the AI's answer, as returned
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const started = useRef(false);
  const resultRef = useRef(null);
  const notConfigured = aiUsage?.configured === false;
  const noAi = Boolean(aiUsage && (Number(aiUsage.budgetCents) === 0 || notConfigured));
  const busy = busySince !== null;
  const empty = !text.trim();

  const edited = Boolean(result && (title !== result.title || draft !== result.draft));
  useEffect(() => {
    onPending(edited);
  }, [edited, onPending]);
  const open = Boolean(result);
  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  const rephrase = useCallback(
    async (style = null) => {
      setBusySince(Date.now());
      setError(null);
      setLastStyle(style);
      try {
        const res = await api(`/api/stories/${encodeURIComponent(storyId)}/rephrase`, { method: "POST", body: { text, ...(style ? { style } : {}), ...(card ? { card } : {}) }, timeoutMs: 60_000, redirectOn401: false });
        setResult(res.rephrase);
        setTitle(res.rephrase.title);
        setDraft(res.rephrase.draft);
        queueMicrotask(() => resultRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }));
      } catch (err) {
        setError(err);
      } finally {
        setBusySince(null);
      }
    },
    [storyId, text, card]
  );

  useEffect(() => {
    if (!autoStart || started.current || noAi || empty) return;
    started.current = true;
    // One-shot: a reload must not rephrase again.
    window.history.replaceState(window.history.state, "", window.location.pathname);
    queueMicrotask(() => rephrase(null));
  }, [autoStart, noAi, empty, rephrase]);

  async function save() {
    setSaving(true);
    const ok = await onSave({ title: title.trim(), finalText: draft.trim() });
    setSaving(false);
    if (ok) {
      setResult(null);
      onPending(false);
    }
  }

  const discard = () => {
    setResult(null);
    setError(null);
  };

  return (
    <section aria-labelledby="simple-coach-title" className="rounded-md border border-border bg-surface p-4" data-testid="simple-coach">
      <h2 id="simple-coach-title" className="text-[17px] font-semibold">AI coach</h2>
      {noAi ? (
        <p className="mt-1 text-[15px] text-muted" data-testid="simple-coach-unavailable">
          {notConfigured
            ? user?.isAdmin
              ? "AI isn't set up on this server yet. Add ANTHROPIC_API_KEY to both Railway services (web and worker), then redeploy."
              : "AI isn't set up on this server yet. The administrator needs to add the Anthropic API key. You can still write your final version yourself."
            : user?.isAdmin
              ? "Your AI budget is $0 a day. Open Admin → Users and set your budget, or clear it to use the admin default."
              : "AI help isn't available on your account today. You can still write your final version yourself."}
        </p>
      ) : (
        <>
          <p className="mt-1 text-[15px] text-muted">
            Get a suggested title, better ways to say your sentences, and a final draft in natural interview English. It doesn&apos;t add facts, and your own words are kept.
          </p>
          {!result ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button onClick={() => rephrase(null)} loading={busy} loadingLabel="Rephrasing…" disabled={empty}>
                {hasFinal ? "Rephrase again" : "Rephrase with AI coach"}
              </Button>
              {empty ? <p className="text-[14px] text-muted">Write or speak your story first.</p> : null}
            </div>
          ) : null}
          {busy ? (
            <p className="mt-3 flex items-center gap-2 text-[15px]" role="status" data-testid="rephrase-progress">
              <span className="spinner text-accent" aria-hidden="true" />
              {now - busySince > SLOW_AFTER_MS ? "Taking longer than usual. Please keep this page open." : "Rephrasing your story… usually under 20 seconds."}
            </p>
          ) : null}
        </>
      )}
      {error ? <ErrorAlert error={error} onRetry={() => rephrase(lastStyle)} onDismiss={() => setError(null)} className="mt-3" /> : null}

      {result ? (
        <div ref={resultRef} className="mt-4 scroll-mt-4 space-y-4" data-testid="rephrase-result">
          <TextField label="Suggested title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={STORY_LIMITS.title} helper="You can edit it." />

          {result.wordings.length ? (
            <div data-testid="rephrase-wordings">
              <h3 className="text-[16px] font-semibold">Better ways to say it</h3>
              <ul className="mt-2 space-y-2">
                {result.wordings.map((w, i) => (
                  <li key={`${i}:${w.better}`} className="rounded-sm border border-border bg-surface-2 p-3 text-[15px]">
                    <p className="text-muted break-anywhere">
                      <span className="font-semibold">You wrote:</span> {w.yours}
                    </p>
                    <p className="mt-1 break-anywhere">
                      <span className="font-semibold text-accent">Try:</span> <span className="font-semibold">{w.better}</span>
                    </p>
                    {w.why ? <p className="mt-0.5 text-[14px] text-muted break-anywhere">{w.why}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <CardFit fit={result.fit} tips={result.cardTips} tags={tags} onUseCard={onUseCard} />

          {result.newClaims.length ? (
            <Alert tone="warning" compact title="Check these before you save" className="break-anywhere">
              They aren&apos;t in your words: {result.newClaims.map((c) => `“${c}”`).join(", ")}. Keep them only if they&apos;re true, or edit them out of the draft.
            </Alert>
          ) : null}

          <TextArea
            label="Final draft (you can edit it)"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={STORY_LIMITS.text}
            minHeight={160}
            maxHeightVh={60}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={save} loading={saving} loadingLabel="Saving…" disabled={!draft.trim() || busy}>
              Save title and final version
            </Button>
            <Button variant="text" onClick={discard} disabled={saving}>
              Discard
            </Button>
          </div>
          <div>
            <p className="text-[14px] font-semibold">Not quite right? Try again:</p>
            <div className="mt-1 flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => rephrase(null)} disabled={busy || saving || empty}>
                Another version
              </Button>
              {Object.entries(REPHRASE_STYLES).map(([key, s]) => (
                <Button key={key} variant="secondary" onClick={() => rephrase(key)} disabled={busy || saving || empty}>
                  {s.label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Skill Mall card fit: "Good fit for Leadership", or "This sounds more like Conflict" with [Move to Conflict] and
 * [Also add to Conflict]; with no card, the cards this story fits. Plus tips for a stronger answer for the card.
 */
function CardFit({ fit, tips, tags, onUseCard }) {
  const [busyKey, setBusyKey] = useState(null);
  if (!fit || (!fit.card && !fit.best?.length)) return null;
  const label = fit.card ? storyTagLabel(fit.card) : null;
  const others = (fit.best ?? []).filter((k) => k !== fit.card && !tags.includes(k));
  const use = async (key, mode) => {
    if (!onUseCard) return;
    setBusyKey(`${mode}:${key}`);
    await onUseCard(key, mode);
    setBusyKey(null);
  };
  const tone = fit.verdict === "fits" ? "border-success/40 bg-success-soft" : fit.verdict === "no" ? "border-warning/40 bg-warning-soft" : "border-border bg-surface-2";
  return (
    <div className={`rounded-sm border p-3 text-[15px] ${tone}`} data-testid="rephrase-fit">
      <p className="font-semibold">
        {fit.card
          ? fit.verdict === "fits"
            ? `Good fit for ${label}.`
            : fit.verdict === "no"
              ? others.length
                ? `This sounds more like ${others.map(storyTagLabel).join(" or ")}.`
                : `This doesn't show ${label} much yet.`
              : `Partly fits ${label}.`
          : "Skill Mall cards this story fits:"}
      </p>
      {fit.reason ? <p className="mt-0.5 break-anywhere">{fit.reason}</p> : null}
      {others.length && onUseCard ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {others.map((k) =>
            fit.card ? (
              <span key={k} className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => use(k, "move")} loading={busyKey === `move:${k}`} disabled={Boolean(busyKey)}>
                  Move to {storyTagLabel(k)}
                </Button>
                <Button variant="text" onClick={() => use(k, "add")} loading={busyKey === `add:${k}`} disabled={Boolean(busyKey)}>
                  Also add to {storyTagLabel(k)}
                </Button>
              </span>
            ) : (
              <Button key={k} variant="secondary" onClick={() => use(k, "add")} loading={busyKey === `add:${k}`} disabled={Boolean(busyKey)}>
                Add to {storyTagLabel(k)}
              </Button>
            )
          )}
        </div>
      ) : null}
      {tips?.length ? (
        <div className="mt-2">
          <p className="font-semibold">Tips for a stronger {label} answer:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {tips.map((t) => (
              <li key={t} className="break-anywhere">{t}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
