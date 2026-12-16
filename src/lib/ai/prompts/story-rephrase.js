/**
 * Simple story view: "Rephrase with AI coach" (owner request 2026-12-16, TEAM-BRIEF "SIMPLE STORY VIEW").
 * The user's words (rough English, Mandarin or a mix) → a suggested title, better wordings and a final draft in
 * natural spoken interview English. Strong tier. Everything the user wrote is fenced with `fenceUntrusted`; the
 * style line is our fixed text. The schema and a deterministic mock fixture (AI_MOCK=1) live here too.
 */
import { fenceUntrusted } from "../untrusted.js";
import { array, defineSchema, object, oneOf, string } from "../schemas/dsl.js";
import { STORY_TAGS, STORY_TAG_BY_KEY, STORY_TAG_KEYS } from "../../catalog/stories.js";
import { SKILL_CARD_BY_KEY } from "../../catalog/skill-cards.js";
import { REPHRASE_CAPS, REPHRASE_STYLES } from "../../stories/rephrase-shared.js";

/** Bump when the rules change, so AiCall rows can be compared across versions. */
export const REPHRASE_PROMPT_VERSION = 2;

export const REPHRASE_RULES = [
  "You are an interview coach for a software professional whose first language is not English. They wrote or spoke a work story in their own words: rough English, another language (often Mandarin), or a mix.",
  "Write it as they would tell it in an interview, and show them how to say it better.",
  "Rules:",
  "1. Never invent facts. Do not add any number, percentage, money amount, date, duration, name, company, product, technology, team size or result that the user did not write. Rephrase and reorder only. If something is unclear, leave it out.",
  "2. `draft`: the story in natural, spoken, professional English, first person. Use \"I\" for what the user did; keep \"we\" only where they clearly meant the team. Short sentences, common words, no buzzwords. One to three short paragraphs; follow the order: what was going on, what I did, what happened. Keep every fact the user gave.",
  "3. Keep wording that is already good English. Change only what makes it clearer, more correct or more natural.",
  "4. `title`: a short title of at most 8 words that names what happened, for example \"Fixing checkout timeouts at peak\". No quotes, no period.",
  "5. `wordings`: up to 8 of the most useful changes, in story order. `yours` is copied exactly from the user's words (in their language if they wrote in it). `better` is the English wording exactly as it appears in the draft. `why` is one short, kind reason in plain English, such as \"more natural\", \"past tense\", \"clearer word for your role\" or \"sounds confident in an interview\".",
  "6. Plain text only: no markdown, no lists, no links.",
  `7. \`fit.best\`: up to 2 Skill Mall cards this story fits best, by key, from: ${STORY_TAGS.map((t) => `${t.key} (${t.label})`).join(", ")}.`,
  "8. When a skill card is named: `fit.verdict` is \"fits\" (the story clearly shows that skill), \"partly\" (it shows it a little) or \"no\" (it shows something else); `fit.reason` is one short, kind sentence; `cardTips` gives up to 3 short tips to make it a stronger answer for that card, using only the user's facts (ask for missing facts instead of adding them). With no card named, `fit.verdict` is null and `cardTips` is empty.",
].join("\n");

/**
 * @param {{text:string, style?:string|null, card?:string|null, story?:{questionText?:string|null, workplace?:string|null, roleAtTime?:string|null}}} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildRephrasePrompt({ text, style = null, card = null, story = {} }) {
  const items = [{ label: "your_words", text }];
  if (story.questionText) items.push({ label: "interview_question", text: story.questionText });
  if (story.workplace) items.push({ label: "workplace", text: story.workplace });
  if (story.roleAtTime) items.push({ label: "role", text: story.roleAtTime });
  const fence = fenceUntrusted(items);
  const instructions = [
    "Rephrase the story in the your_words block. The other blocks are context the user gave.",
    story.questionText ? "The interview_question block is the question this story answers: shape the draft to answer it, but take no facts from it." : "",
    style && REPHRASE_STYLES[style] ? `The user asked: ${REPHRASE_STYLES[style].instruction}` : "",
    card && SKILL_CARD_BY_KEY[card]
      ? `Skill card: ${card} (${SKILL_CARD_BY_KEY[card].label}). What interviewers listen for: ${SKILL_CARD_BY_KEY[card].lookFor.join("; ")}.`
      : "No skill card is named.",
  ].filter(Boolean).join("\n\n");
  return { system: `${REPHRASE_RULES}\n\n${fence.rule}`, messages: [{ role: "user", content: `${instructions}\n\n${fence.data}` }] };
}

function fenced(all, label) {
  const m = String(all).match(new RegExp(`<data_[0-9a-f]{16} label="${label}">\\n([\\s\\S]*?)\\n</data_[0-9a-f]{16}>`));
  return m ? m[1] : "";
}

/**
 * Mock fixture: the draft is the user's words tidied (markers removed, "a" before a vowel fixed to "an"), the
 * title their first five words, one wording for each sentence that changed. `__rephraseclaim__` adds an invented "30%" result that the server must flag;
 * the "Shorter" style keeps only the first sentence. With a skill card named, the story fits it, unless the words
 * contain `__offcard__`: then it fits "conflict" instead.
 * @param {string} all the flattened prompt
 */
