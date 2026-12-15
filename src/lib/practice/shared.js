/**
 * English practice (owner request 2026-12-15, TEAM-BRIEF "ENGLISH PRACTICE BRIEF"), shared by the client and
 * the server. The user says a story their own way (Mandarin, English or both), the coach makes a simple English
 * version with key phrases, and the user practices saying it on a four-step ladder. Checking an attempt is
 * deterministic (which key phrases were used), so practicing costs no AI. Pure, no imports.
 */

/**
 * Languages the coach can explain in ("help language"). `speech` is the BCP-47 tag for voice input in that
 * language; `name` goes into the AI prompt (a catalog value, never user text).
 */
export const HELP_LANGUAGES = Object.freeze({
  zh: { label: "Mandarin (简体中文)", speech: "zh-CN", name: "Simplified Chinese (Mandarin)", example: "例如：主导、背锅、推进项目" },
  "zh-Hant": { label: "Mandarin (繁體中文)", speech: "zh-TW", name: "Traditional Chinese (Mandarin)", example: "例如：主導、背鍋、推進專案" },
  es: { label: "Spanish (Español)", speech: "es-ES", name: "Spanish", example: "Por ejemplo: liderar, asumir la culpa" },
  hi: { label: "Hindi (हिन्दी)", speech: "hi-IN", name: "Hindi", example: "उदाहरण: नेतृत्व करना, ज़िम्मेदारी लेना" },
  ko: { label: "Korean (한국어)", speech: "ko-KR", name: "Korean", example: "예: 주도하다, 책임지다" },
  ja: { label: "Japanese (日本語)", speech: "ja-JP", name: "Japanese", example: "例：主導する、責任を取る" },
  vi: { label: "Vietnamese (Tiếng Việt)", speech: "vi-VN", name: "Vietnamese", example: "Ví dụ: dẫn dắt, chịu trách nhiệm" },
  pt: { label: "Portuguese (Português)", speech: "pt-BR", name: "Portuguese", example: "Por exemplo: liderar, assumir a culpa" },
});
export const DEFAULT_HELP_LANG = "zh";
/** localStorage key for the chosen help language (per device). */
export const HELP_LANG_STORAGE = "cp.helpLang";

/** @param {unknown} v @returns {boolean} */
export function isHelpLang(v) {
  return typeof v === "string" && Object.hasOwn(HELP_LANGUAGES, v);
}

export const PRACTICE_LIMITS = Object.freeze({
  source: 8000,
  sentences: 24,
  sentence: 400,
  phrases: 12,
  phrase: 80,
  help: 400,
  note: 160,
  say: 120, // the asked text becomes a saved phrase's meaning, so it shares phraseHelp's cap
  attempt: 6000,
  /** Saved phrases per user. */
  phraseCards: 500,
  phraseEn: 120,
  phraseHelp: 120,
  phraseNote: 200,
});

/** No-AI practice writes (review ratings, Check saves): their own bucket, 300 per 10 minutes per user. */
export const PRACTICE_WRITE_LIMIT = Object.freeze({ maxRequests: 300, windowMs: 10 * 60 * 1000 });

/** AI calls per user per schedule-zone day (admins are exempt, ADMIN LIMIT POLICY). */
export const PRACTICE_DAILY_LIMITS = Object.freeze({ english: 20, say: 60 });

/** AiCall feature strings. */
export const PRACTICE_AI_FEATURES = Object.freeze({ english: "story.english", say: "story.say" });

/** The ladder, easiest first. */
export const PRACTICE_STEPS = Object.freeze(["read", "blanks", "keywords", "free"]);
export const STEP_COPY = Object.freeze({
  read: { label: "Read aloud", help: "Read your English version out loud. Listen first if you like." },
  blanks: { label: "Fill the blanks", help: "The key phrases are hidden. The meaning is shown in your language. Say the whole story." },
  keywords: { label: "Keywords only", help: "Only the key phrases are shown. Tell the story in your own sentences." },
  free: { label: "Tell it freely", help: "Nothing to read. Answer as if the interviewer just asked." },
});
/**
 * A step counts as done at this score (share of key phrases used). The two recall steps are kinder: there the
 * user tells it in their own words, and a good word of their own shouldn't feel like failing (PO review).
 */
export const STEP_PASS = Object.freeze({ read: 70, blanks: 70, keywords: 50, free: 50 });
/** @param {string} step @returns {number} */
export function stepPass(step) {
  return STEP_PASS[step] ?? 70;
}

