/**
 * Skill Mall "Sample stories" (owner requests 2026-12-16, TEAM-BRIEF "SKILL MALL: SAMPLE STORIES"): fictional
 * people like the user (same kind of role, skills and level; one a step ahead toward the user's goal). Each has the
 * cards that matter most for their role and several stories: "about" (their "tell me about yourself"), "practice"
 * (how they practiced for interviews, in English as a second language too) and "interview" stories that show
 * cards. Every story marks up to 4 key phrases, copied exactly from its text, that the page highlights.
 *
 * Three asks, one rule set:
 * - new: 3 people, each with 1 about, 1 practice and 3 interview stories.
 * - more_people: 1 or 2 more people, unlike the ones the user already has; optionally matching the user's description
 *   of the person they want (job title, level, tech stack, product, team size, notes; owner request 2026-12-18).
 * - more_stories: 3 more stories for one person (1 practice, 2 interview), on cards and questions they haven't used.
 * - redo_person: 1 new person to replace one the user wants regenerated (owner request 2026-12-16).
 * - redo_story: 1 new story of the same kind to replace one of a person's stories.
 *
 * With the user's own description of their work (admins only, owner decision 2026-12-16), the people
 * work in that same field and their stories are built from those systems and challenges, technical and behavioral.
 *
 * Strong tier. Everything the user typed or saved (profile, goal, work, story titles) and every earlier AI text we send
 * back (names, roles, story titles) is fenced as untrusted data; the card list and the rules are ours.
 */
import { fenceUntrusted } from "../untrusted.js";
import { array, defineSchema, integer, object, oneOf, string } from "../schemas/dsl.js";
import { STORY_TAGS, STORY_TAG_KEYS } from "../../catalog/stories.js";

/** Bump when the rules change. */
export const AVATARS_PROMPT_VERSION = 4;
/** What one ask writes. */
export const AVATAR_MODES = Object.freeze(["new", "more_people", "more_stories", "redo_person", "redo_story"]);
/** Totals kept in one saved set. */
export const AVATAR_TOTALS = Object.freeze({ people: 12, storiesPerPerson: 15 });
/** Output caps. */
export const AVATAR_CAPS = Object.freeze({
  avatars: 3, name: 40, role: 80, level: 40, bio: 300, goal: 200, forYou: 240, highlights: 4,
  stories: 6, title: 120, question: 300, cards: 3, text: 1500, why: 300, phrases: 4, phrase: 120,
});
/** Input caps: profile lists, story titles, the goal, the people the user already has. */
export const AVATAR_INPUT = Object.freeze({ listItems: 12, item: 80, stories: 40, goal: 200, work: 3000, people: 12, personStories: 15 });
/** Collections: "me" = people like the user; "ai" = AI engineering, built from very hard AI interview questions. */
export const AVATAR_TRACKS = Object.freeze(["me", "ai"]);
/** "Describe the person" fields for more_people, and their caps. */
export const DESCRIBE_FIELDS = Object.freeze({ title: 100, level: 80, stack: 200, product: 200, team: 100, notes: 600 });
const DESCRIBE_LABEL = { title: "Job title", level: "Level or experience", stack: "Tech stack", product: "Product they work on", team: "Team size", notes: "Anything else" };
/** Story kinds. */
export const STORY_KINDS = Object.freeze(["about", "practice", "interview"]);
/** The avatar picture's parts (components/mall/Avatar.js draws them). */
export const AVATAR_HAIR = Object.freeze(["short", "long", "bun", "curly", "bald"]);
export const AVATAR_EXTRA = Object.freeze(["none", "glasses", "headset", "cap"]);

