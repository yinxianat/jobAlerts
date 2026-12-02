import { describe, expect, it } from "vitest";
import { scorePosting } from "#lib/matching/rules.js";
import { validateProfile, profileHash, emptyProfile } from "#lib/matching/profile.js";
import { deriveRoleFamily, ROLE_FAMILY_KEYS } from "#lib/catalog/role-families.js";
import { deriveSeniority } from "#lib/catalog/seniority.js";
import { skillPattern } from "#lib/catalog/skills.js";

const profile = {
  titles: ["Senior Software Engineer"],
  roleFamilies: [],
  skills: ["Java", "Kafka", "AWS", "postgres"],
  seniorities: ["SENIOR"],
  locations: [{ city: "Sacramento", state: "CA" }],
  remoteOk: true,
  onsiteOk: true,
  salaryMin: null,
  excludeKeywords: ["clearance"],
};
const post = (o = {}) => ({ title: "Senior Software Engineer", descriptionText: "Java, Kafka and PostgreSQL on AWS.", locationText: "Sacramento, CA", workplace: "HYBRID", seniority: "SENIOR", ...o });

describe("catalogs", () => {
  it("role families: specific before generic", () => {
    expect(deriveRoleFamily("Engineering Manager, Payments")).toBe("engineering_management");
    expect(deriveRoleFamily("Senior Frontend Engineer")).toBe("frontend");
    expect(deriveRoleFamily("Staff Software Engineer")).toBe("software_engineering");
    expect(deriveRoleFamily("Data Analyst II")).toBe("data_analytics");
    expect(deriveRoleFamily("Machine Learning Engineer")).toBe("ml_ai_engineering");
    expect(deriveRoleFamily("Site Reliability Engineer")).toBe("devops_sre_platform");
    expect(deriveRoleFamily("Product Manager")).toBe("product_management");
    expect(deriveRoleFamily("Accountant")).toBe("other");
    expect(ROLE_FAMILY_KEYS).toHaveLength(16);
  });
  it("seniority from title", () => {
    expect(deriveSeniority("Senior Software Engineer")).toBe("SENIOR");
    expect(deriveSeniority("Sr. Data Engineer")).toBe("SENIOR");
    expect(deriveSeniority("Staff Engineer")).toBe("STAFF");
    expect(deriveSeniority("Principal Architect")).toBe("PRINCIPAL");
    expect(deriveSeniority("Engineering Manager")).toBe("MANAGER");
    expect(deriveSeniority("Product Manager")).toBe("UNKNOWN");
    expect(deriveSeniority("Director of Engineering")).toBe("DIRECTOR");
    expect(deriveSeniority("Software Engineer I")).toBe("ENTRY");
    expect(deriveSeniority("Software Engineer II")).toBe("MID");
    expect(deriveSeniority("Software Engineering Intern")).toBe("INTERN");
    expect(deriveSeniority("Software Engineer")).toBe("UNKNOWN");
  });
  it("skills: word boundaries and synonyms", () => {
    expect(skillPattern("postgres").test("We use PostgreSQL")).toBe(true);
    expect(skillPattern("Java").test("JavaScript only")).toBe(false);
    expect(skillPattern("Go").test("We write Golang")).toBe(true);
    expect(skillPattern("Go").test("Good")).toBe(false);
    expect(skillPattern("C++").test("C++ and Rust")).toBe(true);
    expect(skillPattern("C").test("C++ and Rust")).toBe(false);
    expect(skillPattern("Node.js").test("node services")).toBe(true);
  });
});

