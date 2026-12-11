/**
 * Coach Q&A (owner request 2026-12-10), shared by the client and the server: the coach asks follow-up
 * questions about a story, the user answers (typing or voice), may ask the coach to rephrase an answer,
 * and saves it. Saved answers are the user's own words. Pure, no imports.
 */

export const ANSWER_LIMITS = Object.freeze({
  /** Saved answers per story. */
  perStory: 30,
  question: 300,
  answer: 3000,
  /** Follow-up questions kept waiting on a story. */
  pending: 6,
  /** Questions one "Ask me more" call returns. */
  ask: 3,
});

/** AI calls per user per schedule-zone day (admins are exempt, ADMIN LIMIT POLICY). */
export const QA_DAILY_LIMITS = Object.freeze({ rephrase: 60, ask: 30 });

/** AiCall feature strings. */
export const QA_AI_FEATURES = Object.freeze({ rephrase: "story.rephrase", ask: "story.questions" });

const CONTROL = /[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function cleanText(v, { field, max, label, required = true }) {
  if (v === undefined || v === null || v === "") {
    return required ? { ok: false, field, message: `Write ${label} first.` } : { ok: true, value: null };
  }
  if (typeof v !== "string" || v.includes("\u0000")) return { ok: false, field, message: `${label[0].toUpperCase()}${label.slice(1)} must be plain text.` };
  const value = v.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
  if (!value) return required ? { ok: false, field, message: `Write ${label} first.` } : { ok: true, value: null };
  if (value.length > max) return { ok: false, field, message: `Keep ${label} under ${max.toLocaleString("en-US")} characters.` };
  return { ok: true, value };
}

/**
 * Validate a saved answer (`POST /api/stories/:id/answers`, and PATCH with `partial`).
 * @param {unknown} body `{question, answer, originalAnswer?}`
 * @param {{partial?:boolean}} [options] PATCH: only `answer` may change
 * @returns {{ok:true, value:{question?:string, answer:string, originalAnswer?:string|null}}|{ok:false, field:string, message:string}}
 */
export function validateAnswer(body, { partial = false } = {}) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const answer = cleanText(b.answer, { field: "answer", max: ANSWER_LIMITS.answer, label: "your answer" });
  if (!answer.ok) return answer;
  if (partial) return { ok: true, value: { answer: answer.value } };
  const question = cleanText(b.question, { field: "question", max: ANSWER_LIMITS.question, label: "the question" });
  if (!question.ok) return question;
  const original = cleanText(b.originalAnswer, { field: "originalAnswer", max: ANSWER_LIMITS.answer, label: "your original answer", required: false });
  if (!original.ok) return original;
  // Only keep the original when it differs (the user saved a rephrase).
  const originalAnswer = original.value && original.value !== answer.value ? original.value : null;
  return { ok: true, value: { question: question.value, answer: answer.value, originalAnswer } };
}

/**
 * Validate a rephrase request (`POST /api/stories/:id/answers/rephrase`).
 * @param {unknown} body `{question, answer}`
 * @returns {{ok:true, value:{question:string, answer:string}}|{ok:false, field:string, message:string}}
 */
export function validateRephrase(body) {
  const v = validateAnswer(body);
  return v.ok ? { ok: true, value: { question: v.value.question, answer: v.value.answer } } : v;
}

/**
 * Normalise a question for "already asked" checks.
 * @param {string} q
 * @returns {string}
 */
export function questionKey(q) {
  return String(q ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
