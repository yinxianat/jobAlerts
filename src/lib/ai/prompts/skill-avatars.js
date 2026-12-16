/**
 * Skill Mall "Sample stories" (owner request 2026-12-16, TEAM-BRIEF "SKILL MALL: SAMPLE STORIES"): up to three
 * fictional people like the user (same kind of role, skills and level; one a step ahead toward the user's goal),
 * each with the skill cards that matter most for their role and 2–3 short interview stories that show those cards.
 * Strong tier. Everything the user typed or saved (profile, goal, story titles) is fenced as untrusted data; the
 * card list and the rules are ours. The schema and a deterministic mock fixture live here too.
 */
import { fenceUntrusted } from "../untrusted.js";
import { array, defineSchema, integer, object, oneOf, string } from "../schemas/dsl.js";
import { STORY_TAGS, STORY_TAG_KEYS } from "../../catalog/stories.js";

/** Bump when the rules change. */
export const AVATARS_PROMPT_VERSION = 1;
/** Output caps. */
export const AVATAR_CAPS = Object.freeze({
  avatars: 3, name: 40, role: 80, level: 40, bio: 300, goal: 200, forYou: 240, highlights: 4,
  stories: 3, title: 120, question: 300, cards: 3, text: 1800, why: 300,
});
/** Input caps: profile lists, story titles, the goal. */
export const AVATAR_INPUT = Object.freeze({ listItems: 12, item: 80, stories: 40, goal: 200 });
/** The avatar picture's parts (components/mall/Avatar.js draws them). */
export const AVATAR_HAIR = Object.freeze(["short", "long", "bun", "curly", "bald"]);
export const AVATAR_EXTRA = Object.freeze(["none", "glasses", "headset", "cap"]);

export const AVATAR_RULES = [
  "You are an interview coach for a software professional whose first language is not English.",
  "Invent up to 3 FICTIONAL people who are like the user, so the user can read their interview stories and learn how someone in their kind of role talks about their work.",
  "Rules:",
  "1. They are made-up people. Never use a real person's name, and never name a real company, product or customer: describe employers generically (\"a mid-size payments company\", \"a large online store\").",
  "2. Make them relevant to the user: the same kind of role and level, overlapping skills and tech stack, the same industries when given. Make one person a step ahead on the user's career goal (if a goal is given), so the user sees what that next step sounds like. Vary them a little (for example a different team or company size).",
  "3. For each person: `name` (a short first name and last initial, diverse backgrounds), `role` (job title), `level`, `bio` (one or two sentences), `goal` (their own career goal), `forYou` (one sentence for the user: why this person is useful to read), `highlights` (the 2 to 4 skill cards that matter most for this person's role, from the card list), and `look` (picture settings).",
  "4. `stories`: 2 or 3 each. `title` short; `question` the interview question it answers; `cards` 1 to 3 card keys the story shows, the first being the main one; `text` a first-person answer in natural spoken English with short sentences and common words, 90 to 180 words: the situation, what I did (with \"I\"), the result with a believable number, and what I learned; `why` one sentence naming the exact moment that shows the main card.",
  "5. Across all the stories, cover the cards the user has not started yet (listed below) where they fit the role, plus the highlights.",
  "6. Use card keys exactly as in the card list. Plain text only: no markdown, no lists, no links.",
].join("\n");

function list(values) {
  return (Array.isArray(values) ? values : [])
    .map((v) => String(v ?? "").trim().slice(0, AVATAR_INPUT.item))
    .filter(Boolean)
    .slice(0, AVATAR_INPUT.listItems)
    .join(", ");
}

/**
 * @param {{
 *   profile:{titles?:string[], skills?:string[], seniorities?:string[], roleFamilies?:string[]}|null,
 *   prefs:{techStack?:string[], level?:string|null, roles?:string[], industries?:string[]}|null,
 *   goal:string|null,
 *   stories:Array<{title:string, tags:string[]}>,
 *   gaps:string[],
 * }} input
 * @returns {{system:string, messages:Array<{role:"user", content:string}>}}
 */
export function buildAvatarsPrompt({ profile, prefs, goal, stories, gaps }) {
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
  const titles = stories.slice(0, AVATAR_INPUT.stories).map((s) => `- ${s.title} [${s.tags.filter((t) => STORY_TAG_KEYS.includes(t)).join(", ")}]`);
  if (titles.length) items.push({ label: "user_story_titles", text: titles.join("\n") });
  const fence = fenceUntrusted(items);

  const cards = STORY_TAGS.map((t) => `- ${t.key}: ${t.label}`).join("\n");
  const ask = [
    `Card list (key: name):\n${cards}`,
    `Cards the user has not started yet: ${gaps.length ? gaps.join(", ") : "none"}`,
    goal ? "The user's career goal is in the career_goal block." : "The user gave no career goal: make one person a step ahead in the same track.",
    "About the user is in the data blocks.",
  ].join("\n\n");
  return { system: `${AVATAR_RULES}\n\n${fence.rule}`, messages: [{ role: "user", content: `${ask}\n\n${fence.data}` }] };
}