const CONTROL = /[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/**
 * Clean one text input: plain string, CRLF → LF, control characters stripped, trimmed, capped.
 * @param {unknown} v
 * @param {{field:string, max:number, label:string, required?:boolean}} options
 * @returns {{ok:true, value:string|null}|{ok:false, field:string, message:string}}
 */
export function cleanText(v, { field, max, label, required = true }) {
  if (v === undefined || v === null || v === "") return required ? { ok: false, field, message: `Write ${label} first.` } : { ok: true, value: null };
  if (typeof v !== "string" || v.includes("\u0000")) return { ok: false, field, message: `${label[0].toUpperCase()}${label.slice(1)} must be plain text.` };
  const value = v.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
  if (!value) return required ? { ok: false, field, message: `Write ${label} first.` } : { ok: true, value: null };
  if (value.length > max) return { ok: false, field, message: `Keep ${label} under ${max.toLocaleString("en-US")} characters.` };
  return { ok: true, value };
}

const asObject = (b) => (b && typeof b === "object" && !Array.isArray(b) ? b : {});
const langOf = (v) => (v === undefined || v === null || v === "" ? { ok: true, value: DEFAULT_HELP_LANG } : isHelpLang(v) ? { ok: true, value: v } : { ok: false, field: "helpLang", message: "Choose a language from the list." });

/**
 * `POST /api/stories/:id/practice {source, helpLang}`.
 * @param {unknown} body
 */
export function validateEnglishRequest(body) {
  const b = asObject(body);
  const source = cleanText(b.source, { field: "source", max: PRACTICE_LIMITS.source, label: "your story" });
  if (!source.ok) return source;
  const lang = langOf(b.helpLang);
  if (!lang.ok) return lang;
  return { ok: true, value: { source: source.value, helpLang: lang.value } };
}

/**
 * `POST /api/stories/say {text, helpLang}`: "How do I say…?".
 * @param {unknown} body
 */
export function validateSayRequest(body) {
  const b = asObject(body);
  const text = cleanText(b.text, { field: "text", max: PRACTICE_LIMITS.say, label: "the word or phrase" });
  if (!text.ok) return text;
  const lang = langOf(b.helpLang);
  if (!lang.ok) return lang;
  return { ok: true, value: { text: text.value, helpLang: lang.value } };
}

/**
 * `PUT /api/stories/:id/practice/progress {step, score, generation}`. `generation` is the version the score was
 * earned on; a score for an older version (made again meanwhile) is refused.
 * @param {unknown} body
 */
export function validateProgress(body) {
  const b = asObject(body);
  if (!PRACTICE_STEPS.includes(b.step)) return { ok: false, field: "step", message: "Unknown practice step." };
  if (!Number.isInteger(b.score) || b.score < 0 || b.score > 100) return { ok: false, field: "score", message: "The score must be a whole number from 0 to 100." };
  if (!Number.isInteger(b.generation) || b.generation < 1) return { ok: false, field: "generation", message: "Reload the page and check again." };
  return { ok: true, value: { step: b.step, score: b.score, generation: b.generation } };
}

/**
 * `POST /api/stories/phrases {en, help, note?, storyId?}`.
 * @param {unknown} body
 */
export function validatePhrase(body) {
  const b = asObject(body);
  const en = cleanText(b.en, { field: "en", max: PRACTICE_LIMITS.phraseEn, label: "the English phrase" });
  if (!en.ok) return en;
  const help = cleanText(b.help, { field: "help", max: PRACTICE_LIMITS.phraseHelp, label: "the meaning" });
  if (!help.ok) return help;
  const note = cleanText(b.note, { field: "note", max: PRACTICE_LIMITS.phraseNote, label: "the note", required: false });
  if (!note.ok) return note;
  const storyId = typeof b.storyId === "string" && /^[a-z0-9]{1,40}$/i.test(b.storyId) ? b.storyId : null;
  return { ok: true, value: { en: en.value, help: help.value, note: note.value, storyId } };
}

/** Review buttons → SM-2 quality (AhaReading srs.js). */
export const REVIEW_QUALITY = Object.freeze({ again: 1, hard: 3, good: 4, easy: 5 });

/**
 * `POST /api/stories/phrases/:id/review {quality}`.
 * @param {unknown} body
 */
export function validateReview(body) {
  const q = asObject(body).quality;
  if (!Object.values(REVIEW_QUALITY).includes(q)) return { ok: false, field: "quality", message: "Choose Again, Hard, Good or Easy." };
  return { ok: true, value: { quality: q } };
}

/** @param {string} s @returns {string} the dedupe key of an English phrase */
export function phraseKey(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
}

// ── Checking an attempt (deterministic, no AI) ──

const STOP = new Set(["a", "an", "the", "to", "of", "and", "or", "in", "on", "at", "for", "with", "from", "by", "as", "my", "our", "i", "we", "it", "its", "is", "was", "were", "be", "been", "that", "this", "me", "us"]);

// Common irregular verbs → base form, so "took ownership" and "take ownership" both count (a tense slip is a
// grammar point, not a missing phrase).
const IRREGULAR = Object.fromEntries(
  "took:take taken:take led:lead made:make built:build wrote:write written:write ran:run found:find gave:give given:give got:get gotten:get went:go gone:go did:do done:do saw:see seen:see brought:bring thought:think told:tell kept:keep spent:spend sent:send chose:choose chosen:choose began:begin begun:begin broke:break broken:break drove:drive driven:drive caught:catch taught:teach held:hold met:meet paid:pay left:leave understood:understand came:come knew:know known:know grew:grow grown:grow showed:show shown:show fell:fall felt:feel lost:lose meant:mean said:say sold:sell stood:stand spoke:speak spoken:speak won:win had:have has:have"
    .split(" ")
    .map((pair) => pair.split(":"))
);

function stem(w) {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w === "goes" || w === "does") return w.slice(0, -2);
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && (w.endsWith("ied") || w.endsWith("ies"))) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

