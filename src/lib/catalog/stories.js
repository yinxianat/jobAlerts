/**
 * Story Bank catalog (TEAM-BRIEF "STORY BANK v1 BRIEF" SB-3): theme tags and interview-style
 * prompts. Pure, no imports, so both the client and the server use the same keys. Tag and
 * prompt keys are stored on Story rows, so a key may be added but never renamed or removed.
 */

/** The two question kinds (mirrors the Prisma `QuestionKind` enum). */
export const QUESTION_KINDS = Object.freeze(["BEHAVIORAL", "TECHNICAL"]);

/** Plain-English labels for the question kinds. */
export const QUESTION_KIND_LABEL = Object.freeze({ BEHAVIORAL: "Behavioral", TECHNICAL: "Technical" });

const tag = (key, group, label, hint) => Object.freeze({ key, group, label, hint });

/**
 * Theme tags. `group` is the question kind the tag belongs to.
 * @type {ReadonlyArray<{key:string, group:"BEHAVIORAL"|"TECHNICAL", label:string, hint:string}>}
 */
export const STORY_TAGS = Object.freeze([
  tag("going_beyond", "BEHAVIORAL", "Going beyond", "You did more than was asked."),
  tag("ownership", "BEHAVIORAL", "Ownership", "You took responsibility for something end to end."),
  tag("leadership", "BEHAVIORAL", "Leadership", "You led people or a piece of work."),
  tag("influence", "BEHAVIORAL", "Influence", "You changed someone's mind without authority."),
  tag("conflict", "BEHAVIORAL", "Conflict", "You worked through a disagreement with someone."),
  tag("disagree_commit", "BEHAVIORAL", "Disagree and commit", "You disagreed, then fully supported the decision."),
  tag("failure_learning", "BEHAVIORAL", "Failure and learning", "Something went wrong and you learned from it."),
  tag("ambiguity", "BEHAVIORAL", "Ambiguity", "You made progress when things were unclear."),
  tag("prioritization", "BEHAVIORAL", "Prioritization", "You chose what to do first, and what not to do."),
  tag("deadline_pressure", "BEHAVIORAL", "Deadline pressure", "You delivered under a tight deadline."),
  tag("teamwork", "BEHAVIORAL", "Teamwork", "You worked well with others toward a goal."),
  tag("mentoring", "BEHAVIORAL", "Mentoring", "You helped someone grow."),
  tag("customer_focus", "BEHAVIORAL", "Customer focus", "You put the customer or user first."),
  tag("initiative", "BEHAVIORAL", "Initiative", "You started something nobody asked for."),
  tag("impact_metrics", "BEHAVIORAL", "Impact and numbers", "Your work moved a measurable number."),
  tag("feedback", "BEHAVIORAL", "Feedback", "You gave or received hard feedback."),
  tag("technical_deep_dive", "TECHNICAL", "Technical deep dive", "A piece of work you can explain in detail."),
  tag("system_design", "TECHNICAL", "System design", "You designed a system and made trade-offs."),
  tag("debugging", "TECHNICAL", "Debugging", "You found and fixed a hard problem."),
  tag("performance", "TECHNICAL", "Performance", "You made something faster or cheaper."),
  tag("scaling", "TECHNICAL", "Scaling", "You helped a system handle much more load."),
  tag("reliability", "TECHNICAL", "Reliability", "You made a system fail less, or recover faster."),
  tag("migration", "TECHNICAL", "Migration", "You moved a system or data from old to new."),
  tag("security", "TECHNICAL", "Security", "You found or fixed a security risk."),
  tag("data_quality", "TECHNICAL", "Data quality", "You made data more correct or trustworthy."),
  tag("automation", "TECHNICAL", "Automation", "You automated manual work."),
  tag("code_quality", "TECHNICAL", "Code quality", "You made code easier to change or test."),
]);

/** @type {readonly string[]} every tag key */
export const STORY_TAG_KEYS = Object.freeze(STORY_TAGS.map((t) => t.key));

/** @type {Readonly<Record<string, {key:string, group:string, label:string, hint:string}>>} */
export const STORY_TAG_BY_KEY = Object.freeze(Object.fromEntries(STORY_TAGS.map((t) => [t.key, t])));

const prompt = (key, tagKey, text) => Object.freeze({ key, text, tag: tagKey, kind: STORY_TAG_BY_KEY[tagKey].group });

/**
 * Interview-style prompts to help the user remember a moment. Each maps to one tag; the
 * prompt's `kind` is its tag's group.
 * @type {ReadonlyArray<{key:string, text:string, tag:string, kind:"BEHAVIORAL"|"TECHNICAL"}>}
 */