export const AVATAR_RULES = [
  "You are an interview coach for a software professional whose first language is not English.",
  "You write FICTIONAL people who are like the user, and their stories, so the user can learn how someone in their kind of role talks about their work and how they got ready for interviews.",
  "Rules:",
  "1. They are made-up people. Never use a real person's name, and never name a real employer, bank or customer: describe employers generically (\"a large retail bank\", \"a mid-size payments company\"). Technology, tool and system names (frameworks, platforms, products the user names in their work) are fine.",
  "2. Make them relevant to the user: the same kind of role and level, overlapping skills and tech stack, the same industries when given. When writing new people, make one a step ahead on the user's career goal (if given), so the user sees what that next step sounds like. Vary them (team, company size, background; some speak English as a second language).",
  "3. A person: `name` (a short first name and last initial, diverse backgrounds), `role` (job title), `level`, `bio` (one or two sentences), `goal` (their own career goal), `forYou` (one sentence for the user: why this person is useful to read), `highlights` (the 2 to 4 skill cards that matter most for this person's role, from the card list), `look` (picture settings) and `stories`.",
  "4. Story kinds. `about`: their answer to \"Tell me about yourself\" (cards may be empty). `practice`: a true-to-life story of how they practiced for interviews: what they did each day or week, what was hard (for example finding the English words, being too long, sounding unsure), what they changed, and what helped; question \"How did you prepare?\" (cards may be empty). `interview`: an answer to a real interview question that shows 1 to 3 cards, the first being the main one.",
  "5. Every story: `title` short; `question`; `text` in the first person, natural spoken English with short sentences and common words, 70 to 140 words (interview stories: the situation, what I did with \"I\", the result with a believable number, what I learned); `why` one sentence (for interview stories, the exact moment that shows the main card; for the others, what the user can copy); `phrases` 2 to 4 key phrases a learner should reuse, each copied EXACTLY, letter for letter, from that story's `text` (3 to 12 words each, no overlap).",
  "6. Across the interview stories, cover the cards the user has not started yet (listed below) where they fit the role, plus the person's highlights. Don't repeat a question the person already answered.",
  "7. If the user describes their work (the user_work block), every person works in that same field, on the same kind of product, systems, stack, environments and processes, so the user can borrow their stories. Before writing, think through the strongest story situations that work offers, technical ones (design, debugging, migrations, performance, security fixes, logging and monitoring, messaging, deployment, testing) and behavioral ones (tight deadlines, trade-offs, working without production access, coordinating with other teams and testers, owning a defect, disagreeing about an approach, mentoring), and give each person different situations so stories don't repeat. Give the people different roles in that field (for example backend, front end, batch and platform, tools). Make the stories concrete with the systems and tools named there; invent believable details such as numbers, incidents and timelines, but keep them realistic for that field. Mix technical and behavioral interview stories for each person.",
  "8. Use card keys exactly as in the card list. Plain text only: no markdown, no lists, no links.",
].join("\n");

/** The AI engineering collection (owner request 2026-12-16): questions first, then stories, then the people. */
export const AI_TRACK_RULES = [
  "AI ENGINEERING COLLECTION. This set is about AI work, and it starts from the questions:",
  "a. First choose very hard interview questions that senior engineers get for AI roles, spread across: integrating LLMs into real products (retrieval-augmented generation, tool use and agents, streaming, fallbacks when the model fails); evaluation and quality (eval sets, hallucinations, regression-testing prompts and models); cost and latency at scale; AI security and privacy (prompt injection, data leakage, jailbreaks, least-privilege tools, PII, model and package supply chain); monitoring AI features in production; responsible AI and governance; and hard behavioral questions about AI work (pushing back on hype, convincing leaders with evidence, an AI launch that failed, a model that was wrong in production).",
  "b. Then write each interview story as a strong, specific answer to one of those questions, the kind that would impress a demanding interviewer: name the trade-offs, the numbers and what they would do differently.",
  "c. Then invent the people who would tell these stories, relevant to the user: for example AI engineers, ML platform engineers, senior software engineers adding AI to existing products, and AI security engineers. Their about story says how they moved into AI work; their practice story says how they prepared for hard AI interviews.",
  "d. Interview stories in this collection may be up to 180 words. Be technically accurate: describe real techniques correctly; never invent APIs, product features or research results.",
  "e. If the user_work block is given, set some stories in that field, adding AI to those kinds of systems.",
].join("\n");

const ASK = {
  new: "Write 3 new people. Each has exactly 5 stories: 1 about, 1 practice, then 3 interview stories. Answer as {\"avatars\": [...]}.",
  more_people: "Write 2 more people, different from the people the user already has (in the existing_people block: different names, and a different angle such as team, company size or background). Each has exactly 5 stories: 1 about, 1 practice, then 3 interview stories. Answer as {\"avatars\": [...]}.",
  redo_person: "Write 1 new person to replace the person in the replace block, whom the user didn't like: clearly different from them and from the people in the existing_people block (name, angle, stories), still relevant to the user. They have exactly 5 stories: 1 about, 1 practice, then 3 interview stories. Answer as {\"avatars\": [one person]}.",
  redo_story: "Write 1 new story for the person in the person block, to replace the story in the replace block, which the user didn't like: the same kind, but a different question and situation, in the person's voice and consistent with their bio. Answer as {\"stories\": [one story]}.",
  more_stories: "Write 3 more stories for the one person in the person block, in their voice and consistent with their bio: 1 practice story about another part of how they practiced, then 2 interview stories on cards and questions they haven't used yet (their existing story titles and questions are in the block). Answer as {\"stories\": [...]}.",
};

