/**
 * Skill Mall: the AI sample answer for a card, made from the user's own stories (owner request 2026-12-16,
 * TEAM-BRIEF "SKILL MALL v1"). Strong tier. The card's name, what interviewers listen for and its questions are
 * our catalog text; every story is the user's text and is fenced. With no stories, the AI writes an example
 * answer with blanks (___) for every specific fact. The schema and a deterministic mock fixture live here too.
 */
import { fenceUntrusted } from "../untrusted.js";
import { array, defineSchema, integer, object, string } from "../schemas/dsl.js";

/** Bump when the rules change. */
export const SAMPLE_PROMPT_VERSION = 1;
/** Output caps. */
export const SAMPLE_CAPS = Object.freeze({ question: 300, angle: 300, text: 2500, basedOn: 3, followUps: 3, followUp: 200 });
/** At most this many stories, and this much of each, go into the prompt. */
export const SAMPLE_INPUT = Object.freeze({ stories: 10, storyChars: 1500 });

export const SAMPLE_RULES = [
  "You are an interview coach for a software professional whose first language is not English.",
  "Write a sample interview answer for one skill card, built from the user's own work stories, so they can see how their real experience answers this kind of question.",
  "Rules:",
  "1. Use only facts from the story blocks. Never invent a number, percentage, money amount, date, duration, name, company, product, technology, team size or result. Where the answer needs a fact the stories don't give, write ___ (three underscores) instead.",
  "2. Find the moment in the stories that best shows this skill, even if the story was told for a different reason (for example, a leadership moment inside a debugging story). You may combine two stories if they are the same project.",
  "3. `question`: the card question this answer fits best, copied from the card's list.",
  "4. `angle`: one sentence for the user, such as \"Your story about the checkout timeouts shows leadership when you decided to…\". If no story really fits, say which story is closest and what is missing.",
  "5. `text`: the answer in the first person, natural spoken English with short sentences and common words, 120 to 250 words: the situation, what I did (with \"I\"), the result, and one line on what I learned if it fits.",
  "6. `basedOn`: the numbers of the stories you used (story_1 is 1). Empty only when there are no stories.",
  "7. `followUps`: up to 3 short questions the user could answer to fill the blanks or make the answer stronger.",
  "8. If there are no story blocks, write an example answer a software engineer could give, with ___ for every specific fact, and say in `angle` that it is an example to adapt.",
  "9. Plain text only: no markdown, no lists, no links.",
].join("\n");

/**
 * @param {{card:{label:string, means:string, lookFor:string[], questions:string[]}, stories:Array<{title:string, text:string}>}} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildSamplePrompt({ card, stories }) {
  const fence = fenceUntrusted(stories.map((s, i) => ({ label: `story_${i + 1}`, text: `Title: ${s.title}\n${s.text}` })));
  const cardText = [
    `Skill card: ${card.label}`,
    `What it means: ${card.means}`,
    `What interviewers listen for: ${card.lookFor.join("; ")}`,
    `Card questions:\n${card.questions.map((q) => `- ${q}`).join("\n")}`,
  ].join("\n");
  const ask = stories.length ? `The user's stories are in the story blocks (${stories.length}).` : "The user has no stories yet: write an example answer with blanks.";
  return { system: `${SAMPLE_RULES}\n\n${fence.rule}`, messages: [{ role: "user", content: `${cardText}\n\n${ask}${stories.length ? `\n\n${fence.data}` : ""}` }] };
}

/**
 * Mock fixture: answers the first card question from story_1 (its first sentence, then a blank), or an example
 * with blanks when there are no stories. `__sampleclaim__` in a story adds an invented "It saved 40%." that the
 * server must blank out.
 * @param {string} all the flattened prompt
 */
function sampleMockFrom(all) {
  const question = (String(all).match(/Card questions:\n- (.+)/) ?? [])[1] ?? "Tell me about a time you…";
  const story = String(all).match(/<data_[0-9a-f]{16} label="story_1">\nTitle: (.*)\n([\s\S]*?)\n<\/data_[0-9a-f]{16}>/);
  if (!story) {
    return { question, angle: "This is an example answer to adapt: you have no stories yet.", text: "At ___, I noticed ___. I decided to ___. As a result, ___.", basedOn: [], followUps: ["Which project could you use for this?"] };
  }
  const first = story[2].replace(/__[a-z]+__/g, " ").split(/(?<=[.!?])\s/)[0].trim();
  const extra = story[2].includes("__sampleclaim__") ? " It saved 40%." : "";
  return {
    question,
    angle: `Your story "${story[1]}" shows this skill.`,
    text: `${first} I took the lead on the fix and ___.${extra} As a result, ___.`,
    basedOn: [1],
    followUps: ["What was the result, in a number?"],
  };
}

const base = defineSchema({
  name: "skill-sample",
  version: 1,
  root: object({
    question: string({ max: SAMPLE_CAPS.question }),
    angle: string({ max: SAMPLE_CAPS.angle }),
    text: string({ max: SAMPLE_CAPS.text }),
    basedOn: array(integer({ min: 1, max: SAMPLE_INPUT.stories }), { max: SAMPLE_CAPS.basedOn }),
    followUps: array(string({ max: SAMPLE_CAPS.followUp }), { max: SAMPLE_CAPS.followUps }),
  }),
  refine(value, errors) {
    value.text = value.text.trim();
    if (!value.text) errors.push("$.text: an answer is needed");
    value.basedOn = [...new Set(value.basedOn)];
    value.followUps = value.followUps.filter(Boolean);
  },
  mock: { question: "Tell me about a time you…", angle: "An example to adapt.", text: "At ___, I ___.", basedOn: [], followUps: [] },
});
/** `{question, angle, text, basedOn:number[], followUps:string[]}` */
export const skillSampleSchema = Object.freeze({ ...base, mockFrom: sampleMockFrom });