export const STORY_PROMPTS = Object.freeze([
  prompt("beyond_needed", "going_beyond", "Tell me about a time you went beyond what was needed."),
  prompt("beyond_customer", "going_beyond", "Tell me about a time you did extra work that nobody would have noticed."),
  prompt("owned_end_to_end", "ownership", "Tell me about something you owned from start to finish."),
  prompt("owned_problem", "ownership", "Tell me about a problem that wasn't yours, but you fixed it anyway."),
  prompt("led_project", "leadership", "Tell me about a time you led a project or a group of people."),
  prompt("influenced_without_authority", "influence", "Tell me about a time you convinced others without having authority over them."),
  prompt("disagreement_teammate", "conflict", "Tell me about a disagreement with a teammate and how you resolved it."),
  prompt("difficult_person", "conflict", "Tell me about a time you worked with a difficult person."),
  prompt("disagreed_then_committed", "disagree_commit", "Tell me about a decision you disagreed with but supported anyway."),
  prompt("biggest_mistake", "failure_learning", "Tell me about a mistake you made and what you learned."),
  prompt("project_failed", "failure_learning", "Tell me about a project that didn't go as planned."),
  prompt("unclear_requirements", "ambiguity", "Tell me about a time the goal or requirements were unclear."),
  prompt("too_much_work", "prioritization", "Tell me about a time you had too much to do. How did you choose?"),
  prompt("said_no", "prioritization", "Tell me about a time you said no to a request."),
  prompt("tight_deadline", "deadline_pressure", "Tell me about a time you delivered under a tight deadline."),
  prompt("team_success", "teamwork", "Tell me about a team success you're proud of, and your part in it."),
  prompt("cross_team", "teamwork", "Tell me about working with another team to get something done."),
  prompt("helped_grow", "mentoring", "Tell me about a time you helped a colleague grow."),
  prompt("customer_need", "customer_focus", "Tell me about a time you changed your plan because of a customer or user."),
  prompt("started_something", "initiative", "Tell me about something you started that nobody asked you to do."),
  prompt("measurable_impact", "impact_metrics", "Tell me about work that moved a number: revenue, cost, time or errors."),
  prompt("hard_feedback", "feedback", "Tell me about a time you received hard feedback. What did you do?"),
  prompt("gave_feedback", "feedback", "Tell me about a time you gave someone difficult feedback."),
  prompt("proudest_technical", "technical_deep_dive", "Walk me through the technical work you're most proud of."),
  prompt("designed_system", "system_design", "Tell me about a system you designed and a trade-off you made."),
  prompt("hardest_bug", "debugging", "Describe the hardest bug you've fixed."),
  prompt("production_incident", "debugging", "Tell me about a production incident you helped resolve."),
  prompt("made_faster", "performance", "Tell me about a time you made something much faster."),
  prompt("handled_growth", "scaling", "Tell me about a system that had to handle much more traffic or data."),
  prompt("improved_reliability", "reliability", "Tell me about a time you made a system more reliable."),
  prompt("big_migration", "migration", "Tell me about a migration you planned or carried out."),
  prompt("security_fix", "security", "Tell me about a security problem you found or fixed."),
  prompt("bad_data", "data_quality", "Tell me about a time you found and fixed bad data."),
  prompt("automated_work", "automation", "Tell me about manual work you automated."),
  prompt("cleaned_code", "code_quality", "Tell me about a time you made code easier to change or test."),
]);

/** @type {readonly string[]} every prompt key */
export const STORY_PROMPT_KEYS = Object.freeze(STORY_PROMPTS.map((p) => p.key));

/** @type {Readonly<Record<string, {key:string, text:string, tag:string, kind:string}>>} */
export const STORY_PROMPT_BY_KEY = Object.freeze(Object.fromEntries(STORY_PROMPTS.map((p) => [p.key, p])));

/**
 * @param {unknown} key
 * @returns {boolean} true for a catalog tag key
 */
export function isStoryTag(key) {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(STORY_TAG_BY_KEY, key);
}

/**
 * @param {unknown} key
 * @returns {boolean} true for a catalog prompt key
 */
export function isStoryPrompt(key) {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(STORY_PROMPT_BY_KEY, key);
}

/**
 * Tags of one question kind, in catalog order.
 * @param {"BEHAVIORAL"|"TECHNICAL"} kind
 * @returns {Array<{key:string, group:string, label:string, hint:string}>}
 */
export function tagsForKind(kind) {
  return STORY_TAGS.filter((t) => t.group === kind);
}

/**
 * @param {string} key
 * @returns {string} the tag's label, or the key itself for an unknown key
 */
export function storyTagLabel(key) {
  return STORY_TAG_BY_KEY[key]?.label ?? key;
}

/**
 * Pick a random prompt, never the one shown just before (so [Another] always changes it).
 * @param {{exclude?:string|null, random?:() => number}} [options] `random` is a test seam
 * @returns {{key:string, text:string, tag:string, kind:string}}
 */
export function randomPrompt({ exclude = null, random = Math.random } = {}) {
  const pool = exclude ? STORY_PROMPTS.filter((p) => p.key !== exclude) : STORY_PROMPTS;
  const i = Math.min(pool.length - 1, Math.floor(random() * pool.length));
  return pool[Math.max(0, i)];
}

/**
 * `count` different prompts for the empty state, each with a different tag.
 * @param {number} count
 * @param {{random?:() => number}} [options]
 * @returns {Array<{key:string, text:string, tag:string, kind:string}>}
 */
export function samplePrompts(count, { random = Math.random } = {}) {
  const pool = [...STORY_PROMPTS];
  const out = [];
  while (out.length < count && pool.length) {
    const i = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    const [p] = pool.splice(i, 1);
    if (!out.some((o) => o.tag === p.tag)) out.push(p);
  }
  return out;
}
