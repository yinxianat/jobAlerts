/**
 * Truthfulness check, deterministic part (plan §16.5, TEAM-BRIEF SB2-2 step 1): find the numbers,
 * percentages, money, dates, durations, capitalised proper nouns and technology names in an AI draft
 * that are NOT in the user-supplied corpus (their story text, their saved STAR fields, workplace, role,
 * skills and every feedback text of the session). Pure; no AI. Also the deterministic claim removal
 * used when the user presses [Remove] (SB2-3).
 */
import { SKILL_SYNONYMS, skillPattern } from "../catalog/skills.js";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_SHORT = ["jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"];
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

// Capitalised words that are ordinary English (sentence starters, pronouns, STAR headings), never claims.
const COMMON = new Set(
  ("I I'm I've I'd I'll Me My We Our Us You Your They Their He She It Its The A An And But Or So Then When While After Before During " +
    "This That These Those There Here What Why How Who Which Because Since Although Though If As At By For From In Into On Of To With Without " +
    "Over Under About Across Each Every All Some Most Many Both Also Finally First Second Third Next Later Today Tomorrow Yesterday " +
    "Situation Task Action Result Impact Team Customer Customers Project Manager Engineer Engineers Senior Lead Our My Once Not No Yes " +
    "Working Using Together Instead However Therefore Overall Within Throughout Until").split(/\s+/).map((w) => w.toLowerCase())
);

/** Technology names the rules recognise even in lowercase (catalog skills ≥ 3 characters plus common ones). */
export const TECH_TERMS = Object.freeze(
  [...new Set([
    ...Object.keys(SKILL_SYNONYMS), ...Object.values(SKILL_SYNONYMS).flat(),
    "kafka", "redis", "docker", "terraform", "python", "java", "kotlin", "scala", "rust", "ruby", "rails", "django", "flask", "spark",
    "hadoop", "airflow", "snowflake", "bigquery", "mysql", "mongodb", "dynamodb", "cassandra", "elasticsearch", "graphql", "grpc",
    "rabbitmq", "nginx", "jenkins", "github actions", "datadog", "prometheus", "grafana", "tableau", "excel", "salesforce", "sap", "oracle",
    "linux", "swift", "android", "ios", "angular", "vue", "pytorch", "tensorflow", "lambda", "s3", "ec2",
  ])].filter((t) => t.length >= 3)
);

// Numbers with optional currency, unit or scale: $40k, 30%, 3.5x, 200 ms, 2 weeks, 1,200.
const NUMBER_RE = /(?:[$€£]\s?)?\d[\d,]*(?:\.\d+)?(?:\s?(?:%|percent\b|x\b|k\b|m\b|bn\b|million\b|billion\b|thousand\b|ms\b|milliseconds?\b|seconds?\b|secs?\b|minutes?\b|mins?\b|hours?\b|hrs?\b|days?\b|weeks?\b|months?\b|years?\b|quarters?\b|people\b|engineers\b|users\b|customers\b))?/gi;
const WORD_NUMBERS = /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand|thousands|million|millions|dozen|dozens|half|doubled|tripled|quadrupled)\b/gi;
const WORD_VALUE = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, million: 1000000, dozen: 12 };
// A name never runs across a sentence end: dots are allowed only inside a word (Node.js, U.S).
const NAME_WORD = "[A-Z][A-Za-z0-9&'+#-]*(?:\\.[A-Za-z0-9]+)*";
const PROPER_RE = new RegExp(`\\b${NAME_WORD}(?:[ \\t]+(?:of[ \\t]+|&[ \\t]+)?${NAME_WORD})*`, "g");

/**
 * Lowercased corpus with whitespace collapsed, for substring checks.
 * @param {string[]} parts
 * @returns {string}
 */
export function normaliseCorpus(parts) {
  return parts.filter((p) => typeof p === "string" && p).join("\n").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");
}

function digitsOf(token) {
  return token.replace(/[^\d.]/g, "").replace(/\.$/, "");
}

function numbersIn(text) {
  const set = new Set();
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0].replace(/,/g, "");
    set.add(raw);
    set.add(String(Number(raw)));
  }
  return set;
}

