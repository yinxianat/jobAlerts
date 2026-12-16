/**
 * Story editor form helpers (SB-6): API story ⇄ form state, the dirty check behind the
 * unsaved-changes guard, and per-field validation with the same rules as the API
 * (`validateStoryPatch`). Pure, so it is unit tested without a browser.
 */
import { EARLIEST_YEAR, STAR_FIELDS, validateStoryPatch } from "./validate.js";

const TEXT_FIELDS = ["title", "originalText", "finalText", ...STAR_FIELDS, "impact", "workplace", "roleAtTime"];

/**
 * @param {object} story the API story
 * @returns {object} editor form state (strings for text, "" for empty; year and month split)
 */
export function toForm(story) {
  const form = {};
  for (const f of TEXT_FIELDS) form[f] = story?.[f] ?? "";
  const [year = "", month = ""] = typeof story?.happenedOn === "string" ? story.happenedOn.split("-") : [];
  form.happenedYear = year;
  form.happenedMonth = month;
  form.tags = [...(story?.tags ?? [])];
  form.questionKinds = [...(story?.questionKinds ?? ["BEHAVIORAL"])];
  form.skills = [...(story?.skills ?? [])];
  form.ready = story?.status === "READY";
  // DQ-3: read-only; a story saved from a question may have an empty answer.
  form.questionText = story?.questionText ?? "";
  return form;
}

/**
 * @param {object} form
 * @returns {string|null|undefined} "YYYY-MM", null for neither part, undefined when only one part is set
 */
export function formMonth(form) {
  if (!form.happenedYear && !form.happenedMonth) return null;
  if (!form.happenedYear || !form.happenedMonth) return undefined;
  return `${form.happenedYear}-${form.happenedMonth}`;
}

/**
 * The PATCH body for the whole form (every editable field).
 * @param {object} form
 * @returns {object}
 */
export function toPatch(form) {
  const body = {};
  for (const f of TEXT_FIELDS) body[f] = form[f];
  body.happenedOn = formMonth(form) ?? null;
  body.tags = form.tags;
  body.questionKinds = form.questionKinds;
  body.skills = form.skills;
  body.status = form.ready ? "READY" : "DRAFT";
  return body;
}

/**
 * @param {object|null} form
 * @param {object|null} saved the form state last loaded or saved
 * @returns {boolean} true when the form has changes that aren't saved
 */
export function isDirty(form, saved) {
  if (!form || !saved) return false;
  const norm = (f) => JSON.stringify({ ...toPatch(f), ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, String(f[k] ?? "").trim()])) });
  return norm(form) !== norm(saved);
}

/**
 * Validate every field separately, so the editor can show all problems at once. A story with a
 * question (DQ-3) may keep its answer empty.
 * @param {object} form
 * @param {{now?:Date}} [options]
 * @returns {Record<string, string>} field → message; empty when the form can be saved
 */
export function validateForm(form, { now = new Date() } = {}) {
  const errors = {};
  const body = toPatch(form);
  for (const [field, value] of Object.entries(body)) {
    if (field === "happenedOn") continue;
    const r = validateStoryPatch({ [field]: value }, { now, allowEmptyText: Boolean(form.questionText) });
    if (!r.ok) errors[r.field] = r.message;
  }
  const month = formMonth(form);
  if (month === undefined) errors.happenedOn = "Pick both a month and a year, or neither.";
  else if (month !== null) {
    const r = validateStoryPatch({ happenedOn: month }, { now });
    if (!r.ok) errors.happenedOn = r.message;
  }
  return errors;
}

/**
 * Year options for "When did it happen?", newest first.
 * @param {Date} [now]
 * @returns {string[]}
 */
export function yearOptions(now = new Date()) {
  const out = [];
  for (let y = now.getUTCFullYear(); y >= EARLIEST_YEAR; y -= 1) out.push(String(y));
  return out;
}
