/**
 * Story Bank v1 caps, validation, title derivation and excerpts (TEAM-BRIEF SB-1, SB-2, SB-4).
 * Pure (no Prisma, no Next), so the editor validates with exactly the rules the API uses and the
 * caps can never drift between the two (AHA rule 16). Messages are plain English and name the fix.
 */
import { STORY_MAX } from "../limits.js";
import { QUESTION_KINDS, STORY_PROMPT_BY_KEY, STORY_TAG_BY_KEY, isStoryPrompt, isStoryTag } from "../catalog/stories.js";

/** Caps from SB-2 (`text` reuses the app-wide STORY_MAX). */
export const STORY_LIMITS = Object.freeze({
  title: 120,
  text: STORY_MAX, // 8,000
  star: 3000,
  impact: 300,
  workplace: 120,
  roleAtTime: 120,
  tags: 10,
  skills: 20,
  skillChars: 40,
  excerpt: 160,
  search: 100,
  question: 300, // DQ-3: questionText from the Daily Questions feed
  perUser: 300,
});

/** Writes (create, edit, pin, delete) per user: 60 per 10 minutes (SB-4). */
export const STORY_WRITE_LIMIT = Object.freeze({ maxRequests: 60, windowMs: 10 * 60 * 1000 });

/** Derived titles are cut to this many characters (at a word boundary). */
export const DERIVED_TITLE_CHARS = 60;
/** Title used when the text has no words at all. */
export const UNTITLED = "Untitled story";
/** The earliest year accepted for "When did it happen?". */
export const EARLIEST_YEAR = 1950;

/** The four STAR fields, in order. */
export const STAR_FIELDS = Object.freeze(["situation", "task", "action", "result"]);