const look = object({
  skin: integer({ min: 1, max: 6 }),
  hair: oneOf(AVATAR_HAIR),
  hairColor: integer({ min: 1, max: 5 }),
  shirt: integer({ min: 1, max: 6 }),
  extra: oneOf(AVATAR_EXTRA),
});

const story = object({
  title: string({ max: AVATAR_CAPS.title }),
  question: string({ max: AVATAR_CAPS.question }),
  cards: array(oneOf(STORY_TAG_KEYS), { max: AVATAR_CAPS.cards }),
  text: string({ max: AVATAR_CAPS.text }),
  why: string({ max: AVATAR_CAPS.why }),
});

const avatar = object({
  name: string({ max: AVATAR_CAPS.name }),
  role: string({ max: AVATAR_CAPS.role }),
  level: string({ max: AVATAR_CAPS.level }),
  bio: string({ max: AVATAR_CAPS.bio }),
  goal: string({ max: AVATAR_CAPS.goal }),
  forYou: string({ max: AVATAR_CAPS.forYou }),
  highlights: array(oneOf(STORY_TAG_KEYS), { max: AVATAR_CAPS.highlights }),
  look,
  stories: array(story, { max: AVATAR_CAPS.stories }),
});

/**
 * Mock fixture: three people whose role is the user's first job title (or "Software Engineer"), whose stories
 * cover the first not-started cards, and the third of whom has the user's goal.
 * @param {string} all the flattened prompt
 */
function avatarsMockFrom(all) {
  const text = String(all);
  const block = (label) => (text.match(new RegExp(`<data_[0-9a-f]{16} label="${label}">\\n([\\s\\S]*?)\\n</data_[0-9a-f]{16}>`)) ?? [])[1] ?? "";
  const role = (block("about_user").match(/Job titles: ([^,\n]+)/) ?? [])[1]?.trim() || "Software Engineer";
  const goal = block("career_goal").trim();
  const gaps = ((text.match(/Cards the user has not started yet: (.+)/) ?? [])[1] ?? "").split(", ").filter((k) => STORY_TAG_KEYS.includes(k));
  const pool = gaps.length ? gaps : ["leadership", "conflict", "ownership"];
  const pick = (i) => pool[i % pool.length];
  const person = (i, name, extra) => ({
    name,
    role: i === 2 ? `Senior ${role}` : role,
    level: i === 2 ? "A step ahead" : "Same level as you",
    bio: `${name} builds backend services at a mid-size online store.`,
    goal: i === 2 && goal ? goal : "Grow into a tech lead role.",
    forYou: i === 2 ? "A step ahead on the path you want." : "Works like you, in a similar team.",
    highlights: [pick(i), pick(i + 1)],
    look: { skin: i + 1, hair: AVATAR_HAIR[i], hairColor: i + 1, shirt: i + 2, extra: AVATAR_EXTRA[i + 1] },
    stories: [0, 1].map((j) => ({
      title: `${name}'s ${pick(i + j)} story`,
      question: "Tell me about a time you made a hard call.",
      cards: [pick(i + j)],
      text: `Our checkout service slowed down every Friday. I looked at the logs and found one slow query. I proposed a fix, and the team agreed. Latency went down by 40%. I learned to measure first.${extra}`,
      why: "The moment they proposed the fix shows the main card.",
    })),
  });
  return { avatars: [person(0, "Maya R.", ""), person(1, "Tomás L.", ""), person(2, "Priya S.", "")] };
}

const base = defineSchema({
  name: "skill-avatars",
  version: 1,
  root: object({ avatars: array(avatar, { max: AVATAR_CAPS.avatars }) }),
  refine(value, errors) {
    value.avatars = value.avatars
      .map((a) => ({
        ...a,
        highlights: [...new Set(a.highlights)],
        stories: a.stories.map((s) => ({ ...s, text: s.text.trim(), cards: [...new Set(s.cards)] })).filter((s) => s.text && s.cards.length),
      }))
      .filter((a) => a.name.trim() && a.stories.length);
    if (!value.avatars.length) errors.push("$.avatars: at least one person with a story is needed");
  },
  mock: { avatars: [] },
});
/** `{avatars:[{name, role, level, bio, goal, forYou, highlights, look, stories:[{title, question, cards, text, why}]}]}` */
export const skillAvatarsSchema = Object.freeze({ ...base, mockFrom: avatarsMockFrom });
