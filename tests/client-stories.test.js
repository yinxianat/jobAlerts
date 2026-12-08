// Story Bank v1 client-side pieces (SB-3, SB-7): the catalog (every prompt's tag exists, at least
// one prompt per tag, ≥ 24 prompts), the shared validation helpers the editor uses, title
// derivation, excerpts, and the plain-text export formatter. Pure; no DB.
import { describe, expect, it } from "vitest";
import {
  QUESTION_KINDS, STORY_PROMPTS, STORY_PROMPT_KEYS, STORY_TAGS, STORY_TAG_BY_KEY, STORY_TAG_KEYS,
  isStoryPrompt, isStoryTag, randomPrompt, samplePrompts, storyTagLabel, tagsForKind,
} from "#lib/catalog/stories.js";
import { ENUMS } from "#lib/catalog/index.js";
import {
  STORY_LIMITS, UNTITLED, cleanText, currentMonth, deriveTitle, isValidMonth, storyExcerpt, validateStoryCreate, validateStoryPatch,
} from "#lib/stories/validate.js";
import { exportFilename, formatMonth, formatStoriesExport, formatStory } from "#lib/stories/export.js";

const BEHAVIORAL = ["going_beyond", "ownership", "leadership", "influence", "conflict", "disagree_commit", "failure_learning", "ambiguity", "prioritization", "deadline_pressure", "teamwork", "mentoring", "customer_focus", "initiative", "impact_metrics", "feedback"];
const TECHNICAL = ["technical_deep_dive", "system_design", "debugging", "performance", "scaling", "reliability", "migration", "security", "data_quality", "automation", "code_quality"];

describe("story catalog (SB-3)", () => {
  it("has exactly the brief's tags, each with a label and a hint", () => {
    expect(tagsForKind("BEHAVIORAL").map((t) => t.key)).toEqual(BEHAVIORAL);
    expect(tagsForKind("TECHNICAL").map((t) => t.key)).toEqual(TECHNICAL);
    expect(STORY_TAG_KEYS).toHaveLength(BEHAVIORAL.length + TECHNICAL.length);
    for (const t of STORY_TAGS) {
      expect(t.label.length).toBeGreaterThan(2);
      expect(t.hint.length).toBeGreaterThan(5);
    }
  });

  it("has at least 24 prompts with unique keys, each mapped to an existing tag and its kind", () => {
    expect(STORY_PROMPTS.length).toBeGreaterThanOrEqual(24);
    expect(new Set(STORY_PROMPT_KEYS).size).toBe(STORY_PROMPTS.length);
    for (const p of STORY_PROMPTS) {
      expect(STORY_TAG_BY_KEY[p.tag], p.key).toBeDefined();
      expect(p.kind).toBe(STORY_TAG_BY_KEY[p.tag].group);
      expect(p.text).toMatch(/^[A-Z].+[.?]$/);
    }
  });

  it("has at least one prompt per tag", () => {
    for (const key of STORY_TAG_KEYS) expect(STORY_PROMPTS.some((p) => p.tag === key), key).toBe(true);
  });

  it("includes the brief's example prompts", () => {
    const find = (text) => STORY_PROMPTS.find((p) => p.text === text);
    expect(find("Tell me about a time you went beyond what was needed.")?.tag).toBe("going_beyond");
    expect(find("Tell me about a disagreement with a teammate and how you resolved it.")?.tag).toBe("conflict");
    expect(find("Describe the hardest bug you've fixed.")).toMatchObject({ tag: "debugging", kind: "TECHNICAL" });
    expect(find("Tell me about a system you designed and a trade-off you made.")).toMatchObject({ tag: "system_design", kind: "TECHNICAL" });
  });

  it("question kinds mirror the Prisma enum", () => {
    expect([...QUESTION_KINDS]).toEqual([...ENUMS.QuestionKind]);
  });

  it("key checks and labels", () => {
    expect(isStoryTag("conflict")).toBe(true);
    expect(isStoryTag("toString")).toBe(false);
    expect(isStoryPrompt("hardest_bug")).toBe(true);
    expect(isStoryPrompt("__proto__")).toBe(false);
    expect(storyTagLabel("disagree_commit")).toBe("Disagree and commit");
    expect(storyTagLabel("gone")).toBe("gone");
  });

  it("randomPrompt never repeats the excluded prompt; samplePrompts gives distinct tags", () => {
    for (let i = 0; i < 50; i += 1) {
      const first = randomPrompt();
      expect(randomPrompt({ exclude: first.key }).key).not.toBe(first.key);
    }
    expect(randomPrompt({ random: () => 0.999999 })).toBe(STORY_PROMPTS.at(-1));
    const three = samplePrompts(3);
    expect(three).toHaveLength(3);
    expect(new Set(three.map((p) => p.tag)).size).toBe(3);
  });
});