function words(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .split(/[^a-z0-9+#]+/)
    .filter(Boolean);
}

/**
 * Was this key phrase used? Every content word of the phrase must appear in what the user said, allowing
 * simple endings (-s, -ed, -ing), in any order. Small words ("the", "to", "my") don't count, because
 * speech recognition and second-language speakers often drop them, and they don't carry the meaning.
 * @param {string} phrase
 * @param {string} said
 * @returns {boolean}
 */
export function phraseUsed(phrase, said) {
  const have = [...new Set(words(said).map(stem))];
  const need = words(phrase).filter((w) => !STOP.has(w)).map(stem);
  if (!need.length) return ` ${words(said).join(" ")} `.includes(` ${words(phrase).join(" ")} `); // whole words only
  return need.every((w) => have.some((h) => close(h, w)));
}

// Same stem, or one is the other plus a short ending ("mak" from "making" vs "make").
function close(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 3 && long.length - short.length <= 2 && long.startsWith(short);
}

/**
 * Score an attempt: the share of key phrases used.
 * @param {Array<{en:string}>} phrases
 * @param {string} said
 * @returns {{score:number, used:string[], missed:string[], words:number}}
 */
export function scoreAttempt(phrases, said) {
  const used = [];
  const missed = [];
  for (const p of phrases ?? []) (phraseUsed(p.en, said) ? used : missed).push(p.en);
  const total = used.length + missed.length;
  return { score: total ? Math.round((100 * used.length) / total) : 0, used, missed, words: words(said).length };
}

const isWordChar = (c) => /[\p{L}\p{N}]/u.test(c ?? "");

/**
 * Where a phrase starts in a text as whole words (case-insensitive), or -1. "own" is not found in "ownership".
 * @param {string} text
 * @param {string} phrase
 * @returns {number}
 */
export function findPhrase(text, phrase) {
  const t = String(text ?? "").toLowerCase();
  const p = String(phrase ?? "").toLowerCase();
  if (!p.trim()) return -1;
  for (let at = t.indexOf(p); at >= 0; at = t.indexOf(p, at + 1)) {
    if (!isWordChar(t[at - 1]) && !isWordChar(t[at + p.length])) return at;
  }
  return -1;
}

/**
 * A sentence split into text and blanks for the "Fill the blanks" step: each key phrase found in it becomes a
 * blank that shows the phrase's meaning in the help language.
 * @param {string} sentence
 * @param {Array<{en:string, help:string}>} phrases
 * @returns {Array<{type:"text", text:string}|{type:"blank", en:string, help:string}>}
 */
export function blankSegments(sentence, phrases) {
  const text = String(sentence ?? "");
  const hits = [];
  for (const p of phrases ?? []) {
    const en = String(p.en ?? "");
    const at = findPhrase(text, en);
    if (at >= 0) hits.push({ at, end: at + en.length, p });
  }
  hits.sort((a, b) => a.at - b.at || b.end - a.end);
  const out = [];
  let pos = 0;
  for (const h of hits) {
    if (h.at < pos) continue; // overlaps an earlier blank
    if (h.at > pos) out.push({ type: "text", text: text.slice(pos, h.at) });
    out.push({ type: "blank", en: text.slice(h.at, h.end), help: h.p.help });
    pos = h.end;
  }
  if (pos < text.length) out.push({ type: "text", text: text.slice(pos) });
  return out;
}

/**
 * Keep only phrases that appear word-for-word in the English sentences (so blanks and checks work), without
 * duplicates.
 * @param {Array<{en:string, help:string, note:string}>} phrases
 * @param {Array<{en:string}>} sentences
 * @returns {Array<{en:string, help:string, note:string}>}
 */
export function phrasesInText(phrases, sentences) {
  const all = (sentences ?? []).map((s) => s.en).join("\n");
  const seen = new Set();
  return (phrases ?? []).filter((p) => {
    const key = phraseKey(p.en);
    if (!key || seen.has(key) || findPhrase(all, String(p.en)) < 0) return false;
    seen.add(key);
    return true;
  });
}

/** The practice ladder's progress, read defensively from the stored JSON. */
export function readProgress(raw) {
  const p = asObject(raw);
  const out = {};
  for (const step of PRACTICE_STEPS) {
    const s = asObject(p[step]);
    out[step] = { best: Number.isInteger(s.best) ? Math.max(0, Math.min(100, s.best)) : 0, tries: Number.isInteger(s.tries) && s.tries > 0 ? s.tries : 0 };
  }
  return out;
}
