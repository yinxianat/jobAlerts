/**
 * The matching profile (plan §11.1): validation against the same catalogs the scorer reads
 * (Leeway rule 11), the profile hash, and saving with a `match.rescore` when the hash changes.
 */
import { createHash } from "node:crypto";
import prisma from "../db.js";
import { enqueue } from "../jobs/queue.js";
import { ENUMS, PRIORITY, WORK_TYPES } from "../catalog/index.js";
import { ROLE_FAMILY_KEYS, deriveRoleFamily } from "../catalog/role-families.js";
import { stateCode } from "../catalog/locations.js";
import { PROFILE_TITLES_MAX, PROFILE_TITLE_CHARS, SKILLS_MAX, SKILL_CHARS } from "../limits.js";

export const LOCATIONS_MAX = 10;
export const EXCLUDE_MAX = 30;
export const EXCLUDE_CHARS = 40;
export const CITY_CHARS = 80;
export const RADIUS_MAX = 500;
export const SALARY_MAX = 10_000_000;

/** @returns {object} the defaults returned when a user has no profile yet */
export function emptyProfile() {
  return { titles: [], roleFamilies: [], skills: [], seniorities: [], locations: [], remoteOk: true, onsiteOk: true, salaryMin: null, excludeKeywords: [] };
}

/**
 * sha1 of the matching-relevant fields (plan §6).
 * @param {object} p
 * @returns {string}
 */
export function profileHash(p) {
  const relevant = {
    titles: [...p.titles].map((s) => s.toLowerCase()).sort(),
    roleFamilies: [...p.roleFamilies].sort(),
    skills: [...p.skills].map((s) => s.toLowerCase()).sort(),
    seniorities: [...p.seniorities].sort(),
    locations: p.locations,
    remoteOk: p.remoteOk,
    onsiteOk: p.onsiteOk,
    salaryMin: p.salaryMin,
    excludeKeywords: [...p.excludeKeywords].map((s) => s.toLowerCase()).sort(),
  };
  return createHash("sha1").update(JSON.stringify(relevant)).digest("hex");
}

