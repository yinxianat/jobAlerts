/**
 * Redaction for anything persisted to logs. Adapted from AhaReading src/lib/redact.js on
 * 2026-11-27. Logs outlive requests and are read by people, so credential-shaped strings
 * and email local parts never land there (Leeway rule 42).
 */

// Large enough for a capped client stack (4,000) plus its other fields (Brief v1 change 37).
const MAX_LENGTH = 6000;

const PATTERNS = [
  [/\b(?:postgres(?:ql)?|mysql|redis|rediss|mongodb(?:\+srv)?|amqp|smtp|smtps):\/\/[^\s"'<>]+/gi, "[connection-string]"],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'/@<>]+:[^\s"'@<>]+@[^\s"'<>]+/gi, "[connection-string]"],
  [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, "[api-key]"],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/g, "[api-key]"],
  [/\bAIza[A-Za-z0-9_-]{20,}/g, "[api-key]"],
  [/\b(?:ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/g, "[api-key]"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]"],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, "[jwt]"],
  [/\b[a-f0-9]{32,}\b/gi, "[token]"],
  // Session and email tokens are 32 random bytes in base64url (43 chars).
  [/\b[A-Za-z0-9_-]{43}\b/g, "[token]"],
  [/([?&](?:token|key|api_key|apikey|password|secret|code)=)[^&\s"']+/gi, "$1[redacted]"],
];

const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

/**
 * Mask every email in a string: alice@example.com -> a***@example.com.
 * @param {unknown} email
 * @returns {string}
 */
export function maskEmail(email) {
  if (email === null || email === undefined) return "";
  return String(email).replace(EMAIL, (_, first, domain) => `${first}***@${domain}`);
}

function safeStringify(value) {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    const out = JSON.stringify(value, (_, v) => (v instanceof Error ? `${v.name}: ${v.message}` : v));
    return out === undefined ? String(value) : out;
  } catch {
    return "[unserializable]";
  }
}

// Secret values held in env vars that have no recognisable shape (R2-21, SEC-R1-5). Read lazily
// so a value set after import is still covered; values shorter than 8 chars are ignored so a
// short placeholder can't blank out ordinary words.
const LITERAL_SECRET_ENV = ["USAJOBS_API_KEY", "USAJOBS_USER_AGENT_EMAIL", "SMTP_PASS", "SMTP_PASSWORD", "ANTHROPIC_API_KEY", "SESSION_SECRET", "EMAIL_TOKEN_SECRET"];

function redactLiteralSecrets(text) {
  let out = text;
  for (const name of LITERAL_SECRET_ENV) {
    const value = (process.env[name] ?? "").trim();
    if (value.length >= 8) out = out.split(value).join("[redacted]");
  }
  return out;
}

/**
 * Redact credentials and emails, then cap to 6000 chars.
 * @param {unknown} value string or any serialisable value
 * @returns {string} "" for null/undefined
 */
export function redact(value) {
  if (value === null || value === undefined) return "";
  let out = redactLiteralSecrets(typeof value === "string" ? value : safeStringify(value));
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  out = maskEmail(out);
  return out.length > MAX_LENGTH ? `${out.slice(0, MAX_LENGTH)}... [truncated]` : out;
}