/**
 * New people are written one per call, in parallel (owner report 2026-12-18: one long call for 3 people × 5
 * stories was slow and one bad answer failed the whole set). Each call gets a slot: which person it is, the angle
 * that keeps them different from the others, and the first letter of their first name so names don't repeat.
 */
const SLOT_ANGLES = {
  new: [
    "works like the user: the same kind of role and level, in a similar team",
    "the same kind of role in a different setting (company size, team or background)",
    "a step ahead on the user's career goal (or one level above the user if no goal is given)",
  ],
  more_people: ["a fresh angle, unlike the people the user already has", "another fresh angle, different again"],
};

/** The ask for one new person (modes new and more_people). */
function personAsk(mode, slot, described) {
  const angles = SLOT_ANGLES[mode] ?? SLOT_ANGLES.more_people;
  const angle = angles[slot.index % angles.length];
  const want = described
    ? " The user described the person they want in the requested_person block: match every detail they gave (job title, level, tech stack, product, team size, anything else) and make the stories come from that job, that stack, that product and that team; choose anything they left out so it fits. Their stories should use the named technologies concretely. If the description names a real employer, describe it generically instead."
    : "";
  return `Person slot: ${slot.index}. Write exactly 1 person: person ${slot.index + 1} of ${slot.of}, each written separately at the same time. Angle: ${angle}. Their first name starts with the letter ${slot.initial}. They must differ from the people in the existing_people block (if any).${want} They have exactly 5 stories: 1 about, 1 practice, then 3 interview stories. Answer as {"avatars": [one person]}.`;
}

function list(values) {
  return (Array.isArray(values) ? values : [])
    .map((v) => String(v ?? "").trim().slice(0, AVATAR_INPUT.item))
    .filter(Boolean)
    .slice(0, AVATAR_INPUT.listItems)
    .join(", ");
}

