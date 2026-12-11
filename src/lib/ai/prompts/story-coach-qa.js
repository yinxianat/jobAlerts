/**
 * Coach Q&A prompts (owner request 2026-12-10): follow-up questions that help the user expand a story,
 * and a rephrase of one answer. Everything the user wrote, and every question (AI-written earlier), is
 * fenced with `fenceUntrusted`. Schemas and mock fixtures live here too.
 */
import { fenceUntrusted } from "../untrusted.js";
import { array, defineSchema, object, string } from "../schemas/dsl.js";
import { ANSWER_LIMITS } from "../../stories/answers-shared.js";
import { questionsMockFrom, rephraseMockFrom } from "../../stories/polish-mock.js";

/** Bump when the rules change, so AiCall rows can be compared across versions. */
export const QA_PROMPT_VERSION = 1;

const questionsBase = defineSchema({
  name: "story-questions",
  version: 1,
  root: object({ questions: array(string({ max: 200 }), { max: ANSWER_LIMITS.ask }) }),
  refine(value) {
    value.questions = [...new Set(value.questions.map((q) => q.trim()).filter(Boolean))];
  },
  mock: { questions: ["What was your own part in this?"] },
});
/** `{questions: string[] ≤ 3}` */
export const storyQuestionsSchema = Object.freeze({ ...questionsBase, mockFrom: questionsMockFrom });

const rephraseBase = defineSchema({
  name: "story-rephrase",
  version: 1,
  root: object({ text: string({ max: ANSWER_LIMITS.answer }), why: string({ max: 200 }) }),
  mock: { text: "Mock rephrase.", why: "Clearer wording." },
});
/** `{text, why}` */
export const storyRephraseSchema = Object.freeze({ ...rephraseBase, mockFrom: rephraseMockFrom });

export const QUESTIONS_RULES = [
  "You are an interview coach helping a software professional expand a work story for job interviews.",
  "Ask up to 3 short follow-up questions that would bring out what an interviewer wants to hear and the story does not say yet: the user's own part and decisions, the challenge, alternatives considered, how they worked with others, the measurable result, and what they learned.",
  "Rules:",
  "1. Ask about this story only. One idea per question. Plain, natural English with common words: the user reads English as a second language.",
  "2. Never repeat or rephrase a question in the already_asked or answer blocks.",
  "3. Do not assume facts: ask, don't tell.",
  "4. No markdown, no lists inside a question, no links.",
].join("\n");

export const REPHRASE_RULES = [
  "You help a software professional say their answer to an interview coach's question in clear, natural, professional English. They read English as a second language.",
  "Rules:",
  "1. Keep the meaning. Never add a fact: no number, amount, date, duration, name, company, product, technology, team size or result the user did not write.",
  "2. Use \"I\" for what the user did; keep \"we\" only where they clearly meant the team.",
  "3. Fix grammar, tense and word choice; make it concise. Keep the user's technical terms.",
  "4. `text` is the rephrased answer only, plain sentences, no markdown. `why` is one short sentence on what you improved.",
].join("\n");

/**
 * @param {{story:object, answers:Array<{question:string, answer:string}>, alreadyAsked:string[]}} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildQuestionsPrompt({ story, answers = [], alreadyAsked = [] }) {
  const items = [{ label: "your_words", text: story.originalText }];
  if (story.questionText) items.push({ label: "interview_question", text: story.questionText });
  for (const k of ["situation", "task", "action", "result", "impact"]) if (story[k]) items.push({ label: `saved_${k}`, text: story[k] });
  answers.forEach((a, i) => items.push({ label: `answer_${i + 1}`, text: `Q: ${a.question}\nA: ${a.answer}` }));
  if (alreadyAsked.length) items.push({ label: "already_asked", text: alreadyAsked.join("\n") });
  const fence = fenceUntrusted(items);
  return {
    system: `${QUESTIONS_RULES}\n\n${fence.rule}`,
    messages: [{ role: "user", content: `Ask your follow-up questions about this story.\n\n${fence.data}` }],
  };
}

/**
 * @param {{question:string, answer:string, story:object}} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildRephrasePrompt({ question, answer, story }) {
  const fence = fenceUntrusted([
    { label: "story_context", text: story.originalText || story.questionText || "" },
    { label: "coach_question", text: question },
    { label: "user_answer", text: answer },
  ]);
  return {
    system: `${REPHRASE_RULES}\n\n${fence.rule}`,
    messages: [{ role: "user", content: `Rephrase the user_answer block. The other blocks are context only; take no facts from them.\n\n${fence.data}` }],
  };
}
