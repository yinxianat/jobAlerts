/**
 * Deterministic posting scoring (plan §11.3). Pure: no DB, no clock.
 *   score = title (0–45) + skills (0–25) + seniority (0–15) + location/workplace (0–15)
 * Hard filters hide a posting whatever its score: an exclude keyword in the title; outside
 * every profile location and not remote-compatible; on-site when the profile turns on-site
 * off; a published salary whose top is below the profile floor (postings without a salary are
 * never hidden for salary). A score under MATCH_BORDERLINE_MIN is hidden but kept.
 */
import { deriveRoleFamily, familiesAdjacent } from "../catalog/role-families.js";
import { SENIORITY_RANK } from "../catalog/seniority.js";
import { skillPattern } from "../catalog/skills.js";
import { stateCode, textMentionsState } from "../catalog/locations.js";
import { MATCH_BORDERLINE_MIN } from "../catalog/index.js";

/** Profile skills counted toward a full skills score (a long skill list must not dilute it). */
export const SKILLS_FOR_FULL_SCORE = 6;

const LEVEL_WORDS = /\b(senior|sr\.?|junior|jr\.?|staff|principal|lead|intern|associate|entry[- ]level|mid[- ]level|i{1,3}|iv|[1-5])\b/g;

function normTitle(t) {
  return String(t ?? "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[,/|–—-]+/g, " ")
    .replace(LEVEL_WORDS, " ")
    .replace(/[^a-z0-9+#. ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function containsPhrase(haystack, needle) {
  if (!needle) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

function titleScore(posting, profile) {
  const pTitle = normTitle(posting.title);
  for (const wanted of profile.titles ?? []) {
    const w = normTitle(wanted);
    if (w && (pTitle === w || containsPhrase(pTitle, w))) return { points: 45, reason: `Title matches ${String(wanted).trim()}` };
  }
  const family = posting.roleFamily || deriveRoleFamily(posting.title);
  const families = new Set([...(profile.roleFamilies ?? []), ...(profile.titles ?? []).map(deriveRoleFamily)].filter((k) => k && k !== "other"));
  if (family !== "other" && families.has(family)) return { points: 30, reason: "Same kind of role as your titles" };
  if (family !== "other" && [...families].some((k) => familiesAdjacent(k, family))) return { points: 15, reason: "Related to the roles you want" };
  return { points: 0, reason: null };
}

function skillsScore(posting, profile) {
  const skills = [...new Set((profile.skills ?? []).map((s) => String(s).trim()).filter(Boolean))];
  if (skills.length === 0) return { points: 0, reason: null };
  const text = `${posting.title ?? ""}\n${posting.department ?? ""}\n${posting.descriptionText ?? ""}`;
  const found = skills.filter((s) => skillPattern(s).test(text));
  if (found.length === 0) return { points: 0, reason: null };
  const share = Math.min(1, found.length / Math.min(skills.length, SKILLS_FOR_FULL_SCORE));
  return { points: Math.round(25 * share), reason: `Skills: ${found.slice(0, 5).join(", ")}` };
}

function seniorityScore(posting, profile) {
  const wanted = profile.seniorities ?? [];
  const level = posting.seniority ?? "UNKNOWN";
  if (wanted.length === 0 || level === "UNKNOWN") return { points: 8, reason: null };
  if (wanted.includes(level)) return { points: 15, reason: "Seniority matches" };
  const rank = SENIORITY_RANK[level];
  const adjacent = wanted.some((w) => SENIORITY_RANK[w] !== undefined && rank !== undefined && Math.abs(SENIORITY_RANK[w] - rank) === 1);
  return adjacent ? { points: 8, reason: "Seniority is one level off" } : { points: 0, reason: null };
}

function remoteCompatible(posting) {
  if (posting.workplace === "REMOTE") return true;
  if (posting.workplace === "UNKNOWN") return /\b(remote|anywhere|telework)\b/i.test(posting.locationText ?? "");
  return false;
}

function locationMatch(posting, profile) {
  const text = `${posting.locationText ?? ""} ${(Array.isArray(posting.locations) ? posting.locations : []).map((l) => [l?.city, l?.state, l?.name].filter(Boolean).join(" ")).join(" ")}`;
  let best = 0;
  for (const loc of Array.isArray(profile.locations) ? profile.locations : []) {
    const code = stateCode(loc?.state);
    const city = String(loc?.city ?? "").trim().toLowerCase();
    const stateHit = code ? textMentionsState(text, code) : false;
    const cityHit = city ? text.toLowerCase().includes(city) : false;
    if (cityHit && (stateHit || !code)) best = Math.max(best, 2);
    else if (stateHit && !city) best = Math.max(best, 2);
    else if (stateHit) best = Math.max(best, 1);
  }
  return best;
}

function locationScore(posting, profile) {
  const locs = Array.isArray(profile.locations) ? profile.locations.filter((l) => l && (l.city || l.state)) : [];
  const remoteOk = profile.remoteOk !== false;
  const onsiteOk = profile.onsiteOk !== false;
  const isRemote = remoteCompatible(posting);
  const where = posting.locationText ? ` (${posting.locationText})` : "";

  if (posting.workplace === "ONSITE" && !onsiteOk) return { hide: "On-site role, and your profile is remote only" };
  // "Remote (US)" already says remote: don't wrap it again (R2-16, QA-8).
  if (isRemote && remoteOk) return { points: 15, reason: /\bremote\b/i.test(posting.locationText ?? "") ? posting.locationText.trim() : `Remote${where}` };
  const match = locs.length ? locationMatch(posting, profile) : 0;
  if (match > 0) {
    const kind = posting.workplace === "HYBRID" ? "Hybrid" : posting.workplace === "ONSITE" ? "On-site" : "Location";
    if (!onsiteOk && posting.workplace === "HYBRID") return { points: 0, reason: null };
    return { points: match === 2 ? 15 : 10, reason: `${kind} in your area${where}` };
  }
  if (locs.length > 0) return isRemote ? { points: 0, reason: null } : { hide: "Outside your locations and not remote" };
  // No locations in the profile: any on-site location is acceptable.
  return { points: onsiteOk ? 10 : 0, reason: null };
}

const ANNUAL = { YEAR: 1, YEARLY: 1, ANNUAL: 1, HOUR: 2080, HOURLY: 2080, MONTH: 12, MONTHLY: 12, WEEK: 52, WEEKLY: 52, BIWEEKLY: 26, DAY: 260 };

function annualTop(posting) {
  const top = posting.salaryMax ?? posting.salaryMin;
  if (!Number.isFinite(top) || top <= 0) return null;
  const period = String(posting.salaryPeriod ?? "").toUpperCase().replace(/^PER[\s-]*/, "").replace(/[^A-Z]/g, "");
  const factor = ANNUAL[period] ?? Object.entries(ANNUAL).find(([k]) => period.includes(k))?.[1] ?? (top < 1000 ? 2080 : 1);
  return top * factor;
}

/**
 * Score one posting for one profile.
 * @param {{title:string, descriptionText?:string|null, department?:string|null, locationText?:string|null,
 *   locations?:object[]|null, workplace?:string, salaryMin?:number|null, salaryMax?:number|null,
 *   salaryPeriod?:string|null, seniority?:string, roleFamily?:string|null}} posting
 * @param {{titles?:string[], roleFamilies?:string[], skills?:string[], seniorities?:string[],
 *   locations?:object[], remoteOk?:boolean, onsiteOk?:boolean, salaryMin?:number|null, excludeKeywords?:string[]}} profile
 * @returns {{score:number, reasons:{kind:string, text:string}[], hidden:boolean, hiddenReason?:string}}
 */
export function scorePosting(posting, profile) {
  const reasons = [];
  const title = titleScore(posting, profile);
  if (title.reason) reasons.push({ kind: "title", text: title.reason });
  const skills = skillsScore(posting, profile);
  if (skills.reason) reasons.push({ kind: "skill", text: skills.reason });
  const seniority = seniorityScore(posting, profile);
  if (seniority.reason) reasons.push({ kind: "seniority", text: seniority.reason });
  const location = locationScore(posting, profile);
  if (location.reason) reasons.push({ kind: "location", text: location.reason });
  const score = Math.max(0, Math.min(100, title.points + skills.points + seniority.points + (location.points ?? 0)));

  const lowerTitle = String(posting.title ?? "").toLowerCase();
  const excluded = (profile.excludeKeywords ?? []).map((k) => String(k).trim().toLowerCase()).filter(Boolean).find((k) => lowerTitle.includes(k));
  if (excluded) return { score, reasons, hidden: true, hiddenReason: `Title contains "${excluded}" (excluded in your profile)` };
  if (location.hide) return { score, reasons, hidden: true, hiddenReason: location.hide };
  const floor = Number(profile.salaryMin);
  const top = annualTop(posting);
  if (Number.isFinite(floor) && floor > 0 && top !== null && top < floor) {
    return { score, reasons, hidden: true, hiddenReason: "Published salary is below your minimum" };
  }
  if (score < MATCH_BORDERLINE_MIN) return { score, reasons, hidden: true, hiddenReason: "Low match" };
  return { score, reasons, hidden: false };
}