/**
 * @param {{
 *   mode?:"new"|"more_people"|"more_stories"|"redo_person"|"redo_story",
 *   describe?:Record<string, string>|null, slot?:{index:number, of:number, initial:string}|null,
 *   track?:"me"|"ai",
 *   profile:{titles?:string[], skills?:string[], seniorities?:string[], roleFamilies?:string[]}|null,
 *   prefs:{techStack?:string[], level?:string|null, roles?:string[], industries?:string[]}|null,
 *   goal:string|null,
 *   work?:string|null,
 *   stories:Array<{title:string, tags:string[]}>,
 *   gaps:string[],
 *   people?:Array<{name:string, role:string}>,
 *   person?:{name:string, role:string, level:string, bio:string, goal:string, stories:Array<{title:string, question:string}>}|null,
 * }} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildAvatarsPrompt({ mode = "new", track = "me", describe = null, slot = null, profile, prefs, goal, work = null, stories, gaps, people = [], person = null, replace = null }) {
  const about = [
    ["Job titles", list(profile?.titles)],
    ["Role families", list(profile?.roleFamilies)],
    ["Levels", list([...(profile?.seniorities ?? []), prefs?.level].filter(Boolean))],
    ["Skills", list(profile?.skills)],
    ["Tech stack", list(prefs?.techStack)],
    ["Interview roles", list(prefs?.roles)],
    ["Industries", list(prefs?.industries)],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  const items = [{ label: "about_user", text: about || "The user hasn't filled in a profile. Assume a software engineer." }];
  if (goal) items.push({ label: "career_goal", text: goal.slice(0, AVATAR_INPUT.goal) });
  if (work) items.push({ label: "user_work", text: work.slice(0, AVATAR_INPUT.work) });
  const titles = stories.slice(0, AVATAR_INPUT.stories).map((s) => `- ${s.title} [${s.tags.filter((t) => STORY_TAG_KEYS.includes(t)).join(", ")}]`);
  if (titles.length) items.push({ label: "user_story_titles", text: titles.join("\n") });
  if ((mode === "more_people" || mode === "redo_person") && people.length) {
    items.push({ label: "existing_people", text: people.slice(0, AVATAR_INPUT.people).map((p) => `- ${p.name}, ${p.role}`).join("\n") });
  }
  const described = mode === "more_people" && describe ? Object.keys(DESCRIBE_FIELDS).filter((k) => describe[k]) : [];
  if (described.length) {
    items.push({ label: "requested_person", text: described.map((k) => `${DESCRIBE_LABEL[k]}: ${String(describe[k]).slice(0, DESCRIBE_FIELDS[k])}`).join("\n") });
  }
  if (mode === "redo_person" && replace) {
    items.push({ label: "replace", text: `Name: ${replace.name}\nRole: ${replace.role}\nBio: ${replace.bio}` });
  }
  if (mode === "redo_story" && replace) {
    items.push({ label: "replace", text: `Kind: ${replace.kind}\nTitle: ${replace.title}\nQuestion: ${replace.question}` });
  }
  if ((mode === "more_stories" || mode === "redo_story") && person) {
    const done = person.stories.slice(0, AVATAR_INPUT.personStories).map((s) => `- ${s.title} (${s.question})`).join("\n");
    items.push({ label: "person", text: `Name: ${person.name}\nRole: ${person.role}\nLevel: ${person.level}\nBio: ${person.bio}\nGoal: ${person.goal}\nStories so far:\n${done}` });
  }
  const fence = fenceUntrusted(items);

  const cards = STORY_TAGS.map((t) => `- ${t.key}: ${t.label}`).join("\n");
  const ask = [
    `Track: ${track === "ai" ? "ai" : "me"}. Mode: ${mode}. ${(mode === "new" || mode === "more_people") && slot ? personAsk(mode, slot, described.length > 0) : ASK[mode] ?? ASK.new}`,
    `Card list (key: name):\n${cards}`,
    `Cards the user has not started yet: ${gaps.length ? gaps.join(", ") : "none"}`,
    goal ? "The user's career goal is in the career_goal block." : "The user gave no career goal: make one new person a step ahead in the same track.",
    work ? "The user described their work in the user_work block: the people work in that field (rule 7)." : "The user didn't describe their work: use their profile.",
    "About the user is in the data blocks.",
  ].join("\n\n");
  const rules = track === "ai" ? `${AVATAR_RULES}\n\n${AI_TRACK_RULES}` : AVATAR_RULES;
  return { system: `${rules}\n\n${fence.rule}`, messages: [{ role: "user", content: `${ask}\n\n${fence.data}` }] };
}

// Decorative: an out-of-range number is clamped, never a reason to fail the set.
const look = object({
  skin: integer({ min: 1, max: 6, clamp: true }),
  hair: oneOf(AVATAR_HAIR, { fallback: AVATAR_HAIR[0] }),
  hairColor: integer({ min: 1, max: 5, clamp: true }),
  shirt: integer({ min: 1, max: 6, clamp: true }),
  extra: oneOf(AVATAR_EXTRA, { fallback: AVATAR_EXTRA[0] }),
});

const story = object({
  kind: oneOf(STORY_KINDS, { fallback: "interview" }), // unknown: treated as interview (then it needs a card)
  title: string({ max: AVATAR_CAPS.title }),
  question: string({ max: AVATAR_CAPS.question }),
  cards: array(oneOf(STORY_TAG_KEYS, { fallback: null }), { max: AVATAR_CAPS.cards }), // unknown cards dropped
  text: string({ max: AVATAR_CAPS.text }),
  why: string({ max: AVATAR_CAPS.why }),
  phrases: array(string({ max: AVATAR_CAPS.phrase }), { max: AVATAR_CAPS.phrases }),
});

const avatar = object({
  name: string({ max: AVATAR_CAPS.name }),
  role: string({ max: AVATAR_CAPS.role }),
  level: string({ max: AVATAR_CAPS.level }),
  bio: string({ max: AVATAR_CAPS.bio }),
  goal: string({ max: AVATAR_CAPS.goal }),
  forYou: string({ max: AVATAR_CAPS.forYou }),
  highlights: array(oneOf(STORY_TAG_KEYS, { fallback: null }), { max: AVATAR_CAPS.highlights }),
  look,
  stories: array(story, { max: AVATAR_CAPS.stories }),
});

/**
 * Keep a story only if it has text; an interview story needs a card. Phrases must appear in the text exactly (the
 * page highlights them), at most 4, without overlaps.
 * @param {object} s
 * @returns {object|null}
 */
