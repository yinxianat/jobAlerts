/**
 * Story Bank v2 (TEAM-BRIEF SB2-2..SB2-4) constants shared by the client and the server: feedback
 * chips, caps and limits. Pure, no imports. The catalogs are frozen for this builder, so the feedback
 * chips live here.
 */

/** Rounds per polish session (SB2-2): a 7th request is 409 `polish_round_limit`. */
export const POLISH_MAX_ROUNDS = 6;
/** Rounds kept in a stored session (admins can run more than 6; older rounds are dropped). */
export const SESSION_ROUNDS_STORED = 20;
/** Polish rounds per user per schedule-zone day, counted from AiCall rows (SB2-4). */
export const POLISH_DAILY_LIMIT = 20;
/** The whole synchronous polish request (draft + judge) must finish within this (orchestrator decision). */
export const POLISH_BUDGET_MS = 60_000;
/** The draft call's share of the budget; the judge gets what is left (at most JUDGE_MAX_MS). */
export const POLISH_DRAFT_MS = 45_000;
/** Upper bound for the independent judge call. */
export const JUDGE_MAX_MS = 15_000;
/** Don't start the judge with less time than this left: report `judgeUnavailable` instead. */
export const JUDGE_MIN_MS = 3_000;
/** Free-text feedback cap (SB2-2). */
export const FEEDBACK_TEXT_MAX = 2000;
/** Output caps enforced server-side by the schema validator (SB2-4). */
export const POLISH_CAPS = Object.freeze({
  title: 120, star: 3000, impact: 300, changes: 12, changeText: 600, why: 200, questions: 3, question: 200, tags: 10, claims: 12, claim: 200,
  // Coach v2 (2026-12-10): the coach's read of the raw story, sentences to add, and topics.
  reviewItems: 3, reviewItem: 200, suggestions: 4, suggestion: 300, topics: 3, topic: 160,
});

/** STAR parts a suggested sentence can belong to. */
export const SUGGESTION_PARTS = Object.freeze(["situation", "task", "action", "result", "impact"]);
/** The blank the coach writes where only the user knows the fact. */
export const BLANK = "___";

/** AiCall feature strings for Story Bank calls. The daily limit counts `polish`. */
export const STORY_AI_FEATURES = Object.freeze({ polish: "story.polish", judge: "story.judge" });

const chip = (key, label, instruction) => Object.freeze({ key, label, instruction });

/**
 * Feedback chips for "What do you think?" (SB2-2). `instruction` is what the model is told; it adds
 * no facts.
 * @type {ReadonlyArray<{key:string, label:string, instruction:string}>}
 */
export const FEEDBACK_CHIPS = Object.freeze([
  chip("more_precise", "More precise", "Make the wording more precise and specific, using only details the user gave."),
  chip("more_technical", "More technical", "Use more technical wording for the parts the user described technically. Do not add technologies they did not name."),
  chip("shorter", "Shorter", "Make it shorter. Keep the key points."),
  chip("emphasise_role", "Emphasise my role", "Make the user's own part clearer: what they personally did, with 'I'."),
  chip("add_result", "Focus on the result", "Give the result more weight, using only results the user stated. If none are stated, ask about it."),
  chip("simpler_english", "Simpler English", "Use simpler, common English words and shorter sentences."),
  chip("more_formal", "More formal", "Use a more formal, professional tone."),
]);

/** @type {readonly string[]} */
export const FEEDBACK_CHIP_KEYS = Object.freeze(FEEDBACK_CHIPS.map((c) => c.key));

/** @type {Readonly<Record<string, {key:string, label:string, instruction:string}>>} */
export const FEEDBACK_CHIP_BY_KEY = Object.freeze(Object.fromEntries(FEEDBACK_CHIPS.map((c) => [c.key, c])));

/** The STAR draft fields written into the story when a draft is saved. */
export const DRAFT_FIELDS = Object.freeze(["title", "situation", "task", "action", "result", "impact"]);

/**
 * Validate a polish request body (`POST /api/stories/:id/polish`).
 * @param {unknown} body `{feedback?:{chips?:string[], text?:string}}`
 * @returns {{ok:true, feedback:{chips:string[], text:string|null}}|{ok:false, field:string, message:string}}
 */
