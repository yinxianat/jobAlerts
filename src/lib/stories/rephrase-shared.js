/**
 * Simple story view (owner request 2026-12-16, TEAM-BRIEF "SIMPLE STORY VIEW"): constants and the request
 * validator shared by the client and the server. Pure, no imports beyond validate.js.
 *
 * The flow: the user writes or speaks their story any way they like → "Rephrase with AI coach" → a suggested
 * title, better wordings (your words → a better way to say it, and why) and a final draft → the user edits and
 * saves the title and the final version (`Story.finalText`). Nothing is saved by the rephrase itself.
 */
import { STORY_LIMITS, cleanText } from "./validate.js";
import { isStoryTag } from "../catalog/stories.js";

/** Output caps, enforced by the schema validator. */
export const REPHRASE_CAPS = Object.freeze({ title: 80, draft: 4000, wordings: 8, wording: 300, why: 160 });
/** Rephrases per user per schedule-zone day, counted from AiCall rows. Admins are exempt (ADMIN LIMIT POLICY). */
export const REPHRASE_DAILY_LIMIT = 30;
/** AiCall feature string. */
export const REPHRASE_AI_FEATURE = "story.rephrase";
/** The synchronous request must finish within this. */
export const REPHRASE_DEADLINE_MS = 45_000;

/** Optional style for "Try again". `instruction` is what the model is told (our fixed words, never user text). */
export const REPHRASE_STYLES = Object.freeze({
  simpler: { label: "Simpler English", instruction: "Use simpler, common English words and shorter sentences." },
  shorter: { label: "Shorter", instruction: "Make it shorter: keep only the key points." },
  professional: { label: "More professional", instruction: "Use a more professional interview tone, still natural when spoken." },
});

/** The view the story page opens in, remembered per browser. */
export const STORY_VIEW_STORAGE = "cp.storyView";
export const STORY_VIEWS = Object.freeze(["simple", "full"]);

/**
 * `POST /api/stories/:id/rephrase {text, style?, card?}`. `text` is what the user has on screen now (it may not be
 * saved yet), so they can rephrase before saving. `card` (Skill Mall, a card = story tag key) asks the coach
 * whether the story fits that card.
 * @param {unknown} body
 * @returns {{ok:true, value:{text:string, style:string|null, card:string|null}}|{ok:false, field:string, message:string}}
 */
export function validateRephraseRequest(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  if (typeof b.text !== "string" || b.text.includes("\u0000")) return { ok: false, field: "text", message: "Write a few words about what happened." };
  const text = cleanText(b.text).trim();
  if (!text) return { ok: false, field: "text", message: "Write a few words about what happened." };
  if (text.length > STORY_LIMITS.text) return { ok: false, field: "text", message: `Keep your story under ${STORY_LIMITS.text.toLocaleString("en-US")} characters.` };
  const style = b.style ?? null;
  if (style !== null && !Object.hasOwn(REPHRASE_STYLES, style)) return { ok: false, field: "style", message: "Choose a style from the list." };
  const card = b.card ?? null;
  if (card !== null && !isStoryTag(card)) return { ok: false, field: "card", message: "Choose a card from the Skill Mall." };
  return { ok: true, value: { text, style, card } };
}
