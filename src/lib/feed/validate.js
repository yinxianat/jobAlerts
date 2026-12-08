/**
 * Daily Questions feed validation (DQ-1, DQ-5, DQ-6). Pure (no Prisma, no Next), so the settings page
 * checks with exactly the rules the API uses. Every preference is a catalog key, except tech stack
 * items (a strict character pattern), target roles (a strict character pattern), and the guidance
 * note, which is control-stripped and capped; all free text is fenced again when it reaches a prompt.
 */
import { QUESTION_KINDS, isStoryTag } from "../catalog/stories.js";
import { FEED_LIMITS, FEED_RELEVANCE, ROLE_PATTERN, TECH_ITEM_PATTERN, isFeedLevel, isFeedbackReason, isIndustry } from "../catalog/feed.js";

// C0 controls except tab and newline, plus DEL. NUL is refused with a message, not stripped.
const CONTROL_CHARS = /[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const NUL_MESSAGE = "Your text contains a hidden character we can't save. Retype or re-paste it and try again.";

function fail(field, message) {
  return { ok: false, field, message };
}

/**
 * Normalise user text: CRLF/CR → LF and invisible control characters removed.
 * @param {string} value
 * @returns {string}
 */
export function cleanFeedText(value) {
  return String(value).replace(/\r\n?/g, "\n").replace(CONTROL_CHARS, "");
}

function optionalText(value, field, max, label) {
  if (value === undefined || value === null || value === "") return { value: null };
  if (typeof value !== "string") return fail(field, `${label} must be text.`);
  if (value.includes("\u0000")) return fail(field, NUL_MESSAGE);
  const clean = cleanFeedText(value).trim();
  if (clean.length > max) return fail(field, `Keep ${label.toLowerCase()} under ${max.toLocaleString("en-US")} characters.`);
  return { value: clean || null };
}

function chipList(value, { field, max, pattern, itemMax, label, tooMany }) {
  if (value === undefined || value === null) return { value: [] };
  if (!Array.isArray(value) || !value.every((s) => typeof s === "string")) return fail(field, `Add ${label} as a list of short words.`);
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    if (raw.includes("\u0000")) return fail(field, NUL_MESSAGE);
    const s = cleanFeedText(raw).replace(/\s+/g, " ").trim();
    if (!s) continue;
    if (s.length > itemMax) return fail(field, `Keep each item under ${itemMax} characters.`);
    if (!pattern.test(s)) return fail(field, `"${s.slice(0, 40)}" has characters we can't use here. Use letters, numbers and simple punctuation.`);
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  if (out.length > max) return fail(field, tooMany);
  return { value: out };
}

/**
 * Validate a full preferences document (PUT /api/feed/preferences). Missing keys take the defaults.
 * @param {object} body `{kinds, themes, techStack, level, industries, roles, perDay, guidance, paused}`; other keys are ignored
 * @returns {{ok:true, data:{kinds:string[], themes:string[], techStack:string[], level:string|null, industries:string[], roles:string[], perDay:number, guidance:string|null, paused:boolean}}|{ok:false, field:string, message:string}}
 */
export function validatePreferences(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  let kinds = b.kinds ?? QUESTION_KINDS;
  if (!Array.isArray(kinds) || !kinds.every((k) => QUESTION_KINDS.includes(k))) return fail("kinds", "Choose Behavioral, Technical or both.");
  kinds = QUESTION_KINDS.filter((k) => kinds.includes(k));
  if (!kinds.length) return fail("kinds", "Choose at least one: Behavioral or Technical.");

  const themesIn = b.themes ?? [];
  if (!Array.isArray(themesIn) || !themesIn.every(isStoryTag)) return fail("themes", "Choose themes from the list.");
  const themes = [...new Set(themesIn)];
  if (themes.length > FEED_LIMITS.maxThemes) return fail("themes", "Choose fewer themes.");

  const tech = chipList(b.techStack, {
    field: "techStack", max: FEED_LIMITS.maxTechStack, pattern: TECH_ITEM_PATTERN, itemMax: FEED_LIMITS.techItemMax, label: "technologies",
    tooMany: `Add up to ${FEED_LIMITS.maxTechStack} technologies.`,
  });
  if (tech.ok === false) return tech;

  const level = b.level === undefined || b.level === null || b.level === "" ? null : b.level;
  if (level !== null && !isFeedLevel(level)) return fail("level", "Choose a level from the list.");

  const indIn = b.industries ?? [];
  if (!Array.isArray(indIn) || !indIn.every(isIndustry)) return fail("industries", "Choose industries from the list.");
  const industries = [...new Set(indIn)];
  if (industries.length > FEED_LIMITS.maxIndustries) return fail("industries", `Choose up to ${FEED_LIMITS.maxIndustries} industries.`);

  const roles = chipList(b.roles, {
    field: "roles", max: FEED_LIMITS.maxRoles, pattern: ROLE_PATTERN, itemMax: FEED_LIMITS.roleMax, label: "roles",
    tooMany: `Add up to ${FEED_LIMITS.maxRoles} roles.`,
  });
  if (roles.ok === false) return roles;

  const perDay = b.perDay ?? FEED_LIMITS.perDayDefault;
  if (!Number.isInteger(perDay) || perDay < FEED_LIMITS.perDayMin || perDay > FEED_LIMITS.perDayMax) {
    return fail("perDay", `Choose from ${FEED_LIMITS.perDayMin} to ${FEED_LIMITS.perDayMax} questions a day.`);
  }
  const guidance = optionalText(b.guidance, "guidance", FEED_LIMITS.guidanceMax, "Your note");
  if (guidance.ok === false) return guidance;
  if (b.paused !== undefined && typeof b.paused !== "boolean") return fail("paused", "Send paused as true or false.");

  return {
    ok: true,
    data: { kinds, themes, techStack: tech.value, level, industries, roles: roles.value, perDay, guidance: guidance.value, paused: b.paused === true },
  };
}

/**
 * Validate feedback (PUT /api/feed/questions/:id/feedback).
 * @param {object} body `{relevance, reasons?, comment?}`
 * @returns {{ok:true, data:{relevance:string, reasons:string[], comment:string|null}}|{ok:false, field:string, message:string}}
 */
export function validateFeedback(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  if (!FEED_RELEVANCE.includes(b.relevance)) return fail("relevance", "Choose Relevant, Somewhat or Not relevant.");
  const reasonsIn = b.reasons ?? [];
  if (!Array.isArray(reasonsIn) || !reasonsIn.every(isFeedbackReason)) return fail("reasons", "Choose reasons from the list.");
  const comment = optionalText(b.comment, "comment", FEED_LIMITS.commentMax, "Your comment");
  if (comment.ok === false) return comment;
  return { ok: true, data: { relevance: b.relevance, reasons: [...new Set(reasonsIn)], comment: comment.value } };
}

/**
 * Validate the optional answer sent with a save (POST /api/feed/questions/:id/save).
 * @param {object} body `{answer?}`
 * @returns {{ok:true, answer:string}|{ok:false, field:string, message:string}} `answer` is "" when none
 */
export function validateSave(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const r = optionalText(b.answer, "answer", FEED_LIMITS.answerMax, "Your answer");
  if (r.ok === false) return r;
  return { ok: true, answer: r.value ?? "" };
}

/**
 * The text a question is deduplicated on: lowercased, punctuation removed, whitespace collapsed.
 * The server hashes this (sha256) into FeedQuestion.textHash.
 * @param {string} text
 * @returns {string}
 */
export function normalizeQuestionText(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * A title for the saved story: the question, at most 120 characters, cut on a word (DQ-3).
 * @param {string} question
 * @param {number} [max]
 * @returns {string}
 */
export function questionTitle(question, max = 120) {
  const flat = String(question ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  const words = (space > max / 2 ? cut.slice(0, space) : cut.slice(0, max - 1)).replace(/[\s,;:.\-–—]+$/, "");
  return `${words}…`;
}

/**
 * Preferences pre-filled from the profile, for a user who hasn't saved any (GET never writes).
 * Only values that pass the same validation are used.
 * @param {{skills?:string[], seniorities?:string[], titles?:string[]}|null} profile
 * @returns {{kinds:string[], themes:string[], techStack:string[], level:string|null, industries:string[], roles:string[], perDay:number, guidance:null, paused:false}}
 */
export function defaultPreferences(profile) {
  const pick = (xs, pattern, max, itemMax) => {
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(xs) ? xs : []) {
      const s = cleanFeedText(String(raw)).replace(/\s+/g, " ").trim();
      if (!s || s.length > itemMax || !pattern.test(s) || seen.has(s.toLowerCase())) continue;
      seen.add(s.toLowerCase());
      out.push(s);
      if (out.length >= max) break;
    }
    return out;
  };
  const level = (profile?.seniorities ?? []).find(isFeedLevel) ?? null;
  return {
    kinds: [...QUESTION_KINDS],
    themes: [],
    techStack: pick(profile?.skills, TECH_ITEM_PATTERN, FEED_LIMITS.maxTechStack, FEED_LIMITS.techItemMax),
    level,
    industries: [],
    roles: pick(profile?.titles, ROLE_PATTERN, FEED_LIMITS.maxRoles, FEED_LIMITS.roleMax),
    perDay: FEED_LIMITS.perDayDefault,
    guidance: null,
    paused: false,
  };
}
