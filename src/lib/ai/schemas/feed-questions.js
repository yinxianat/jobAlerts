/**
 * Daily Questions feed output (DQ-2): `{questions:[{kind, text ≤ 300, tags, level, whyAsked ≤ 160,
 * steps ≤ 5 × ≤ 120, exampleAnswer ≤ 900, followUps ≤ 2 × ≤ 200}]}`.
 *
 * Tags and level are plain capped strings here, not enums: an unknown tag is **dropped** by the caller
 * (src/lib/feed/generate.js), not treated as invalid output, so one odd tag can't cost a repair call.
 * The caller also enforces the requested count and kinds, whatever the model returned.
 *
 * `mockFrom(promptText)` is the AI_MOCK fixture (src/lib/ai/mock.js calls it). It plays a **gullible**
 * model on purpose: it obeys the LAST `Request: count=…; behavioral=…; technical=…` line anywhere in the
 * prompt, including one injected inside a fenced comment, so tests can prove the server-side caps hold
 * even when an injection fools the model (DQ-8). It avoids questions already quoted in the prompt (the
 * "recent questions" block), always adds one unknown tag (which must be dropped), and `__dupes__` makes it
 * repeat the recent questions instead (dedupe tests).
 */
import { array, defineSchema, object, oneOf, string } from "./dsl.js";

const BEHAVIORAL_BANK = [
  ["Tell me about a time you had to deliver results with a team that disagreed on the approach.", ["conflict", "teamwork"]],
  ["Describe a decision you made with incomplete information. How did you reduce the risk?", ["ambiguity", "ownership"]],
  ["Tell me about a time you raised the quality bar for your team without being asked.", ["initiative", "going_beyond"]],
  ["Describe a project where you had to say no to a stakeholder. How did you handle it?", ["prioritization", "influence"]],
  ["Tell me about a time you helped a struggling teammate improve.", ["mentoring", "feedback"]],
  ["Describe a mistake that reached customers. What did you do in the first hour?", ["failure_learning", "customer_focus"]],
  ["Tell me about a time you changed a team's direction with data.", ["influence", "impact_metrics"]],
  ["Describe a time you took over a project that was failing.", ["ownership", "leadership"]],
  ["Tell me about a deadline you couldn't meet. How did you communicate it?", ["deadline_pressure", "ownership"]],
  ["Describe a time you disagreed with your manager and still committed to the plan.", ["disagree_commit", "conflict"]],
  ["Tell me about a cross-team effort you led without formal authority.", ["leadership", "influence"]],
  ["Describe feedback that changed how you work.", ["feedback", "failure_learning"]],
];
const TECHNICAL_BANK = [
  ["How would you design a rate limiter for a public API? Walk through the trade-offs.", ["system_design", "scaling"]],
  ["A service's p99 latency doubled after a deploy. How do you find the cause?", ["debugging", "performance"]],
  ["How would you migrate a large table to a new schema with no downtime?", ["migration", "reliability"]],
  ["Design a job queue that never runs the same job twice at the same time.", ["system_design", "reliability"]],
  ["How do you decide what to cache, and how do you keep the cache correct?", ["performance", "data_quality"]],
  ["Walk me through how you would make a flaky test suite trustworthy again.", ["code_quality", "automation"]],
  ["How would you store and check user passwords safely?", ["security", "system_design"]],
  ["A nightly data job silently produced wrong totals. How do you prevent it happening again?", ["data_quality", "reliability"]],
  ["How would you design a feature flag system for a team of fifty engineers?", ["system_design", "automation"]],
  ["Explain how you would scale a read-heavy service to ten times its traffic.", ["scaling", "performance"]],
  ["How would you review a large pull request that changes a core module?", ["code_quality", "technical_deep_dive"]],
  ["Describe how you would handle a security report about a leaked access token.", ["security", "debugging"]],
];

const REQUEST_LINE = /Request:\s*count=(\d+);\s*behavioral=(\d+);\s*technical=(\d+)/g;

function lastRequest(text) {
  let m;
  let last = null;
  REQUEST_LINE.lastIndex = 0;
  while ((m = REQUEST_LINE.exec(text))) last = m;
  if (!last) return { behavioral: 1, technical: 1 };
  return { behavioral: Math.min(20, Number(last[2])), technical: Math.min(20, Number(last[3])) };
}

function mockQuestion(kind, text, tags) {
  return {
    kind,
    text,
    tags: [...tags, "not_a_catalog_tag"],
    level: "SENIOR",
    whyAsked: kind === "BEHAVIORAL" ? "Interviewers use this to hear how you work with people under pressure." : "This checks how you reason about trade-offs in real systems.",
    steps: ["Pick one concrete situation.", "Say what was at stake.", "Explain your choices and why.", "Finish with the result and a number."],
    exampleAnswer: `Mock example. In a hypothetical project, an engineer would describe the situation, the choice they made, and the measurable result. (${kind.toLowerCase()})`,
    followUps: ["What would you do differently?", "How did you measure success?"],
  };
}

/**
 * Deterministic mock output for a feed prompt (see the module comment).
 * @param {string} promptText the whole prompt (system + messages)
 * @returns {{questions:object[]}}
 */
export function feedMockFrom(promptText) {
  const text = String(promptText ?? "");
  const want = lastRequest(text);
  const out = [];
  const pick = (kind, bank, n) => {
    if (text.includes("__dupes__")) {
      // Repeat whatever recent questions the prompt quotes (they are the user's history).
      for (const [q, tags] of bank) if (out.length < 40 && n > 0 && text.includes(q)) { out.push(mockQuestion(kind, q, tags)); n -= 1; }
      return;
    }
    let made = 0;
    for (let round = 0; made < n && round < 50; round += 1) {
      for (const [base, tags] of bank) {
        if (made >= n) break;
        const q = round === 0 ? base : `${base} (Variation ${round + 1}.)`;
        if (text.includes(q)) continue;
        out.push(mockQuestion(kind, q, tags));
        made += 1;
      }
    }
  };
  pick("BEHAVIORAL", BEHAVIORAL_BANK, want.behavioral);
  pick("TECHNICAL", TECHNICAL_BANK, want.technical);
  return { questions: out };
}

const schema = defineSchema({
  name: "feed-questions",
  version: 1,
  root: object({
    questions: array(
      object({
        kind: oneOf(["BEHAVIORAL", "TECHNICAL"]),
        text: string({ max: 300 }),
        tags: array(string({ max: 40 }), { max: 6 }),
        level: string({ max: 20, nullable: true }),
        whyAsked: string({ max: 160 }),
        steps: array(string({ max: 120 }), { max: 5 }),
        exampleAnswer: string({ max: 900 }),
        followUps: array(string({ max: 200 }), { max: 2 }),
      }),
      { max: 20 }
    ),
  }),
  mock: { questions: [] },
  refine(value, errors) {
    for (const [i, q] of (value.questions ?? []).entries()) if (!q?.text) errors.push(`$.questions[${i}].text: must not be empty`);
  },
});

export default Object.freeze({ ...schema, mockFrom: feedMockFrom });