function cleanText(value, max) {
  if (typeof value !== "string" || value.includes("\u0000")) return null;
  const t = value.replace(/[\u0001-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return t && t.length <= max ? t : null;
}

function stringList(value, { maxItems, maxChars, field, label }) {
  if (value === undefined) return { ok: true, value: [] };
  if (!Array.isArray(value) || value.length > maxItems) return { ok: false, field, message: `Add up to ${maxItems} ${label}.` };
  const out = [];
  for (const v of value) {
    const t = cleanText(v, maxChars);
    if (!t) return { ok: false, field, message: `Each of your ${label} must be 1–${maxChars} characters.` };
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return { ok: true, value: out };
}

/**
 * Validate a full profile body (PUT semantics).
 * @param {object} body
 * @returns {{ok:true, profile:object}|{ok:false, field:string, message:string}}
 */
export function validateProfile(body) {
  const b = body && typeof body === "object" ? body : {};
  const titles = stringList(b.titles, { maxItems: PROFILE_TITLES_MAX, maxChars: PROFILE_TITLE_CHARS, field: "titles", label: "titles" });
  if (!titles.ok) return titles;
  const skills = stringList(b.skills, { maxItems: SKILLS_MAX, maxChars: SKILL_CHARS, field: "skills", label: "skills" });
  if (!skills.ok) return skills;
  const exclude = stringList(b.excludeKeywords, { maxItems: EXCLUDE_MAX, maxChars: EXCLUDE_CHARS, field: "excludeKeywords", label: "exclude keywords" });
  if (!exclude.ok) return exclude;

  let roleFamilies = [];
  if (b.roleFamilies !== undefined) {
    if (!Array.isArray(b.roleFamilies) || b.roleFamilies.some((k) => !ROLE_FAMILY_KEYS.includes(k))) {
      return { ok: false, field: "roleFamilies", message: "Pick role families from the list." };
    }
    roleFamilies = [...new Set(b.roleFamilies)];
  }
  if (roleFamilies.length === 0) roleFamilies = [...new Set(titles.value.map(deriveRoleFamily).filter((k) => k !== "other"))];

  let seniorities = [];
  if (b.seniorities !== undefined) {
    if (!Array.isArray(b.seniorities) || b.seniorities.some((s) => !ENUMS.Seniority.includes(s) || s === "UNKNOWN")) {
      return { ok: false, field: "seniorities", message: "Pick seniority levels from the list." };
    }
    seniorities = [...new Set(b.seniorities)];
  }

  const locations = [];
  if (b.locations !== undefined) {
    if (!Array.isArray(b.locations) || b.locations.length > LOCATIONS_MAX) return { ok: false, field: "locations", message: `Add up to ${LOCATIONS_MAX} locations.` };
    for (const loc of b.locations) {
      if (!loc || typeof loc !== "object") return { ok: false, field: "locations", message: "Each location needs a city or a state." };
      const city = loc.city === undefined || loc.city === null || loc.city === "" ? null : cleanText(loc.city, CITY_CHARS);
      const state = loc.state === undefined || loc.state === null || loc.state === "" ? null : stateCode(loc.state);
      if ((loc.city && !city) || (loc.state && !state) || (!city && !state)) {
        return { ok: false, field: "locations", message: "Each location needs a US city or a state (for example CA or California)." };
      }
      let radiusMiles = null;
      if (loc.radiusMiles !== undefined && loc.radiusMiles !== null) {
        if (!Number.isInteger(loc.radiusMiles) || loc.radiusMiles < 0 || loc.radiusMiles > RADIUS_MAX) return { ok: false, field: "locations", message: `Radius must be 0–${RADIUS_MAX} miles.` };
        radiusMiles = loc.radiusMiles;
      }
      locations.push({ city, state, radiusMiles });
    }
  }

  for (const k of ["remoteOk", "onsiteOk"]) {
    if (b[k] !== undefined && typeof b[k] !== "boolean") return { ok: false, field: k, message: "Choose yes or no." };
  }
  const remoteOk = b.remoteOk ?? true;
  const onsiteOk = b.onsiteOk ?? true;
  if (!remoteOk && !onsiteOk) return { ok: false, field: "remoteOk", message: "Allow remote, on-site, or both." };

  let salaryMin = null;
  if (b.salaryMin !== undefined && b.salaryMin !== null && b.salaryMin !== "") {
    if (!Number.isInteger(b.salaryMin) || b.salaryMin < 0 || b.salaryMin > SALARY_MAX) return { ok: false, field: "salaryMin", message: "Enter a yearly salary in whole dollars, or leave it empty." };
    salaryMin = b.salaryMin || null;
  }
  return { ok: true, profile: { titles: titles.value, roleFamilies, skills: skills.value, seniorities, locations, remoteOk, onsiteOk, salaryMin, excludeKeywords: exclude.value } };
}

function publicProfile(row) {
  if (!row) return emptyProfile();
  const { titles, roleFamilies, skills, seniorities, locations, remoteOk, onsiteOk, salaryMin, excludeKeywords, updatedAt } = row;
  return { titles, roleFamilies, skills, seniorities, locations, remoteOk, onsiteOk, salaryMin, excludeKeywords, updatedAt };
}

/**
 * @param {string} userId
 * @returns {Promise<object>} the profile, or empty defaults
 */
export async function getProfile(userId) {
  return publicProfile(await prisma.profile.findUnique({ where: { userId } }));
}

/**
 * Save a validated profile; enqueue `match.rescore` when the matching fields changed.
 * @param {string} userId
 * @param {object} profile from validateProfile
 * @returns {Promise<{profile:object, rescoreWorkItemId:string|null}>}
 */
export async function saveProfile(userId, profile) {
  const hash = profileHash(profile);
  const before = await prisma.profile.findUnique({ where: { userId }, select: { profileHash: true } });
  const row = await prisma.profile.upsert({ where: { userId }, create: { userId, ...profile, profileHash: hash }, update: { ...profile, profileHash: hash } });
  let rescoreWorkItemId = null;
  if (before?.profileHash !== hash) {
    const { id } = await enqueue(WORK_TYPES.MATCH_RESCORE, { userId }, { dedupeKey: `rescore:${userId}`, requestedById: userId, priority: PRIORITY.MATCH_WATCH, userInitiated: false });
    rescoreWorkItemId = id;
  }
  return { profile: publicProfile(row), rescoreWorkItemId };
}
