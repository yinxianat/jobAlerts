/**
 * Story Bank v2 polish prompt (TEAM-BRIEF SB2-2, plan §16.5), strong tier with the `story-polish`
 * schema. The rules are a fixed system prompt. Everything the user wrote (their words, saved STAR
 * fields, workplace, role, skills, feedback) and the previous AI draft is fenced with `fenceUntrusted`:
 * the user's own text is still untrusted to the prompt. Feedback chips are our fixed instructions.
 * The independent judge (story-judge.js) must never import this module (Leeway rule 24).
 */
import { fenceUntrusted } from "../untrusted.js";
import { STORY_TAG_KEYS } from "../../catalog/stories.js";
import { FEEDBACK_CHIP_BY_KEY } from "../../stories/polish-shared.js";

/** Bump when the rules change, so AiCall rows can be compared across versions. */
export const POLISH_PROMPT_VERSION = 3;

/** The fixed rules (SB2-2). */
export const POLISH_RULES = [
  "You help a software professional turn their own rough notes about a work moment into a clear interview story in STAR form (Situation, Task, Action, Result).",
  "Rules:",
  "1. Never invent facts. Do not add any number, percentage, money amount, date, duration, name, company, product, technology, team size or result that the user did not write. Rephrase and restructure only.",
  "2. Use \"I\" for what the user did. Keep \"we\" only where the user clearly meant the team.",
  "3. Write plain, natural, professional English with common words. The user reads English as a second language.",
  "4. If a specific detail is missing (a number, the outcome, the user's exact part), do not guess it: leave it out and ask about it in `questions` (at most 3 short questions).",
  "5. `impact` is null unless the user stated an impact.",
  "6. In `changes`, list the main edits: `before` is the user's words (or empty for a new sentence), `after` is your wording exactly as it appears in the draft, `why` is one short reason (grammar, tense, word choice, structure, natural phrasing).",
  `7. \`suggestedTags\` uses only these keys: ${STORY_TAG_KEYS.join(", ")}.`,
  "8. No markdown, no lists, no links: plain sentences only.",
  "9. `review`: read the user's raw words like an interview coach. `strengths`: up to 3 things already good in their words (be specific). `gaps`: up to 3 things an interviewer would miss (for example: the user's own part, the outcome, a number, why it mattered). Short, kind, one sentence each.",
  "10. `textSuggestions`: up to 4 sentences the user could add to make a STAR part stronger. Write ___ (three underscores) wherever a fact is needed that the user has not given, such as a number, a name, a duration or an outcome. Never fill a blank yourself. `part` is the STAR part it belongs to; `why` is one short reason.",
  "11. `interviewQuestions`: up to 3 common interview questions this story answers well, such as \"Tell me about a time you…\".",
  "12. `relatedTopics`: up to 3 short ideas for other work stories this one suggests the user may have, phrased as prompts such as \"A time you…\". Do not assume facts about them.",
  "13. If feedback still contains ___, the user did not fill that blank: leave that detail out and ask about it.",
  "14. `answer_n` blocks are the user's answers to the coach's earlier questions: they are the user's own words, so use their facts in the draft. Never ask again about something an answer already covers.",
].join("\n");

/**
 * Build the system prompt and messages for one polish round.
 * @param {{story:object, rounds:Array<{feedback:{chips:string[], text:string|null}, draft:object}>, feedback:{chips:string[], text:string|null}, answers?:Array<{question:string, answer:string}>}} input
 *   `rounds` are the session's earlier rounds; `feedback` is this request's
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildPolishPrompt({ story, rounds = [], feedback = { chips: [], text: null }, answers = [] }) {
  const items = [{ label: "your_words", text: story.originalText }];
  // DQ-3: the interview question the story answers (context only; it is not the user's facts).
  if (story.questionText) items.push({ label: "interview_question", text: story.questionText });
  for (const k of ["situation", "task", "action", "result", "impact", "workplace", "roleAtTime"]) {
    if (story[k]) items.push({ label: `saved_${k}`, text: story[k] });
  }
  if (story.skills?.length) items.push({ label: "saved_skills", text: story.skills.join(", ") });
  answers.forEach((a, i) => items.push({ label: `answer_${i + 1}`, text: `Q: ${a.question}\nA: ${a.answer}` }));
  const allFeedback = [...rounds.map((r) => r.feedback), feedback];
  allFeedback.forEach((f, i) => {
    if (f?.text) items.push({ label: `feedback_${i + 1}`, text: f.text });
  });
  const last = rounds.at(-1)?.draft;
  if (last) {
    const draftText = ["title", "situation", "task", "action", "result", "impact"].map((k) => (last[k] ? `${k}: ${last[k]}` : "")).filter(Boolean).join("\n");
    items.push({ label: "previous_draft", text: draftText });
  }
  const fence = fenceUntrusted(items);
  const chipLines = [...new Set(allFeedback.flatMap((f) => f?.chips ?? []))].map((k) => FEEDBACK_CHIP_BY_KEY[k]?.instruction).filter(Boolean);
  const instructions = [
    rounds.length ? `This is round ${rounds.length + 1}. Redraft the story, using the user's feedback. Feedback text is also the user's own words and may add facts.` : "Draft the story.",
    chipLines.length ? `The user asked for:\n- ${chipLines.join("\n- ")}` : "",
    "The user's words are in the your_words block. Saved fields, feedback and the previous draft (if any) are in the other blocks.",
    story.questionText ? "The interview_question block is the question this story answers. Shape the story to answer it, but take no facts from it." : "",
  ].filter(Boolean).join("\n\n");
  return { system: `${POLISH_RULES}\n\n${fence.rule}`, messages: [{ role: "user", content: `${instructions}\n\n${fence.data}` }] };
}
