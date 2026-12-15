/**
 * English practice prompts (owner request 2026-12-15, TEAM-BRIEF "ENGLISH PRACTICE BRIEF"):
 * - `english`: the user's words (any language, often Mandarin or mixed) → a simple English version, sentence by
 *   sentence with the meaning in the help language, plus reusable key phrases. Strong tier.
 * - `say`: "How do I say…?" → up to 3 natural English options for one word or phrase. Fast tier.
 * Everything the user wrote is fenced with `fenceUntrusted`; the help language name is a catalog value. Schemas
 * and deterministic mock fixtures (AI_MOCK=1) live here too.
 */
import { fenceUntrusted } from "../untrusted.js";
import { array, defineSchema, object, string } from "../schemas/dsl.js";
import { HELP_LANGUAGES, PRACTICE_LIMITS } from "../../practice/shared.js";

/** Bump when the rules change, so AiCall rows can be compared across versions. */
export const ENGLISH_PROMPT_VERSION = 2;

function fenced(all, label) {
  const m = String(all).match(new RegExp(`<data_[0-9a-f]{16} label="${label}">\\n([\\s\\S]*?)\\n</data_[0-9a-f]{16}>`));
  return m ? m[1] : "";
}

/**
 * Mock fixture for `english`: one English sentence per input sentence (the input is used as-is, so a test can
 * type English), the first three words of each sentence as a key phrase. `__practiceclaim__` in the words adds
 * an invented "30%" result, which the server must flag.
 * @param {string} all the flattened prompt
 */
