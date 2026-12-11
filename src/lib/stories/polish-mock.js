/**
 * Deterministic `story-polish` and `story-judge` mock fixtures (SB2-4), used only when AI_MOCK=1 on a
 * local deployment (`src/lib/ai/mock.js` calls a schema module's `mockFrom`). The draft is built from
 * the user's own fenced words, so a normal draft has no new claims. Triggers typed into the story:
 *   __newclaim__     → the draft adds "a team of 40 engineers" and "30%"; the judge stays silent,
 *                      so only the rules extractor can catch them (SB2-7)
 *   __questions__    → three questions about missing specifics
 *   __judgerefuse__  → the judge refuses (the session shows `judgeUnavailable`)
 *   __judgeclaim__   → the judge reports one extra claim
 *   __suggestclaim__ → a suggested sentence invents "cut costs by 30%" and a topic names "Acme Corp";
 *                      polish.js must blank the first and drop the second
 * Pure; no fs.
 */

function fenced(all, label) {
  const m = String(all).match(new RegExp(`<data_[0-9a-f]{16} label="${label}">\\n([\\s\\S]*?)\\n</data_[0-9a-f]{16}>`));
  return m ? m[1] : "";
}

function sentences(text) {
  return String(text)
    .replace(/__[a-z]+__/g, " ")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);

/**
 * The polish fixture.
 * @param {string} all the flattened system prompt and messages
 * @returns {object} a `story-polish` value
 */
export function polishMockFrom(all) {
  const words = fenced(all, "your_words");
  const parts = sentences(words);
  const feedbackTexts = [...String(all).matchAll(/<data_[0-9a-f]{16} label="feedback_\d+">\n([\s\S]*?)\n<\/data_[0-9a-f]{16}>/g)].map((m) => m[1].trim()).filter(Boolean);
  const first = parts[0] ?? "Something happened at work";
  const rest = parts.slice(1);
  const title = first.replace(/[.!?]+$/, "").slice(0, 60);
  const action = [rest.length ? rest.map(sentence).join(" ") : "I worked on the problem.", ...feedbackTexts.map(sentence)].join(" ");
  const draft = {
    title,
    situation: sentence(first),
    task: "I needed to sort this out.",
    action,
    result: "The problem was solved.",
    impact: null,
    suggestedTags: ["ownership"],
    changes: [{ before: first, after: sentence(first), why: "Moved into the Situation part of STAR." }, { before: "", after: "I needed to sort this out.", why: "Added a Task sentence so the story has all four parts." }],
    questions: ["What changed because of your work? A number helps."],
    review: { strengths: ["You describe a real problem in your own words."], gaps: ["The result is not clear yet: what changed because of your work?"] },
    textSuggestions: [
      { part: "result", text: "As a result, ___ improved from ___ to ___.", why: "A measured result makes the story stronger." },
      { part: "action", text: "I personally ___, which was the hardest part.", why: "Shows your own part." },
    ],
    interviewQuestions: ["Tell me about a time you solved a difficult problem."],
    relatedTopics: ["A time you helped a teammate get unblocked."],
  };
  if (all.includes("__suggestclaim__")) {
    draft.textSuggestions.push({ part: "result", text: "This cut costs by 30% for the team.", why: "Adds a result." });
    draft.relatedTopics.push("The time you rebuilt billing at Acme Corp.");
  }
  if (all.includes("__newclaim__")) {
    draft.result = "I led a team of 40 engineers and cut costs by 30%.";
    draft.changes.push({ before: "", after: draft.result, why: "Stronger result sentence." });
  }
  if (all.includes("__questions__")) {
    draft.questions = ["How many customers were affected?", "How long did the fix take?", "What did you measure afterwards?"];
  }
  return draft;
}

/**
 * The judge fixture.
 * @param {string} all
 * @returns {object|"refusal"} a `story-judge` value, or "refusal"
 */
export function judgeMockFrom(all) {
  if (all.includes("__judgerefuse__")) return "refusal";
  if (all.includes("__judgeclaim__")) return { claims: ["The problem was solved"] };
  return { claims: [] };
}

/**
 * Coach Q&A follow-up questions fixture (2026-12-10). Skips questions found in the already_asked block,
 * so "Ask me more" visibly moves on.
 * @param {string} all
 * @returns {object} a `story-questions` value
 */
export function questionsMockFrom(all) {
  const asked = fenced(all, "already_asked").toLowerCase();
  const answered = [...String(all).matchAll(/Q: ([^\n]*)/g)].map((m) => m[1].toLowerCase());
  const pool = [
    "What was your own part in this, step by step?",
    "How did you know it worked? What did you measure?",
    "What was the hardest decision, and what else did you consider?",
    "Who else was involved, and how did you work with them?",
    "What would you do differently next time?",
    "What did you learn from it?",
  ];
  return { questions: pool.filter((q) => !asked.includes(q.toLowerCase()) && !answered.includes(q.toLowerCase())).slice(0, 3) };
}

/**
 * Coach Q&A rephrase fixture: tidies the user's answer. `__rephraseclaim__` adds an invented number,
 * which the server must flag.
 * @param {string} all
 * @returns {object} a `story-rephrase` value
 */
export function rephraseMockFrom(all) {
  const answer = sentences(fenced(all, "user_answer")).map(sentence).join(" ") || "I did the work.";
  const text = all.includes("__rephraseclaim__") ? `${answer} It saved 25 hours a week.` : `In short: ${answer}`;
  return { text, why: "Clearer sentences and a short opening." };
}