function hasWord(corpus, word) {
  const esc = word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`, "i").test(corpus);
}

function sentenceStart(text, index) {
  const before = text.slice(0, index).replace(/[\s"'(“‘]+$/, "");
  return before === "" || /[.!?:;\n•\-–—]$/.test(before);
}

/**
 * Claims the rules find in `draftText` that the corpus doesn't support.
 * @param {string} draftText the draft's text fields joined
 * @param {string[]} corpusParts everything the user supplied
 * @returns {Array<{text:string, source:"rules"}>} deduplicated, in draft order
 */
export function extractNewClaims(draftText, corpusParts) {
  const text = String(draftText ?? "");
  const corpus = normaliseCorpus(corpusParts);
  const corpusNumbers = numbersIn(corpus);
  const found = [];
  const seen = new Set();
  const add = (t) => {
    const clean = t.trim().replace(/[.,;:]+$/, "");
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) return;
    seen.add(key);
    found.push({ text: clean, source: "rules", at: text.indexOf(clean) });
  };

  const corpusWordValues = new Set(Object.entries(WORD_VALUE).filter(([w]) => hasWord(corpus, w)).map(([, v]) => String(v)));
  for (const m of text.matchAll(NUMBER_RE)) {
    const d = digitsOf(m[0]);
    if (!d || corpusWordValues.has(String(Number(d))) || corpusNumbers.has(d.replace(/,/g, "")) || corpusNumbers.has(String(Number(d)))) continue;
    add(m[0]);
  }
  for (const m of text.matchAll(WORD_NUMBERS)) {
    const v = WORD_VALUE[m[0].toLowerCase()];
    if (hasWord(corpus, m[0]) || (v !== undefined && corpusNumbers.has(String(v)))) continue;
    add(m[0]);
  }
  for (const name of [...MONTHS, ...MONTH_SHORT, ...WEEKDAYS]) {
    const re = new RegExp(`\\b${name}\\b`, "i");
    const m = text.match(re);
    if (!m) continue;
    // "may" is also a verb: only a capitalised "May" counts.
    if (name === "may" && m[0] !== "May") continue;
    const inCorpus = hasWord(corpus, name) || (MONTHS.indexOf(name) >= 0 && hasWord(corpus, name.slice(0, 3)));
    if (!inCorpus) add(m[0]);
  }
  for (const m of text.matchAll(PROPER_RE)) {
    const words = m[0].split(/\s+/);
    // Drop leading ordinary words ("The", "When") and a sentence-initial word that is common.
    let start = 0;
    while (start < words.length && COMMON.has(words[start].toLowerCase().replace(/[^a-z']/g, ""))) start += 1;
    const phrase = words.slice(start).join(" ").replace(/[.,;:'’]+$/, "");
    if (!phrase || /^\d/.test(phrase)) continue;
    const single = !phrase.includes(" ");
    const acronym = /^[A-Z0-9&]{2,}$/.test(phrase);
    // A single capitalised word at the start of a sentence is just a capital letter, unless it's an acronym.
    if (single && !acronym && start === 0 && sentenceStart(text, m.index)) continue;
    if (MONTHS.includes(phrase.toLowerCase()) || WEEKDAYS.includes(phrase.toLowerCase())) continue;
    if (COMMON.has(phrase.toLowerCase())) continue;
    if (hasWord(corpus, phrase)) continue;
    // A known technology written another way (PostgreSQL vs postgres) is supported.
    if (TECH_TERMS.some((t) => skillPattern(t).test(phrase)) && skillPattern(phrase).test(corpus)) continue;
    // Supported when every word of a multi-word name is in the corpus ("Acme Pay" vs "acme pay team").
    if (!single && phrase.split(/\s+/).every((w) => COMMON.has(w.toLowerCase()) || hasWord(corpus, w))) continue;
    add(phrase);
  }
  for (const term of TECH_TERMS) {
    const re = skillPattern(term);
    const m = text.match(re);
    if (!m) continue;
    if (re.test(corpus)) continue;
    if (seen.has(m[0].toLowerCase())) continue;
    add(m[0]);
  }
  return found.sort((a, b) => a.at - b.at).map(({ text: t, source }) => ({ text: t, source }));
}

/**
 * Merge judge claims into rule claims: a judge claim with the same text as an earlier claim
 * (case-insensitive) is dropped. Each claim keeps its source.
 * @param {Array<{text:string, source:string}>} rules
 * @param {string[]} judgeClaims
 * @param {number} max
 * @returns {Array<{text:string, source:"rules"|"judge"}>}
 */
export function mergeClaims(rules, judgeClaims, max) {
  const out = [...rules];
  const seen = new Set(rules.map((c) => c.text.toLowerCase()));
  for (const raw of judgeClaims ?? []) {
    const t = String(raw ?? "").replace(/\s+/g, " ").trim().replace(/^["'“‘]+|["'”’]+$/g, "");
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push({ text: t, source: "judge" });
  }
  return out.slice(0, max);
}

/**
 * Delete a claim's words from a text field deterministically (SB2-3 [Remove]) and tidy the spacing
 * and punctuation left behind. Matching is case-insensitive on the exact words.
 * @param {string|null} value
 * @param {string} claim
 * @returns {{value:string|null, removed:boolean}}
 */
export function removeClaimFrom(value, claim) {
  if (typeof value !== "string" || !claim) return { value, removed: false };
  const esc = claim.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const re = new RegExp(`(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`, "gi");
  if (!re.test(value)) return { value, removed: false };
  const next = value
    .replace(re, "")
    .replace(/\b(by|of|to|with|for|from|about|around|over|nearly|almost|roughly|approximately|than|in|at|on)\s+(?=[,.;:!?)]|$)/gim, "")
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;:!?])/g, "$1")
    .replace(/([,;:])\s*([.!?])/g, "$2")
    .replace(/^[ \t,;:]+/gm, "")
    .trim();
  return { value: next || null, removed: true };
}