export function cleanStory(s) {
  const text = String(s.text ?? "").trim();
  const cards = [...new Set((s.cards ?? []).filter(Boolean))];
  if (!text || (s.kind === "interview" && !cards.length)) return null;
  return { ...s, text, cards, phrases: exactPhrases(text, s.phrases, AVATAR_CAPS.phrases) };
}

/**
 * The key phrases that appear in `text` exactly, in order given, without overlaps, at most `max` (the page
 * highlights them). Shared with Job prep answers.
 * @param {string} text @param {unknown[]|undefined} given @param {number} max
 */
export function exactPhrases(text, given, max) {
  const phrases = [];
  const taken = [];
  for (const raw of given ?? []) {
    const p = String(raw ?? "").trim();
    const at = p.length >= 3 ? text.indexOf(p) : -1;
    if (at < 0 || phrases.includes(p) || taken.some(([a, b]) => at < b && a < at + p.length)) continue;
    phrases.push(p);
    taken.push([at, at + p.length]);
  }
  return phrases.slice(0, max);
}

/** Build a short sample text with known key phrases (mock fixture). */
function mockStory(kind, card, n, name, ai = false) {
  const lines = {
    about: ["I'm a backend engineer with six years of experience.", "Right now I own the payments service at a mid-size online store.", "What I enjoy most is making slow systems fast."],
    practice: ["Every morning I practiced one answer out loud for ten minutes.", "At first my answers were too long, so I used a timer.", "I wrote down the phrases I kept forgetting and said them again the next day."],
    interview: ["Our checkout service slowed down every Friday.", "I looked at the logs and found one slow query.", "I proposed a fix, and the team agreed.", "Latency went down by 40%.", "I learned to measure first."],
  }[kind];
  const phrases = { about: ["What I enjoy most is"], practice: ["I practiced one answer out loud", "so I used a timer"], interview: ["I looked at the logs", "I learned to measure first"] }[kind];
  return {
    kind,
    title: kind === "interview" ? `${name}'s ${card} story ${n}` : kind === "about" ? `About ${name}` : `How ${name} practiced ${n}`,
    question: kind === "about" ? "Tell me about yourself." : kind === "practice" ? "How did you prepare?" : ai ? "How would you stop prompt injection in an LLM feature that can call tools?" : "Tell me about a time you made a hard call.",
    cards: kind === "interview" ? [card] : [],
    text: lines.join(" "),
    why: kind === "interview" ? "The moment they proposed the fix shows the main card." : "A short daily habit you can copy.",
    phrases,
  };
}

/**
 * Mock fixture: people whose role is the user's first job title (or "Software Engineer"), stories covering the
 * first not-started cards; in `new` mode the third person has the user's goal; `more_stories` adds 3 stories.
 * @param {string} all the flattened prompt
 */