function englishMockFrom(all) {
  const words = fenced(all, "your_words").replace(/__[a-z]+__/g, " ");
  const parts = words.split(/(?<=[.!?。！？])\s*|\n+/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  const sentences = (parts.length ? parts : ["I worked on a hard problem."]).slice(0, 6).map((s) => {
    const en = /[.!?]$/.test(s) ? s : `${s.replace(/[。！？]$/, "")}.`;
    return { en, help: `（意思）${en}` };
  });
  if (all.includes("__practiceclaim__")) sentences.push({ en: "This cut costs by 30%.", help: "（意思）成本降低了30%。" });
  const phrases = sentences.slice(0, 4).map((s) => {
    const en = s.en.replace(/[.!?]$/, "").split(/\s+/).slice(0, 3).join(" ");
    return { en, help: `（短语）${en}`, note: "A useful way to start this sentence." };
  });
  return { sentences, phrases, tips: ["Use short sentences. One idea per sentence."] };
}

const englishBase = defineSchema({
  name: "story-english",
  version: 1,
  root: object({
    sentences: array(object({ en: string({ max: PRACTICE_LIMITS.sentence }), help: string({ max: PRACTICE_LIMITS.help }) }), { max: PRACTICE_LIMITS.sentences }),
    phrases: array(object({ en: string({ max: PRACTICE_LIMITS.phrase }), help: string({ max: PRACTICE_LIMITS.phrase }), note: string({ max: PRACTICE_LIMITS.note }) }), { max: PRACTICE_LIMITS.phrases }),
    tips: array(string({ max: 200 }), { max: 3 }),
  }),
  refine(value, errors) {
    value.sentences = value.sentences.filter((s) => s.en);
    if (!value.sentences.length) errors.push("$.sentences: at least one sentence is needed");
    value.phrases = value.phrases.filter((p) => p.en && p.help);
    value.tips = value.tips.filter(Boolean);
  },
  mock: { sentences: [{ en: "I fixed the problem.", help: "我解决了这个问题。" }], phrases: [{ en: "fixed the problem", help: "解决了问题", note: "A common way to say it." }], tips: [] },
});
/** `{sentences:[{en, help}], phrases:[{en, help, note}], tips:[]}` */
export const storyEnglishSchema = Object.freeze({ ...englishBase, mockFrom: englishMockFrom });

/**
 * Mock fixture for `say`: three fixed options that name the fenced phrase.
 * @param {string} all
 */
function sayMockFrom(all) {
  const text = fenced(all, "phrase").trim() || "this";
  return {
    options: [
      { en: "take ownership of", when: `A common way to say "${text}" in an interview.` },
      { en: "be responsible for", when: "More neutral; fine in any answer." },
      { en: "drive", when: "Short and strong: \"I drove the migration.\"" },
    ],
  };
}

const sayBase = defineSchema({
  name: "story-say",
  version: 1,
  root: object({ options: array(object({ en: string({ max: 120 }), when: string({ max: 200 }) }), { max: 3 }) }),
  refine(value, errors) {
    value.options = value.options.filter((o) => o.en);
    if (!value.options.length) errors.push("$.options: at least one option is needed");
  },
  mock: { options: [{ en: "take ownership of", when: "Common in interviews." }] },
});
/** `{options:[{en, when}] ≤ 3}` */
export const storySaySchema = Object.freeze({ ...sayBase, mockFrom: sayMockFrom });

/**
 * @param {string} helpLang a HELP_LANGUAGES key
 * @returns {string}
 */
export function englishRules(helpLang) {
  const lang = HELP_LANGUAGES[helpLang]?.name ?? HELP_LANGUAGES.zh.name;
  return [
    "You are an English coach for a software engineer who speaks English as a second language. Their first language is " + `${lang}.`,
    "They are preparing a work story for job interviews. Finding the right English words is the hardest part for them.",
    "The your_words block is their story, written or spoken their own way: it may be in their first language, in rough English, or mixed.",
    "Write the story in clear, simple, natural spoken English that they can say out loud in an interview.",
    "Rules:",
    "1. Keep their meaning. Never add a fact: no number, amount, date, duration, name, company, product, technology, team size or result that is not in their words.",
    "2. Simple English (about CEFR B1 to B2): short sentences, one idea per sentence, common words, active voice. Not fancy or formal.",
    "2b. Where their own English is already clear and correct, keep their words exactly. Change only what needs changing: seeing their own sentences kept builds confidence.",
    "3. First person. Use \"I\" for what they did and \"we\" only for the team.",
    "4. Keep their technical terms (for example Kafka, Redis, CI/CD) exactly as written.",
    "5. If it fits, order the story as situation, task, action, result, but do not invent a missing part.",
    `6. sentences: the English version, one sentence per item, at most ${PRACTICE_LIMITS.sentences}. For each, \`help\` is the meaning of that English sentence in ${lang}, natural and short.`,
    `7. phrases: up to ${PRACTICE_LIMITS.phrases} useful, reusable English chunks from your sentences that they may not know or may struggle to find (verb phrases and collocations such as "took ownership of", "rolled back the release", "worked closely with"). Copy each phrase word for word from one of your sentences, 2 to 6 words. \`help\` is its meaning in ${lang}; \`note\` is one short line in simple English on when to use it.`,
    "8. tips: up to 3 short, encouraging tips in simple English about saying this story, for example where to pause. No grammar lectures.",
    "9. Plain text only: no markdown, no lists inside a field, no links.",
  ].join("\n");
}

/**
 * @param {{source:string, helpLang:string, story:object}} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildEnglishPrompt({ source, helpLang, story }) {
  const items = [{ label: "your_words", text: source }];
  if (story?.questionText) items.push({ label: "interview_question", text: story.questionText });
  const fence = fenceUntrusted(items);
  return {
    system: `${englishRules(helpLang)}\n\n${fence.rule}`,
    messages: [{ role: "user", content: `Write the English version of the your_words block. Any interview_question block is context only; take no facts from it.\n\n${fence.data}` }],
  };
}

/**
 * @param {string} helpLang
 * @returns {string}
 */
export function sayRules(helpLang) {
  const lang = HELP_LANGUAGES[helpLang]?.name ?? HELP_LANGUAGES.zh.name;
  return [
    `You help a software engineer whose first language is ${lang} find the English words for something they want to say in a job interview.`,
    `The phrase block is a word or phrase, usually in ${lang}, sometimes mixed with English.`,
    "Give up to 3 natural English ways to say it in a spoken interview answer, most common first.",
    `For each option, \`when\` is one short line in simple English on when it fits, with a short example sentence. You may add the ${lang} meaning in brackets.`,
    "Plain text only: no markdown, no links.",
  ].join("\n");
}

/**
 * @param {{text:string, helpLang:string}} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildSayPrompt({ text, helpLang }) {
  const fence = fenceUntrusted([{ label: "phrase", text }]);
  return {
    system: `${sayRules(helpLang)}\n\n${fence.rule}`,
    messages: [{ role: "user", content: `How do I say this in English?\n\n${fence.data}` }],
  };
}