const STAR_LABEL = { situation: "Situation", task: "Task", action: "Action", result: "Result" };
// C0 controls except tab and newline, plus DEL (same set as src/lib/http.js; NUL is refused, not stripped).
const CONTROL_CHARS = /[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;
const fmt = (n) => n.toLocaleString("en-US");

/**
 * Normalise user text: CRLF/CR → LF and invisible control characters removed (NUL is kept so
 * the validator can refuse it with a clear message).
 * @param {string} value
 * @returns {string}
 */
export function cleanText(value) {
  return String(value).replace(/\r\n?/g, "\n").replace(CONTROL_CHARS, "");
}

/**
 * Title from the first words of the story (SB-1 quick capture): the first sentence of the first
 * line when it is short, otherwise the first words up to 60 characters plus "…".
 * @param {string} text the user's story text
 * @returns {string} never empty, at most STORY_LIMITS.title characters
 */
export function deriveTitle(text, questionText = null) {
  if (!cleanText(text ?? "").trim() && questionText) return deriveTitle(questionText);
  const firstLine = cleanText(text ?? "").replace(/\u0000/g, "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const line = firstLine.replace(/\s+/g, " ");
  if (!line) return UNTITLED;
  const sentence = line.match(/^(.+?[.!?])(\s|$)/)?.[1] ?? line;
  const pick = sentence.length <= DERIVED_TITLE_CHARS ? sentence : line;
  if (pick.length <= DERIVED_TITLE_CHARS) return pick.replace(/[.\s]+$/, "") || UNTITLED;
  const cut = pick.slice(0, DERIVED_TITLE_CHARS + 1);
  const space = cut.lastIndexOf(" ");
  const words = (space > 20 ? cut.slice(0, space) : cut.slice(0, DERIVED_TITLE_CHARS)).replace(/[\s,;:.\-–—]+$/, "");
  return `${words}…`;
}

/**
 * A one-paragraph excerpt for list cards: whitespace collapsed, at most `max` characters.
 * @param {string} text
 * @param {number} [max]
 * @returns {string}
 */
export function storyExcerpt(text, max = STORY_LIMITS.excerpt) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).trimEnd()}…`;
}

/**
 * @param {Date} [now]
 * @returns {string} the current month as "YYYY-MM" (UTC, which is never behind Pacific time)
 */
export function currentMonth(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

/**
 * Check a "YYYY-MM" month: well formed, not before 1950, not in the future.
 * @param {unknown} value
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isValidMonth(value, now = new Date()) {
  if (typeof value !== "string") return false;
  const m = value.match(MONTH_PATTERN);
  if (!m) return false;
  return Number(m[1]) >= EARLIEST_YEAR && value <= currentMonth(now);
}

function fail(field, message) {
  return { ok: false, field, message };
}

const NUL_MESSAGE = "Your text contains a hidden character we can't save. Retype or re-paste it and try again.";

/** @returns {{value:string|null}|{ok:false, field:string, message:string}} */
function optionalText(value, field, max, label) {
  if (value === null || value === "") return { value: null };
  if (typeof value !== "string") return fail(field, `${label} must be text.`);
  if (value.includes("\u0000")) return fail(field, NUL_MESSAGE);
  const clean = cleanText(value).trim();
  if (clean.length > max) return fail(field, `Keep ${label.toLowerCase()} under ${fmt(max)} characters.`);
  return { value: clean || null };
}

/** DQ-3: message when a question story's answer is needed (polish, or a story without a question). */
export const ANSWER_FIRST = "Write your answer first.";

// `allowEmpty` (DQ-3): an empty text is accepted (as "") only for a story that has a question.
function checkOriginalText(value, { allowEmpty = false } = {}) {
  if (allowEmpty && (value === "" || value === null || (typeof value === "string" && !cleanText(value).trim()))) return { value: "" };
  if (typeof value !== "string" || !cleanText(value).trim()) return fail("originalText", "Write a few words about what happened.");
  if (value.includes("\u0000")) return fail("originalText", NUL_MESSAGE);
  const clean = cleanText(value).trim();
  if (clean.length > STORY_LIMITS.text) return fail("originalText", `Keep your story under ${fmt(STORY_LIMITS.text)} characters.`);
  return { value: clean };
}

function checkTags(value) {
  if (value === null) return { value: [] };
  if (!Array.isArray(value)) return fail("tags", "Choose tags from the list.");
  if (!value.every(isStoryTag)) return fail("tags", "Choose tags from the list.");
  const unique = [...new Set(value)];
  if (unique.length > STORY_LIMITS.tags) return fail("tags", `Choose up to ${STORY_LIMITS.tags} tags.`);
  return { value: unique };
}

function checkKinds(value) {
  if (!Array.isArray(value) || !value.every((k) => QUESTION_KINDS.includes(k))) return fail("questionKinds", "Choose Behavioral, Technical or both.");
  const unique = QUESTION_KINDS.filter((k) => value.includes(k));
  if (unique.length === 0) return fail("questionKinds", "Choose at least one: Behavioral or Technical.");
  return { value: unique };
}

function checkSkills(value) {
  if (value === null) return { value: [] };
  if (!Array.isArray(value) || !value.every((s) => typeof s === "string")) return fail("skills", "Add skills as a list of short words.");
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    if (raw.includes("\u0000")) return fail("skills", NUL_MESSAGE);
    const s = cleanText(raw).replace(/\s+/g, " ").trim();
    if (!s) continue;
    if (s.length > STORY_LIMITS.skillChars) return fail("skills", `Keep each skill under ${STORY_LIMITS.skillChars} characters.`);
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  if (out.length > STORY_LIMITS.skills) return fail("skills", `Add up to ${STORY_LIMITS.skills} skills.`);
  return { value: out };
}

function checkPromptKey(value) {
  if (value === null || value === "") return { value: null };
  if (!isStoryPrompt(value)) return fail("promptKey", "That prompt isn't in the list. Pick another one.");
  return { value };
}

/**
 * Validate a quick capture (POST /api/stories). Only `originalText` is required. Defaults: an
 * empty title is derived from the text; a prompt adds its tag; question kinds follow the
 * prompt, else the tags' groups, else BEHAVIORAL.
 * DQ-3: with `questionText` (≤ 300), `originalText` may be empty and the title comes from the question.
 * @param {object} body `{originalText, title?, tags?, questionKinds?, promptKey?, questionText?}`; other keys are ignored
 * @returns {{ok:true, data:{originalText:string, title:string, tags:string[], questionKinds:string[], promptKey:string|null, questionText:string|null}}|{ok:false, field:string, message:string}}
 */
export function validateStoryCreate(body) {
  const b = body && typeof body === "object" ? body : {};
  const question = optionalText(b.questionText ?? null, "questionText", STORY_LIMITS.question, "The question");
  if (question.ok === false) return question;
  const text = checkOriginalText(b.originalText ?? (question.value ? "" : undefined), { allowEmpty: Boolean(question.value) });
  if (text.ok === false) return text;
  const title = optionalText(b.title ?? null, "title", STORY_LIMITS.title, "The title");
  if (title.ok === false) return title;
  const promptKey = checkPromptKey(b.promptKey ?? null);
  if (promptKey.ok === false) return promptKey;
  const prompt = promptKey.value ? STORY_PROMPT_BY_KEY[promptKey.value] : null;
  const tags = b.tags === undefined ? { value: prompt ? [prompt.tag] : [] } : checkTags(b.tags);
  if (tags.ok === false) return tags;
  let kinds;
  if (b.questionKinds === undefined || b.questionKinds === null) {
    const fromTags = QUESTION_KINDS.filter((k) => tags.value.some((t) => STORY_TAG_BY_KEY[t].group === k));
    kinds = { value: prompt ? [prompt.kind] : fromTags.length ? fromTags : ["BEHAVIORAL"] };
  } else kinds = checkKinds(b.questionKinds);
  if (kinds.ok === false) return kinds;
  return {
    ok: true,
    data: { originalText: text.value, title: title.value ?? deriveTitle(text.value, question.value), tags: tags.value, questionKinds: kinds.value, promptKey: promptKey.value, questionText: question.value },
  };
}

/**
 * Validate an edit (PATCH /api/stories/:id). Only keys present in `body` are changed. A cleared
 * title comes back as `title: null`, which the service replaces with one derived from the text.
 * @param {object} body any SB-2 user field: title, originalText, finalText (simple view), situation, task, action, result,
 *   impact, happenedOn, workplace, roleAtTime, tags, questionKinds, skills, status, pinned, promptKey
 * @param {{now?:Date, allowEmptyText?:boolean}} [options] `now` is a test seam for the "not in the future"
 *   check. `allowEmptyText` (DQ-3) lets `originalText` be "" (the service then requires a question).
 * @returns {{ok:true, changes:object}|{ok:false, field:string, message:string}}
 */
export function validateStoryPatch(body, { now = new Date(), allowEmptyText = false } = {}) {
  const b = body && typeof body === "object" ? body : {};
  const changes = {};
  const has = (k) => b[k] !== undefined;
  if (has("originalText")) {
    const r = checkOriginalText(b.originalText, { allowEmpty: allowEmptyText });
    if (r.ok === false) return r;
    changes.originalText = r.value;
  }
  const texts = [
    ["title", STORY_LIMITS.title, "The title"],
    ["finalText", STORY_LIMITS.text, "Your final version"],
    ...STAR_FIELDS.map((f) => [f, STORY_LIMITS.star, STAR_LABEL[f]]),
    ["impact", STORY_LIMITS.impact, "The impact"],
    ["workplace", STORY_LIMITS.workplace, "Where you worked"],
    ["roleAtTime", STORY_LIMITS.roleAtTime, "Your role"],
  ];
  for (const [field, max, label] of texts) {
    if (!has(field)) continue;
    const r = optionalText(b[field], field, max, label);
    if (r.ok === false) return r;
    changes[field] = r.value;
  }
  if (has("happenedOn")) {
    if (b.happenedOn === null || b.happenedOn === "") changes.happenedOn = null;
    else if (!isValidMonth(b.happenedOn, now)) return fail("happenedOn", "Pick a month and year that isn't in the future.");
    else changes.happenedOn = b.happenedOn;
  }
  for (const [field, check] of [["tags", checkTags], ["questionKinds", checkKinds], ["skills", checkSkills], ["promptKey", checkPromptKey]]) {
    if (!has(field)) continue;
    const r = check(b[field]);
    if (r.ok === false) return r;
    changes[field] = r.value;
  }
  if (has("status")) {
    if (b.status !== "DRAFT" && b.status !== "READY") return fail("status", "Choose Draft or Ready.");
    changes.status = b.status;
  }
  if (has("pinned")) {
    if (typeof b.pinned !== "boolean") return fail("pinned", "Send pinned as true or false.");
    changes.pinned = b.pinned;
  }
  if (Object.keys(changes).length === 0) return fail("originalText", "There's nothing to save. Change something first.");
  return { ok: true, changes };
}