describe("scorePosting (plan §11.3)", () => {
  it("exact title + all skills + seniority + location = 100", () => {
    const s = scorePosting(post(), profile);
    expect(s).toMatchObject({ score: 100, hidden: false });
    expect(s.reasons.map((r) => r.kind)).toEqual(["title", "skill", "seniority", "location"]);
    expect(s.reasons[0].text).toBe("Title matches Senior Software Engineer");
    expect(s.reasons[1].text).toBe("Skills: Java, Kafka, AWS, postgres");
  });
  it("title tiers: exact 45, same family 30, adjacent 15, else 0", () => {
    const base = { ...profile, skills: [], seniorities: [], locations: [] };
    expect(scorePosting(post({ title: "Software Engineer, Payments", seniority: "UNKNOWN", workplace: "REMOTE" }), base).score).toBe(45 + 8 + 15);
    expect(scorePosting(post({ title: "Software Developer", seniority: "UNKNOWN", workplace: "REMOTE" }), base).score).toBe(30 + 8 + 15);
    expect(scorePosting(post({ title: "Backend Engineer", seniority: "UNKNOWN", workplace: "REMOTE" }), base).score).toBe(15 + 8 + 15);
    expect(scorePosting(post({ title: "Accountant", seniority: "UNKNOWN", workplace: "REMOTE" }), base).score).toBe(0 + 8 + 15);
  });
  it("seniority: equal 15, adjacent 8, unknown 8, far 0", () => {
    const p = { ...profile, skills: [], locations: [] };
    const w = { workplace: "REMOTE" };
    expect(scorePosting(post({ ...w, seniority: "SENIOR" }), p).score).toBe(45 + 15 + 15);
    expect(scorePosting(post({ ...w, seniority: "STAFF" }), p).score).toBe(45 + 8 + 15);
    expect(scorePosting(post({ ...w, seniority: "UNKNOWN" }), p).score).toBe(45 + 8 + 15);
    expect(scorePosting(post({ ...w, seniority: "INTERN" }), p).score).toBe(45 + 0 + 15);
  });
  it("hard filter: exclude keyword in the title", () => {
    expect(scorePosting(post({ title: "Senior Software Engineer (Clearance required)" }), profile)).toMatchObject({ hidden: true, hiddenReason: expect.stringContaining("clearance") });
  });
  it("hard filter: outside every location and not remote-compatible", () => {
    expect(scorePosting(post({ locationText: "Barcelona, Spain", workplace: "ONSITE" }), profile)).toMatchObject({ hidden: true });
    expect(scorePosting(post({ locationText: "Austin, TX", workplace: "HYBRID" }), profile)).toMatchObject({ hidden: true });
    expect(scorePosting(post({ locationText: "Remote - US", workplace: "REMOTE" }), profile)).toMatchObject({ hidden: false });
    expect(scorePosting(post({ locationText: "Remote (US)", workplace: "UNKNOWN" }), profile)).toMatchObject({ hidden: false });
    expect(scorePosting(post({ locationText: "Los Angeles, California", workplace: "ONSITE" }), { ...profile, locations: [{ state: "CA" }] })).toMatchObject({ hidden: false });
  });
  it("hard filter: on-site role when the profile is remote only", () => {
    expect(scorePosting(post({ workplace: "ONSITE" }), { ...profile, onsiteOk: false })).toMatchObject({ hidden: true });
  });
  it("salary: hidden only when a published top is below the floor; no salary never hides", () => {
    const p = { ...profile, salaryMin: 150000 };
    expect(scorePosting(post({ salaryMin: 90000, salaryMax: 120000, salaryPeriod: "YEAR" }), p).hidden).toBe(true);
    expect(scorePosting(post({ salaryMin: 140000, salaryMax: 190000, salaryPeriod: "YEAR" }), p).hidden).toBe(false);
    expect(scorePosting(post({}), p).hidden).toBe(false);
    expect(scorePosting(post({ salaryMin: 60, salaryMax: 70, salaryPeriod: "HOUR" }), p).hidden).toBe(true);
    expect(scorePosting(post({ salaryMin: 80, salaryMax: 95, salaryPeriod: "per-hour" }), p).hidden).toBe(false);
  });
  it("a low score is hidden (kept for Show all)", () => {
    const s = scorePosting(post({ title: "Accountant", workplace: "ONSITE", seniority: "INTERN", descriptionText: "" }), profile);
    expect(s).toMatchObject({ hidden: true, hiddenReason: "Low match" });
    expect(s.score).toBeLessThan(40);
  });
});

describe("validateProfile", () => {
  it("accepts a full profile and derives role families from titles", () => {
    const r = validateProfile({ titles: ["Senior Software Engineer", "senior software engineer"], skills: ["Java"], seniorities: ["SENIOR"], locations: [{ city: "Sacramento", state: "California" }], salaryMin: 150000 });
    expect(r.ok).toBe(true);
    expect(r.profile.titles).toEqual(["Senior Software Engineer"]);
    expect(r.profile.roleFamilies).toEqual(["software_engineering"]);
    expect(r.profile.locations).toEqual([{ city: "Sacramento", state: "CA", radiusMiles: null }]);
  });
  it.each([
    [{ titles: "x" }, "titles"],
    [{ titles: Array(11).fill("a") }, "titles"],
    [{ titles: ["a".repeat(81)] }, "titles"],
    [{ skills: [42] }, "skills"],
    [{ roleFamilies: ["astronaut"] }, "roleFamilies"],
    [{ seniorities: ["GOD"] }, "seniorities"],
    [{ locations: [{ city: "Paris", state: "Île-de-France" }] }, "locations"],
    [{ locations: [{}] }, "locations"],
    [{ remoteOk: "yes" }, "remoteOk"],
    [{ remoteOk: false, onsiteOk: false }, "remoteOk"],
    [{ salaryMin: -1 }, "salaryMin"],
    [{ salaryMin: 1.5 }, "salaryMin"],
    [{ titles: ["a\u0000b"] }, "titles"],
  ])("rejects %j on field %s", (body, field) => {
    expect(validateProfile(body)).toMatchObject({ ok: false, field });
  });
  it("profileHash ignores order and case of lists", () => {
    const a = { ...emptyProfile(), titles: ["A", "b"], skills: ["X"] };
    const b = { ...emptyProfile(), titles: ["B", "a"], skills: ["x"] };
    expect(profileHash(a)).toBe(profileHash(b));
    expect(profileHash(a)).not.toBe(profileHash({ ...a, remoteOk: false }));
  });
});

describe("R2-16 remote reason text (QA-8)", async () => {
  const { scorePosting } = await import("#lib/matching/rules.js");
  it("says 'Remote (US)', never 'Remote (Remote (US))'", () => {
    const r = scorePosting({ title: "Software Engineer", locationText: "Remote (US)", workplace: "REMOTE" }, { titles: ["Software Engineer"], remoteOk: true });
    const texts = r.reasons.map((x) => x.text ?? x);
    expect(texts.join("|")).toContain("Remote (US)");
    expect(texts.join("|")).not.toContain("Remote (Remote");
  });
});
