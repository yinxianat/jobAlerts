/**
 * Seniority derived deterministically from a job title (plan §6 `JobPosting.seniority`).
 * Pure, no imports.
 */

/** Rank on one scale; management levels sit beside the matching IC levels. */
export const SENIORITY_RANK = Object.freeze({ INTERN: 0, ENTRY: 1, MID: 2, SENIOR: 3, STAFF: 4, MANAGER: 4, PRINCIPAL: 5, DIRECTOR: 5, EXECUTIVE: 6 });

const RULES = [
  ["INTERN", /\b(intern|internship|co-?op|apprentice)\b/],
  ["EXECUTIVE", /\b(chief|cto|cio|ciso|ceo|vp|svp|evp|vice president)\b/],
  ["DIRECTOR", /\b(director|head of)\b/],
  ["MANAGER", /\b(manager|mgr)\b/],
  ["PRINCIPAL", /\b(principal|distinguished|fellow)\b/],
  ["STAFF", /\bstaff\b/],
  ["SENIOR", /\b(senior|sr\.?|lead|iii|iv|level 3|l5)\b/],
  ["ENTRY", /\b(junior|jr\.?|entry[- ]level|new grad|graduate|associate)\b|(\s|^)i$|\bi\b(?=\s*[-,(]|$)|\blevel 1\b/],
  ["MID", /\b(ii|mid[- ]level|level 2|intermediate)\b/],
];

/**
 * @param {string|null|undefined} title
 * @returns {string} Seniority enum value
 */
export function deriveSeniority(title) {
  const t = String(title ?? "").toLowerCase();
  if (!t) return "UNKNOWN";
  // "Product Manager" and "Program Manager" are roles, not management levels.
  const roleOnly = t.replace(/\b(product|program|project|account|community|office)\s+manager\b/g, "$1 role");
  for (const [level, re] of RULES) if (re.test(roleOnly)) return level;
  return "UNKNOWN";
}
