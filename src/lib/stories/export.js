/**
 * Plain-text export of every story (SB-4 `GET /api/stories/export`), laid out for reading before
 * an interview: header, then each story with its details, the user's own words and the STAR
 * parts. Pure: the route loads the rows, this only formats. Empty fields are left out.
 */
import { QUESTION_KIND_LABEL, storyTagLabel } from "../catalog/stories.js";
import { STAR_FIELDS } from "./validate.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const RULE = "=".repeat(60);
const STAR_HEADING = { situation: "Situation", task: "Task", action: "Action", result: "Result" };

/**
 * @param {string|null|undefined} ym "YYYY-MM"
 * @returns {string} "March 2024", or "" when empty or malformed
 */
export function formatMonth(ym) {
  const m = typeof ym === "string" ? ym.match(/^(\d{4})-(\d{2})$/) : null;
  if (!m) return "";
  const name = MONTHS[Number(m[2]) - 1];
  return name ? `${name} ${m[1]}` : "";
}

/**
 * @param {string} localDate "YYYY-MM-DD"
 * @returns {string} the attachment filename, e.g. "careerplans-stories-2026-12-08.txt"
 */
export function exportFilename(localDate) {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(localDate) ? localDate : "export";
  return `careerplans-stories-${safe}.txt`;
}

function block(heading, text) {
  return text ? [heading, text, ""] : [];
}

/**
 * One story in STAR layout.
 * @param {object} s a Story row
 * @param {number} n its 1-based position
 * @returns {string}
 */
export function formatStory(s, n) {
  const where = [s.workplace, s.roleAtTime].filter(Boolean).join(" · ");
  const lines = [
    RULE,
    `${n}. ${s.title}${s.pinned ? "  [Pinned]" : ""}`,
    RULE,
    `Status: ${s.status === "READY" ? "Ready for interviews" : "Draft"}`,
    ...(s.happenedOn ? [`When: ${formatMonth(s.happenedOn)}`] : []),
    ...(where ? [`Where: ${where}`] : []),
    `Question kinds: ${(s.questionKinds ?? []).map((k) => QUESTION_KIND_LABEL[k] ?? k).join(", ") || "Behavioral"}`,
    ...(s.tags?.length ? [`Tags: ${s.tags.map(storyTagLabel).join(", ")}`] : []),
    ...(s.skills?.length ? [`Skills: ${s.skills.join(", ")}`] : []),
    ...(s.questionText ? [`Question: ${s.questionText}`] : []),
    "",
    ...(s.questionText
      ? block("Your answer (your own words)", s.originalText || "Not answered yet.")
      : block("Your story (your own words)", s.originalText)),
    ...block("Final version (simple view)", s.finalText),
    ...STAR_FIELDS.flatMap((f) => block(STAR_HEADING[f], s[f])),
    ...block("Impact", s.impact),
    // Coach Q&A (2026-12-10): the user's saved answers to the coach's follow-up questions.
    ...((s.answers ?? []).length ? ["Coach questions and your answers", ...s.answers.flatMap((a) => [`Q: ${a.question}`, `A: ${a.answer}`, ""])] : []),
  ];
  return lines.join("\n");
}

/**
 * The whole export file.
 * @param {object[]} stories Story rows, already in display order
 * @param {{exportedOn:string}} meta `exportedOn` is a "YYYY-MM-DD" local date
 * @returns {string} plain text ending in a newline
 */
export function formatStoriesExport(stories, { exportedOn }) {
  const [y, m, d] = String(exportedOn).split("-");
  const when = MONTHS[Number(m) - 1] ? `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}` : exportedOn;
  const count = stories.length === 1 ? "1 story" : `${stories.length} stories`;
  const header = [
    "CareerPlans: your work stories",
    `Exported ${when} · ${count}`,
    "This file has your private notes. Keep it somewhere safe.",
    "",
  ].join("\n");
  if (stories.length === 0) return `${header}\nNo stories yet.\n`;
  return `${header}\n${stories.map((s, i) => formatStory(s, i + 1)).join("\n")}`.replace(/\n*$/, "\n");
}
