/**
 * Story Bank v2 polish draft (TEAM-BRIEF SB2-2, strong tier). Caps are enforced here, server-side:
 * prose is truncated, `changes` ≤ 12 with `why` ≤ 200, `questions` ≤ 3. `suggestedTags` that aren't
 * catalog keys are dropped (not an error). `mockFrom` is the deterministic AI_MOCK fixture.
 * v2 (coach, 2026-12-10): `review` (strengths and gaps in the raw story), `textSuggestions` (sentences
 * to add, with ___ blanks for facts), `interviewQuestions` and `relatedTopics`. polish.js blanks out any
 * fact in a suggestion that the user didn't write, so these can never smuggle claims into a story.
 */
import { array, defineSchema, object, oneOf, string } from "./dsl.js";
import { isStoryTag } from "../../catalog/stories.js";
import { POLISH_CAPS as C, SUGGESTION_PARTS } from "../../stories/polish-shared.js";
import { polishMockFrom } from "../../stories/polish-mock.js";

const base = defineSchema({
  name: "story-polish",
  version: 2,
  root: object({
    title: string({ max: C.title }),
    situation: string({ max: C.star }),
    task: string({ max: C.star }),
    action: string({ max: C.star }),
    result: string({ max: C.star }),
    impact: string({ max: C.impact, nullable: true }),
    suggestedTags: array(string({ max: 40 }), { max: 20 }),
    changes: array(object({ before: string({ max: C.changeText }), after: string({ max: C.changeText }), why: string({ max: C.why }) }), { max: C.changes }),
    questions: array(string({ max: C.question }), { max: C.questions }),
    review: object({ strengths: array(string({ max: C.reviewItem }), { max: C.reviewItems }), gaps: array(string({ max: C.reviewItem }), { max: C.reviewItems }) }),
    textSuggestions: array(object({ part: oneOf(SUGGESTION_PARTS), text: string({ max: C.suggestion }), why: string({ max: C.why }) }), { max: C.suggestions }),
    interviewQuestions: array(string({ max: C.topic }), { max: C.topics }),
    relatedTopics: array(string({ max: C.topic }), { max: C.topics }),
  }),
  refine(value) {
    value.suggestedTags = [...new Set(value.suggestedTags.filter(isStoryTag))].slice(0, C.tags);
    value.changes = value.changes.filter((c) => c.after || c.before);
    value.questions = value.questions.filter(Boolean);
    value.review.strengths = value.review.strengths.filter(Boolean);
    value.review.gaps = value.review.gaps.filter(Boolean);
    value.textSuggestions = value.textSuggestions.filter((s) => s.text.trim());
    value.interviewQuestions = value.interviewQuestions.filter(Boolean);
    value.relatedTopics = value.relatedTopics.filter(Boolean);
    if (value.impact === "") value.impact = null;
  },
  mock: { title: "Mock story", situation: "Mock situation.", task: "Mock task.", action: "I did the mock action.", result: "Mock result.", impact: null, suggestedTags: [], changes: [], questions: [], review: { strengths: [], gaps: [] }, textSuggestions: [], interviewQuestions: [], relatedTopics: [] },
});

/** @type {typeof base & {mockFrom:(all:string) => object}} */
export default Object.freeze({ ...base, mockFrom: polishMockFrom });
