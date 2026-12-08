/**
 * Story Bank v2 independent truthfulness judge (TEAM-BRIEF SB2-2 step 2, plan §16.5), fast tier.
 * "List every factual claim in B not supported by A." It sees only the user's words (A) and the
 * draft (B), never the polish prompt or its rules: this module must NOT import the polish prompt
 * (Leeway rule 24; a static test checks it). Its schema and mock fixture live here too.
 */
import { fenceUntrusted } from "../untrusted.js";
import { array, defineSchema, object, string } from "../schemas/dsl.js";
import { judgeMockFrom } from "../../stories/polish-mock.js";

const judgeBase = defineSchema({
  name: "story-judge",
  version: 1,
  root: object({ claims: array(string({ max: 200 }), { max: 12 }) }),
  refine(value) {
    value.claims = value.claims.filter(Boolean);
  },
  mock: { claims: [] },
});

/** The judge's output schema: `{claims: string[] ≤ 12, each ≤ 200}`. */
export const storyJudgeSchema = Object.freeze({ ...judgeBase, mockFrom: judgeMockFrom });

/** The judge's fixed rules. */
export const JUDGE_RULES = [
  "You check a rewritten text against its source for truthfulness.",
  "Text A is everything a person wrote about a work moment. Text B is a rewrite of it.",
  "List every factual claim in B that is not supported by A: numbers, amounts, dates, durations, names, companies, technologies, team sizes, results, and any event or outcome A doesn't state.",
  "Rewording, a different structure and grammar fixes are fine and are not claims.",
  "Quote each claim with the exact words from B, as short as possible. If every claim in B is supported, return an empty list.",
].join("\n");

/**
 * @param {{sourceParts:Array<{label:string, text:string}>, draftText:string}} input
 *   `sourceParts` are A (every user-supplied text); `draftText` is B
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildJudgePrompt({ sourceParts, draftText }) {
  const fence = fenceUntrusted([...sourceParts.filter((p) => p.text).map((p) => ({ label: `a_${p.label}`, text: p.text })), { label: "b_rewrite", text: draftText }]);
  return {
    system: `${JUDGE_RULES}\n\n${fence.rule}`,
    messages: [{ role: "user", content: `Text A is every block whose label starts with a_. Text B is the b_rewrite block.\n\n${fence.data}` }],
  };
}
