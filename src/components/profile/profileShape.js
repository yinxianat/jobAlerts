/**
 * Profile ↔ form conversion. The API shape follows prisma `Profile`:
 * {titles, roleFamilies, skills, seniorities, locations:[{city?, state?}], remoteOk, onsiteOk, salaryMin, excludeKeywords}.
 */
import { cleanList, LIMITS } from "#lib/client/validate.js";

/** @param {any} p API profile (or null for a new user) */
export function toForm(p) {
  const locs = Array.isArray(p?.locations) ? p.locations : [];
  return {
    titles: Array.isArray(p?.titles) ? p.titles : [],
    roleFamilies: Array.isArray(p?.roleFamilies) ? p.roleFamilies : [],
    skills: Array.isArray(p?.skills) ? p.skills : [],
    seniorities: Array.isArray(p?.seniorities) ? p.seniorities : [],
    locations: locs.map((l) => [l?.city, l?.state].filter(Boolean).join(", ")).filter(Boolean),
    remoteOk: p?.remoteOk !== false,
    onsiteOk: p?.onsiteOk !== false,
    salaryMin: Number.isFinite(p?.salaryMin) && p.salaryMin > 0 ? String(p.salaryMin) : "",
    excludeKeywords: Array.isArray(p?.excludeKeywords) ? p.excludeKeywords : [],
  };
}

/** "Sacramento, CA" → {city:"Sacramento", state:"CA"}; "CA" → {state:"CA"} */
export function parseLocation(text) {
  const parts = String(text || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) return { city: parts[0].slice(0, 80), state: parts[1].slice(0, 40) };
  if (parts.length === 1) return /^[A-Za-z]{2}$/.test(parts[0]) ? { state: parts[0].toUpperCase() } : { city: parts[0].slice(0, 80) };
  return null;
}

/** @param {ReturnType<typeof toForm>} f */
export function toBody(f) {
  const salary = Number(String(f.salaryMin).replace(/[^0-9]/g, ""));
  return {
    titles: cleanList(f.titles, LIMITS.titles),
    roleFamilies: f.roleFamilies,
    skills: cleanList(f.skills, LIMITS.skills),
    seniorities: f.seniorities,
    locations: f.locations.map(parseLocation).filter(Boolean).slice(0, 20),
    remoteOk: Boolean(f.remoteOk),
    onsiteOk: Boolean(f.onsiteOk),
    salaryMin: Number.isFinite(salary) && salary > 0 ? salary : null,
    excludeKeywords: cleanList(f.excludeKeywords, LIMITS.excludeKeywords),
  };
}