export function validatePolishRequest(body) {
  const fb = body && typeof body === "object" ? body.feedback : undefined;
  if (fb === undefined || fb === null) return { ok: true, feedback: { chips: [], text: null } };
  if (typeof fb !== "object" || Array.isArray(fb)) return { ok: false, field: "feedback", message: "Send feedback as chips and text." };
  const chips = fb.chips ?? [];
  if (!Array.isArray(chips) || !chips.every((c) => typeof c === "string" && FEEDBACK_CHIP_KEYS.includes(c))) {
    return { ok: false, field: "feedback", message: "Choose feedback from the list." };
  }
  let text = fb.text ?? null;
  if (text !== null) {
    if (typeof text !== "string" || text.includes("\u0000")) return { ok: false, field: "feedbackText", message: "Feedback must be plain text." };
    text = text.replace(/\r\n?/g, "\n").replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
    if (text.length > FEEDBACK_TEXT_MAX) return { ok: false, field: "feedbackText", message: `Keep your feedback under ${FEEDBACK_TEXT_MAX.toLocaleString("en-US")} characters.` };
    text = text || null;
  }
  return { ok: true, feedback: { chips: FEEDBACK_CHIP_KEYS.filter((k) => chips.includes(k)), text } };
}

/**
 * Validate a save request (`POST /api/stories/:id/polish/accept`).
 * @param {unknown} body `{round?:number, keep?:string[], remove?:string[]}`
 * @returns {{ok:true, round:number|null, keep:string[], remove:string[]}|{ok:false, field:string, message:string}}
 */
export function validateAcceptRequest(body) {
  const b = body && typeof body === "object" ? body : {};
  const list = (v) => v === undefined || v === null ? [] : Array.isArray(v) && v.length <= 50 && v.every((s) => typeof s === "string" && s.length <= 500) ? v : null;
  const keep = list(b.keep);
  const remove = list(b.remove);
  if (!keep) return { ok: false, field: "keep", message: "Send the claims to keep as a list." };
  if (!remove) return { ok: false, field: "remove", message: "Send the claims to remove as a list." };
  let round = null;
  if (b.round !== undefined && b.round !== null) {
    if (!Number.isInteger(b.round) || b.round < 1 || b.round > 10_000) return { ok: false, field: "round", message: "Choose a draft round from this session." };
    round = b.round;
  }
  return { ok: true, round, keep, remove };
}

/**
 * Claims still waiting for Keep or Remove.
 * @param {Array<{text:string}>} claims
 * @param {Record<string, "keep"|"remove">} decisions claim text → decision
 * @returns {number}
 */
export function unresolvedCount(claims, decisions) {
  return (claims ?? []).filter((c) => decisions?.[c.text] !== "keep" && decisions?.[c.text] !== "remove").length;
}

/**
 * The session as stored, or null when there is none. `total` counts every round of the session;
 * only the last SESSION_ROUNDS_STORED are kept (admins may go past 6, ADMIN LIMIT POLICY).
 * @param {unknown} raw Story.polishSession
 * @returns {{status:"OPEN", total:number, rounds:Array<object>}|null}
 */
export function readSession(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.rounds) || raw.rounds.length === 0) return null;
  const rounds = raw.rounds.slice(-SESSION_ROUNDS_STORED);
  const total = Number.isInteger(raw.total) && raw.total >= rounds.length ? raw.total : rounds.length;
  return { status: "OPEN", total, rounds };
}

/**
 * Index into `session.rounds` for a round number (numbers count every round, stored or not).
 * @param {{total:number, rounds:Array<object>}} session
 * @param {number} n 1-based round number
 * @returns {number} -1 when that round isn't stored
 */
export function roundIndex(session, n) {
  const i = session.rounds.length - 1 - (session.total - n);
  return i >= 0 && i < session.rounds.length ? i : -1;
}

/**
 * API shape of a session: the rounds plus `round` (the latest number) and `maxRounds`.
 * @param {unknown} raw Story.polishSession
 * @returns {{status:"OPEN", round:number, maxRounds:number, rounds:Array<object>}|null}
 */
export function sessionView(raw) {
  const s = readSession(raw);
  if (!s) return null;
  return { status: s.status, round: s.total, maxRounds: POLISH_MAX_ROUNDS, rounds: s.rounds };
}
