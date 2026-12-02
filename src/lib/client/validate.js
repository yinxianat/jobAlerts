/**
 * Client-side form checks that name the fix (UX §5). The server checks
 * again and is the authority; these only give feedback before a round trip.
 * Caps follow plan §20.3.
 */

export const LIMITS = {
  email: 254,
  username: { min: 3, max: 30 },
  password: { min: 10, max: 200 },
  companyName: 120,
  url: 2048,
  note: 2000,
  titles: { count: 10, length: 80 },
  skills: { count: 50, length: 40 },
  excludeKeywords: { count: 50, length: 40 },
};

/**
 * @param {string} value
 * @returns {string|null} the fix, or null when it looks like an email
 */
export function emailProblem(value) {
  const v = String(value || "").trim();
  if (!v) return "Enter your email.";
  if (v.length > LIMITS.email) return "That email is too long.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Add an @ and a domain, like name@example.com.";
  return null;
}

/**
 * @param {string} value
 * @returns {string|null}
 */
export function usernameProblem(value) {
  const v = String(value || "").trim();
  if (v.length < LIMITS.username.min || v.length > LIMITS.username.max || !/^[A-Za-z0-9._-]+$/.test(v)) {
    return "3–30 characters: letters, numbers, dot, dash, underscore.";
  }
  return null;
}

/**
 * @param {string} pw
 * @param {{username?:string, email?:string}} [ctx]
 * @returns {string|null}
 */
export function passwordProblem(pw, { username, email } = {}) {
  const v = String(pw || "");
  if (v.length < LIMITS.password.min) return "At least 10 characters.";
  if (v.length > LIMITS.password.max) return "At most 200 characters.";
  const lower = v.toLowerCase();
  if (username && lower === String(username).toLowerCase()) return "Your password can't be your username.";
  const local = String(email || "").split("@")[0].toLowerCase();
  if (local && lower === local) return "Your password can't be your email name.";
  return null;
}

/**
 * A rough live hint; the server's policy (common-password list) decides.
 * @param {string} pw
 * @returns {{level:0|1|2|3, label:string}}
 */
export function passwordStrength(pw) {
  const v = String(pw || "");
  if (v.length < LIMITS.password.min) return { level: 0, label: v ? "Too short" : "" };
  let variety = 0;
  if (/[a-z]/.test(v)) variety++;
  if (/[A-Z]/.test(v)) variety++;
  if (/[0-9]/.test(v)) variety++;
  if (/[^A-Za-z0-9]/.test(v)) variety++;
  if (/^(.)\1+$/.test(v)) return { level: 1, label: "Weak" };
  if (v.length >= 16 || (v.length >= 12 && variety >= 3)) return { level: 3, label: "Strong" };
  if (variety >= 2) return { level: 2, label: "OK" };
  return { level: 1, label: "Weak" };
}

/**
 * Check a pasted hiring-page link before probing.
 * @param {string} value
 * @returns {string|null}
 */
export function urlProblem(value) {
  const v = String(value || "").trim();
  if (!v) return "Paste a link to the company's job listings.";
  if (v.length > LIMITS.url) return "That link is too long.";
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
  } catch {
    return "Check the link. It should start with https://";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "That address can't be checked. Use a public https:// link.";
  if (!u.hostname.includes(".")) return "Check the link. It should look like https://company.com/careers";
  return null;
}

/**
 * Add https:// when the user pasted a bare host.
 * @param {string} value
 */
export function normalizeUrlInput(value) {
  const v = String(value || "").trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
}

/**
 * Deduplicate and cap a chip list.
 * @param {string[]} list
 * @param {{count:number, length:number}} cap
 * @returns {string[]}
 */
export function cleanList(list, cap) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const v = String(raw || "").trim().slice(0, cap.length);
    const key = v.toLowerCase();
    if (!v || seen.has(key)) continue;
    seen.add(key);
    out.push(v);
    if (out.length >= cap.count) break;
  }
  return out;
}