function rephraseMockFrom(all) {
  const words = fenced(all, "your_words").replace(/__[a-z]+__/g, " ").replace(/\s+/g, " ").trim();
  let sentences = words.split(/(?<=[.!?。！？])\s*/).map((s) => s.trim()).filter(Boolean);
  if (all.includes("Make it shorter")) sentences = sentences.slice(0, 1);
  const en = sentences.map((s) => (/[.!?]$/.test(s) ? s : `${s.replace(/[。！？]$/, "")}.`).replace(/\b([Aa]) ([aeiou])/g, "$1n $2"));
  if (all.includes("__rephraseclaim__")) en.push("This cut costs by 30%.");
  const card = (String(all).match(/Skill card: ([a-z_]+) /) ?? [])[1] ?? null;
  const off = all.includes("__offcard__");
  const fit = card
    ? off
      ? { verdict: "no", reason: "This story is more about a disagreement than about this skill.", best: ["conflict"] }
      : { verdict: "fits", reason: "It shows this skill clearly.", best: [card] }
    : { verdict: null, reason: "", best: ["debugging"] };
  const cardTips = card && !off ? ["Say what you decided, and why."] : [];
  const title = (words.split(/\s+/).slice(0, 5).join(" ") || "My work story").replace(/[.,;:!?。！？]+$/, "");
  return {
    title,
    draft: en.join(" ") || "I worked on a hard problem.",
    wordings: sentences.map((s, i) => ({ yours: s, better: en[i], why: "Use \"an\" before a vowel sound." })).filter((w) => w.yours !== w.better),
    fit,
    cardTips,
  };
}

const base = defineSchema({
  name: "story-rephrase",
  version: 1,
  root: object({
    title: string({ max: REPHRASE_CAPS.title }),
    draft: string({ max: REPHRASE_CAPS.draft }),
    wordings: array(object({ yours: string({ max: REPHRASE_CAPS.wording }), better: string({ max: REPHRASE_CAPS.wording }), why: string({ max: REPHRASE_CAPS.why }) }), { max: REPHRASE_CAPS.wordings }),
    fit: object({ verdict: oneOf(["fits", "partly", "no"], { nullable: true }), reason: string({ max: 240 }), best: array(oneOf(STORY_TAG_KEYS), { max: 2 }) }),
    cardTips: array(string({ max: 200 }), { max: 3 }),
  }),
  refine(value, errors) {
    value.title = value.title.replace(/^["'“]+|["'”.]+$/g, "").trim();
    value.draft = value.draft.trim();
    if (!value.draft) errors.push("$.draft: a draft is needed");
    value.wordings = value.wordings.filter((w) => w.yours.trim() && w.better.trim() && w.yours.trim() !== w.better.trim());
    value.fit.best = [...new Set(value.fit.best)].filter((k) => STORY_TAG_BY_KEY[k]);
    value.cardTips = value.cardTips.filter(Boolean);
  },
  mock: { title: "Fixing a slow page", draft: "I fixed a slow page.", wordings: [], fit: { verdict: null, reason: "", best: [] }, cardTips: [] },
});
/** `{title, draft, wordings:[{yours, better, why}]}` */
export const storyRephraseSchema = Object.freeze({ ...base, mockFrom: rephraseMockFrom });