describe("deriveTitle (quick capture)", () => {
  it.each([
    ["Stayed late to fix the outage. Then more.", "Stayed late to fix the outage"],
    ["  \n\n  First line wins\nsecond line", "First line wins"],
    ["Shipped it!", "Shipped it!"],
    ["Why did we lose the deal? Because…", "Why did we lose the deal?"],
    ["", UNTITLED],
    ["   \n  ", UNTITLED],
    ["...", UNTITLED],
  ])("%j → %j", (text, title) => {
    expect(deriveTitle(text)).toBe(title);
  });

  it("cuts long text at a word boundary with an ellipsis, under 62 characters", () => {
    const t = deriveTitle("When our biggest customer threatened to leave I flew out to meet them and rebuilt the import pipeline in a week");
    expect(t.endsWith("…")).toBe(true);
    expect(t.length).toBeLessThanOrEqual(61);
    expect(t).toBe("When our biggest customer threatened to leave I flew out to…");
  });

  it("cuts a single very long word too", () => {
    expect(deriveTitle("x".repeat(200))).toBe(`${"x".repeat(60)}…`);
  });
});

describe("text helpers", () => {
  it("cleanText strips control characters and normalises newlines, keeping tabs", () => {
    expect(cleanText("a\u0007b\r\nc\rd\te\u007f")).toBe("ab\nc\nd\te");
  });
  it("storyExcerpt collapses whitespace and caps at 160", () => {
    expect(storyExcerpt("a\n\n b")).toBe("a b");
    const e = storyExcerpt("w ".repeat(200));
    expect(e.length).toBeLessThanOrEqual(STORY_LIMITS.excerpt);
    expect(e.endsWith("…")).toBe(true);
  });
  it("months: format, range and not in the future", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    expect(currentMonth(now)).toBe("2026-12");
    expect(isValidMonth("2026-12", now)).toBe(true);
    expect(isValidMonth("2027-01", now)).toBe(false);
    expect(isValidMonth("1950-01", now)).toBe(true);
    expect(isValidMonth("1949-12", now)).toBe(false);
    expect(isValidMonth("2024-00", now)).toBe(false);
    expect(isValidMonth("2024-3", now)).toBe(false);
    expect(isValidMonth(202403, now)).toBe(false);
  });
});

