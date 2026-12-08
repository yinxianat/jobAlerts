/**
 * The library fallback (DQ-1, DQ-2): curated prompts from the Story Bank catalog with generic thinking
 * steps, no AI example and no cost. Used when the user has no AI budget, the budget is reached, the feed
 * is paused, there are no preferences yet, or a generation failed. Server-only (hashing).
 */
import { createHash } from "node:crypto";
import { STORY_PROMPTS, STORY_TAG_BY_KEY } from "../catalog/stories.js";
import { LIBRARY_STEPS, LIBRARY_WHY } from "../catalog/feed.js";
import { normalizeQuestionText } from "./validate.js";

/**
 * sha256 of the normalised question text (the per-user dedupe key, FeedQuestion.textHash).
 * @param {string} text
 * @returns {string} hex
 */
export function questionHash(text) {
  return createHash("sha256").update(normalizeQuestionText(text)).digest("hex");
}

function stableOrder(seed, key) {
  return createHash("sha256").update(`${seed}:${key}`).digest("hex");
}

/**
 * Pick library questions the user hasn't seen. Prompts matching the preferred kinds come first, then
 * those matching preferred themes; the order is stable per (user, day, batch) so a retry picks the same.
 * @param {{kinds?:string[], themes?:string[]}|null} prefs
 * @param {{count:number, seenHashes:Set<string>, seed:string}} options
 * @returns {Array<{source:"library", kind:string, text:string, textHash:string, tags:string[], level:null, whyAsked:string, steps:string[], exampleAnswer:null, followUps:string[]}>}
 */
export function libraryQuestions(prefs, { count, seenHashes, seed }) {
  const kinds = prefs?.kinds?.length ? prefs.kinds : ["BEHAVIORAL", "TECHNICAL"];
  const themes = new Set(prefs?.themes ?? []);
  const pool = STORY_PROMPTS.filter((p) => kinds.includes(p.kind))
    .map((p) => ({ p, hash: questionHash(p.text) }))
    .filter(({ hash }) => !seenHashes.has(hash))
    .sort((a, b) => Number(themes.has(b.p.tag)) - Number(themes.has(a.p.tag)) || stableOrder(seed, a.p.key).localeCompare(stableOrder(seed, b.p.key)));
  // Alternate kinds when both are wanted, so a 3-question day isn't all one kind.
  const byKind = Object.fromEntries(kinds.map((k) => [k, pool.filter(({ p }) => p.kind === k)]));
  const out = [];
  for (let i = 0; out.length < count && kinds.some((k) => byKind[k].length); i += 1) {
    const k = kinds[i % kinds.length];
    const next = byKind[k].shift();
    if (next) out.push(next);
  }
  return out.map(({ p, hash }) => ({
    source: "library",
    kind: p.kind,
    text: p.text,
    textHash: hash,
    tags: [p.tag],
    level: null,
    whyAsked: `${LIBRARY_WHY}${STORY_TAG_BY_KEY[p.tag].hint.replace(/^You /, "a time you ").replace(/^A /, "a ")}`.slice(0, 160),
    steps: [...LIBRARY_STEPS[p.kind]],
    exampleAnswer: null,
    followUps: [],
  }));
}