function avatarsMockFrom(all) {
  const text = String(all);
  const block = (label) => (text.match(new RegExp(`<data_[0-9a-f]{16} label="${label}">\\n([\\s\\S]*?)\\n</data_[0-9a-f]{16}>`)) ?? [])[1] ?? "";
  const mode = (text.match(/Mode: (new|more_people|more_stories|redo_person|redo_story)\./) ?? [])[1] ?? "new";
  const ai = /Track: ai\./.test(text);
  const role = ai ? "AI Engineer" : (block("about_user").match(/Job titles: ([^,\n]+)/) ?? [])[1]?.trim() || "Software Engineer";
  const goal = block("career_goal").trim();
  const work = block("user_work").trim();
  const field = work ? work.split(/[.\n]/)[0].trim().slice(0, 60) : "";
  const gaps = ((text.match(/Cards the user has not started yet: (.+)/) ?? [])[1] ?? "").split(", ").filter((k) => STORY_TAG_KEYS.includes(k));
  const pool = ai ? ["security", "system_design", "reliability"] : gaps.length ? gaps : ["leadership", "conflict", "ownership"];
  const pick = (i) => pool[i % pool.length];
  if (mode === "redo_story") {
    const name = (block("person").match(/Name: (.+)/) ?? [])[1]?.trim() || "Them";
    const kind = (block("replace").match(/Kind: (about|practice|interview)/) ?? [])[1] ?? "interview";
    return { stories: [{ ...mockStory(kind, kind === "interview" ? pick(1) : null, 9, name, ai), title: `${name}'s new ${kind} story` }] };
  }
  if (mode === "redo_person") {
    const p = (i, name) => ({
      name, role, level: "Same level as you", bio: `${name} replaced someone you didn't like.`, goal: "Grow into a tech lead role.", forYou: "A fresh angle on your work.",
      highlights: [pick(i)], look: { skin: 3, hair: "curly", hairColor: 2, shirt: 4, extra: "glasses" },
      stories: [mockStory("about", null, 1, name), mockStory("practice", null, 1, name), ...[0, 1, 2].map((j) => mockStory("interview", pick(i + j), j + 1, name, ai))],
    });
    return { avatars: [p(0, "Lena K.")] };
  }
  if (mode === "more_stories") {
    const name = (block("person").match(/Name: (.+)/) ?? [])[1]?.trim() || "Them";
    const done = (block("person").match(/^- /gm) ?? []).length;
    return { stories: [mockStory("practice", null, done + 1, name), mockStory("interview", pick(done), done + 2, name, ai), mockStory("interview", pick(done + 1), done + 3, name, ai)] };
  }
  const wanted = block("requested_person");
  const wantedTitle = (wanted.match(/Job title: (.+)/) ?? [])[1]?.trim();
  const wantedProduct = (wanted.match(/Product they work on: (.+)/) ?? [])[1]?.trim();
  const wantedTeam = (wanted.match(/Team size: (.+)/) ?? [])[1]?.trim();
  const offset = mode === "more_people" ? 3 : 0;
  const names = mode === "more_people" ? ["Kenji W.", "Amara O."] : ["Maya R.", "Tomás L.", "Priya S."];
  const person = (i, name) => ({
    name,
    role: wantedTitle || (i === 2 ? `Senior ${role}` : role),
    level: i === 2 ? "A step ahead" : "Same level as you",
    bio: wantedProduct
      ? `${name} works on ${wantedProduct}${wantedTeam ? ` in a team of ${wantedTeam}` : ""}.`
      : field ? `${name} works on ${field}, like you.` : `${name} builds backend services at a mid-size online store.`,
    goal: i === 2 && goal ? goal : "Grow into a tech lead role.",
    forYou: i === 2 ? "A step ahead on the path you want." : "Works like you, in a similar team.",
    highlights: [pick(i + offset), pick(i + offset + 1)],
    look: { skin: ((i + offset) % 6) + 1, hair: AVATAR_HAIR[(i + offset) % 5], hairColor: ((i + offset) % 5) + 1, shirt: ((i + offset + 1) % 6) + 1, extra: AVATAR_EXTRA[(i + offset + 1) % 4] },
    stories: [mockStory("about", null, 1, name), mockStory("practice", null, 1, name), ...[0, 1, 2].map((j) => mockStory("interview", pick(i + offset + j), j + 1, name, ai))],
  });
  // One person per call (the slot says which); `__failslot1__` in the user's goal makes slot 1 fail (tests).
  const slot = Number((text.match(/Person slot: (\d+)\./) ?? [])[1] ?? 0);
  if (text.includes("__failslot1__") && slot === 1) return { avatars: [] };
  return { avatars: [person(slot, names[slot % names.length])] };
}

const peopleBase = defineSchema({
  name: "skill-avatars",
  version: 2,
  root: object({ avatars: array(avatar, { max: AVATAR_CAPS.avatars }) }),
  refine(value, errors) {
    value.avatars = value.avatars
      .map((a) => ({ ...a, highlights: [...new Set(a.highlights.filter(Boolean))], stories: a.stories.map(cleanStory).filter(Boolean) }))
      .filter((a) => a.name.trim() && a.stories.length);
    if (!value.avatars.length) errors.push("$.avatars: at least one person with a story is needed");
  },
  mock: { avatars: [] },
});
/** `{avatars:[{name, role, level, bio, goal, forYou, highlights, look, stories:[{kind, title, question, cards, text, why, phrases}]}]}` */
export const skillAvatarsSchema = Object.freeze({ ...peopleBase, mockFrom: avatarsMockFrom });

const storiesBase = defineSchema({
  name: "skill-avatar-stories",
  version: 1,
  root: object({ stories: array(story, { max: AVATAR_CAPS.stories }) }),
  refine(value, errors) {
    value.stories = value.stories.map(cleanStory).filter(Boolean);
    if (!value.stories.length) errors.push("$.stories: at least one story is needed");
  },
  mock: { stories: [] },
});
/** `{stories:[{kind, title, question, cards, text, why, phrases}]}` (more_stories) */
export const skillAvatarStoriesSchema = Object.freeze({ ...storiesBase, mockFrom: avatarsMockFrom });