describe("editor validation helpers (shared with the API)", () => {
  it("create: only the text is required", () => {
    expect(validateStoryCreate({ originalText: "Hello there" })).toEqual({
      ok: true,
      data: { originalText: "Hello there", title: "Hello there", tags: [], questionKinds: ["BEHAVIORAL"], promptKey: null, questionText: null },
    });
    expect(validateStoryCreate({ originalText: " " })).toMatchObject({ ok: false, field: "originalText" });
    expect(validateStoryCreate(null)).toMatchObject({ ok: false, field: "originalText" });
  });

  it("create: explicit kinds win over the prompt's", () => {
    const r = validateStoryCreate({ originalText: "x", promptKey: "hardest_bug", questionKinds: ["BEHAVIORAL", "TECHNICAL"], tags: ["debugging", "ownership"] });
    expect(r.data).toMatchObject({ tags: ["debugging", "ownership"], questionKinds: ["BEHAVIORAL", "TECHNICAL"] });
  });

  it("patch: only sent keys change; kinds are ordered and deduplicated; tags deduplicated", () => {
    const r = validateStoryPatch({ questionKinds: ["TECHNICAL", "BEHAVIORAL", "TECHNICAL"], tags: ["conflict", "conflict"] });
    expect(r).toEqual({ ok: true, changes: { questionKinds: ["BEHAVIORAL", "TECHNICAL"], tags: ["conflict"] } });
  });

  it("patch: empty strings clear optional fields; an empty title means derive", () => {
    const r = validateStoryPatch({ title: "", impact: "", workplace: "  ", happenedOn: "" });
    expect(r.changes).toEqual({ title: null, impact: null, workplace: null, happenedOn: null });
  });

  it("patch: messages name the fix", () => {
    expect(validateStoryPatch({ situation: "s".repeat(3001) }).message).toBe("Keep situation under 3,000 characters.");
    expect(validateStoryPatch({ originalText: "x".repeat(8001) }).message).toBe("Keep your story under 8,000 characters.");
    expect(validateStoryPatch({ happenedOn: "2999-01" }).message).toMatch(/isn't in the future/);
    expect(validateStoryPatch({ tags: Array(11).fill(0).map((_, i) => STORY_TAG_KEYS[i]) }).message).toBe("Choose up to 10 tags.");
    expect(validateStoryPatch({ skills: ["a".repeat(41)] }).message).toBe("Keep each skill under 40 characters.");
    expect(validateStoryPatch({ questionKinds: [] }).message).toMatch(/at least one/);
  });

  it("patch: the month check uses the given clock", () => {
    expect(validateStoryPatch({ happenedOn: "2027-01" }, { now: new Date("2027-01-02T00:00:00Z") }).ok).toBe(true);
  });
});

describe("export formatter", () => {
  const story = {
    title: "Fixed checkout", originalText: "Line 1\nLine 2", situation: "Broken", task: null, action: "I fixed it", result: "Works", impact: null,
    happenedOn: "2025-02", workplace: "Acme", roleAtTime: null, tags: ["debugging", "ownership"], questionKinds: ["BEHAVIORAL", "TECHNICAL"],
    skills: [], status: "DRAFT", pinned: false,
  };
  it("formats a month and the filename", () => {
    expect(formatMonth("2025-02")).toBe("February 2025");
    expect(formatMonth("bad")).toBe("");
    expect(exportFilename("2026-12-08")).toBe("careerplans-stories-2026-12-08.txt");
    expect(exportFilename("../../etc")).toBe("careerplans-stories-export.txt");
  });
  it("lays out one story, skipping empty fields", () => {
    const t = formatStory(story, 3);
    expect(t).toContain("3. Fixed checkout\n");
    expect(t).toContain("Status: Draft");
    expect(t).toContain("When: February 2025");
    expect(t).toContain("Where: Acme\n");
    expect(t).toContain("Question kinds: Behavioral, Technical");
    expect(t).toContain("Tags: Debugging, Ownership");
    expect(t).not.toContain("Skills:");
    expect(t).not.toContain("Task");
    expect(t).not.toContain("Impact");
    expect(t).toContain("Your story (your own words)\nLine 1\nLine 2\n");
  });
  it("the file has a header and ends with one newline", () => {
    const t = formatStoriesExport([story], { exportedOn: "2026-12-08" });
    expect(t.startsWith("CareerPlans: your work stories\nExported December 8, 2026 · 1 story\n")).toBe(true);
    expect(t.endsWith("Works\n")).toBe(true);
  });
});

describe("editor form helpers", async () => {
  const { isDirty, toForm, toPatch, validateForm, yearOptions, formMonth } = await import("#lib/stories/form.js");
  const story = {
    id: "s1", title: "T", originalText: "Words", situation: null, task: "Do it", action: null, result: null, impact: null,
    happenedOn: "2024-03", workplace: "Acme", roleAtTime: null, tags: ["conflict"], questionKinds: ["BEHAVIORAL"], skills: ["Go"], status: "READY", pinned: true,
  };

  it("round-trips a story through the form", () => {
    const f = toForm(story);
    expect(f).toMatchObject({ title: "T", situation: "", task: "Do it", happenedYear: "2024", happenedMonth: "03", ready: true, roleAtTime: "" });
    expect(toPatch(f)).toMatchObject({ title: "T", situation: "", happenedOn: "2024-03", status: "READY", tags: ["conflict"], skills: ["Go"] });
    expect(toPatch(f).pinned).toBeUndefined(); // pin is a list action, never overwritten by the editor
  });

  it("dirty only when something meaningful changed", () => {
    const saved = toForm(story);
    expect(isDirty(saved, saved)).toBe(false);
    expect(isDirty({ ...saved, title: "T  " }, saved)).toBe(false);
    expect(isDirty({ ...saved, title: "New" }, saved)).toBe(true);
    expect(isDirty({ ...saved, tags: [] }, saved)).toBe(true);
    expect(isDirty({ ...saved, ready: false }, saved)).toBe(true);
    expect(isDirty(null, saved)).toBe(false);
  });

  it("validates every field and requires both month parts", () => {
    const now = new Date("2026-12-08T00:00:00Z");
    expect(validateForm(toForm(story), { now })).toEqual({});
    const bad = { ...toForm(story), originalText: " ", impact: "i".repeat(301), happenedYear: "2024", happenedMonth: "" };
    expect(Object.keys(validateForm(bad, { now })).sort()).toEqual(["happenedOn", "impact", "originalText"]);
    expect(validateForm({ ...toForm(story), happenedYear: "2026", happenedMonth: "12" }, { now })).toEqual({});
    expect(validateForm({ ...toForm(story), happenedYear: "2027", happenedMonth: "01" }, { now }).happenedOn).toMatch(/future/);
    expect(formMonth({ happenedYear: "", happenedMonth: "" })).toBeNull();
  });

  it("year options run from this year back to 1950", () => {
    const y = yearOptions(new Date("2026-06-01T00:00:00Z"));
    expect(y[0]).toBe("2026");
    expect(y.at(-1)).toBe("1950");
  });
});
