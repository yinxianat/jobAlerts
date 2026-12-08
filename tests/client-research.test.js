// Phase 2 frontend helpers (UX §9.2/§9.3, Brief P2-5, V1-19, V1-26, V1-27, R10) and the
// nonce CSP (SEC-P2-15). Pure: no DB, no React.
import { describe, expect, it } from "vitest";
import {
  aiJudgmentView, candidateView, factRows, factsChanges, pageView, proposalLines, proposalSentence, provenanceKind,
  RELINK_CODE_STATUS, RELINK_STATUSES, relinkOffered, researchStageLine, RESEARCH_EXPECTED_TEXT, RESEARCH_SLOW_MS,
  selectedProbeIds, unverifiedCopy, verifiedLink, companyIdFrom,
} from "../src/lib/client/research.js";
import { describeError, hasCopy } from "../src/lib/client/errors.js";
import { SOURCE_ERRORS } from "../src/lib/sources/errors.js";
import { RELINK_STATUSES as SERVER_RELINK } from "../src/lib/companies/research/relink.js";
import { buildCsp, makeNonce, config } from "../src/proxy.js";

describe("research rendering contract (V1-27)", () => {
  it("provenance comes only from the server enum", () => {
    expect(provenanceKind("MEASURED")).toBe("measured");
    expect(provenanceKind("CITED")).toBe("cited");
    expect(provenanceKind("AI_JUDGMENT")).toBe("ai_judgment");
    expect(provenanceKind(null)).toBeNull();
    expect(provenanceKind("Measured")).toBeNull();
  });

  it("links only from http(s) URL fields, with the host as text", () => {
    expect(verifiedLink("https://www.acme.com/careers")).toEqual({ href: "https://www.acme.com/careers", host: "acme.com" });
    expect(verifiedLink("https://x.test/a", "x.test")).toEqual({ href: "https://x.test/a", host: "x.test" });
    expect(verifiedLink("javascript:alert(1)")).toBeNull();
    expect(verifiedLink("data:text/html,hi")).toBeNull();
    expect(verifiedLink(null, "acme.com")).toBeNull();
  });

  it("research copy and timing (V1-26)", () => {
    expect(RESEARCH_EXPECTED_TEXT).toBe("usually under a minute");
    expect(RESEARCH_SLOW_MS).toBe(90_000);
    expect(researchStageLine({ stage: "probe" })).toBe("Step 3 of 4: checking hiring pages");
    expect(researchStageLine({ stage: "nope" })).toBe("");
    expect(researchStageLine(null)).toBe("");
  });
});

describe("search candidates (F1)", () => {
  const raw = {
    key: "c0", name: "MockAcme", whyThisOne: "Matches \"Austin\"\n<b>bold</b>", provenance: "AI_JUDGMENT",
    website: "https://mock-careers.test/", hqCity: "Austin", hqState: "TX", sectorGuess: "PRIVATE", agency: null,
    existingCompanyId: null, watching: false,
    hiringPages: [
      { url: "https://boards.greenhouse.io/mockacme", host: "boards.greenhouse.io", platform: "GREENHOUSE", jobCount: 1, sampleTitles: ["A", "B", "C", "D"], verified: true, provenance: "MEASURED", probeWorkItemId: "p1", reason: null, nameMismatch: null },
      { url: null, host: "jobs.example", platform: null, jobCount: null, sampleTitles: [], verified: false, provenance: null, probeWorkItemId: "leak", reason: "not_in_sources", nameMismatch: "Other Co" },
      { url: "https://x.test/j", host: "x.test", platform: "LEVER", jobCount: 3, sampleTitles: [], verified: true, provenance: "MEASURED", probeWorkItemId: "p2", reason: null, nameMismatch: null },
    ],
  };

  it("only verified pages are selectable; unverified pages never carry a probe id", () => {
    const c = candidateView(raw);
    expect(c.selectable.map((p) => p.probeWorkItemId)).toEqual(["p1", "p2"]);
    const grey = c.pages[1];
    expect(grey.verified).toBe(false);
    expect(grey.probeWorkItemId).toBeNull();
    expect(grey.link).toBeNull();
    expect(grey.host).toBe("jobs.example");
    expect(grey.unverifiedText).toBe("Couldn't verify a hiring page. Paste one if you know it.");
    expect(grey.nameMismatch).toBe("Other Co");
    expect(c.pages[0].sampleTitles).toEqual(["A", "B", "C"]);
    expect(c.pages[0].countText).toBe("1 open role");
    expect(c.place).toBe("Austin, TX");
    expect(c.sector).toBe("Private");
    // model text is passed through as text (React escapes it), never parsed
    expect(c.whyThisOne).toContain("<b>bold</b>");
  });

  it("Add posts 1..5 selected ids in card order", () => {
    const c = candidateView(raw);
    expect(selectedProbeIds(c, new Set(["p2", "p1", "leak"]))).toEqual(["p1", "p2"]);
    expect(selectedProbeIds(c, [])).toEqual([]);
    const many = candidateView({ ...raw, hiringPages: Array.from({ length: 7 }, (_, i) => ({ verified: true, probeWorkItemId: `q${i}` })) });
    expect(selectedProbeIds(many, many.selectable.map((p) => p.probeWorkItemId))).toHaveLength(5);
  });

  it("watching and existing companies", () => {
    const c = candidateView({ ...raw, watching: true, existingCompanyId: "co1" });
    expect(c.watching).toBe(true);
    expect(c.existingCompanyId).toBe("co1");
  });

  it("greyed copy per reason (search and relink)", () => {
    expect(unverifiedCopy({ reason: "probe_quota" })).toBe("You've checked a lot of pages this hour. Try again later.");
    expect(unverifiedCopy({ reason: "probe_timeout" })).toBe("This page took too long to check.");
    expect(unverifiedCopy({ reason: "probe_failed", probeMessage: "Link broken." })).toBe("Couldn't verify a hiring page. Paste one if you know it. Link broken.");
    expect(unverifiedCopy({ whyNot: "same_page", reason: "AI text" })).toBe("That's the same page that stopped working.");
    expect(unverifiedCopy({ whyNot: "other_company" })).toBe("That page belongs to another company in CareerPlans.");
  });

  it("relink candidates keep the AI reason as text; search reasons are codes, not text", () => {
    expect(pageView({ verified: true, probeWorkItemId: "p", reason: "Linked from the about page", whyNot: null }).reason).toBe("Linked from the about page");
    expect(pageView({ verified: false, reason: "not_in_sources" }).reason).toBeNull();
  });
});

describe("facts (F2)", () => {
  const rows = [
    { field: "website", value: "https://acme.com/", provenance: "CITED", quote: null, sourceUrl: "https://acme.com/about", sourceHost: "acme.com" },
    { field: "pension", value: "DEFINED_BENEFIT", provenance: "CITED", quote: "Employees join CalPERS", sourceUrl: "https://www.calpers.ca.gov/x", sourceHost: "www.calpers.ca.gov" },
    { field: "sector", value: "GOVERNMENT_FEDERAL", provenance: "MEASURED", quote: null, sourceUrl: null, sourceHost: null },
    { field: "hqState", value: "TX", provenance: "CITED", quote: "Austin, TX", sourceUrl: "javascript:x", sourceHost: "evil" },
  ];

  it("rows: stable order, labels, chips, quotes, only safe source links", () => {
    const v = factRows(rows);
    expect(v.map((r) => r.field)).toEqual(["sector", "pension", "hqState", "website"]);
    expect(v[0]).toMatchObject({ label: "Sector", value: "Government (federal)", provenance: "measured", source: null });
    expect(v[1]).toMatchObject({ value: "Defined-benefit pension", provenance: "cited", quote: "Employees join CalPERS", source: { href: "https://www.calpers.ca.gov/x", host: "calpers.ca.gov" } });
    expect(v[2].value).toBe("Texas (TX)");
    expect(v[2].source).toBeNull();
    expect(v[3].websiteLink).toEqual({ href: "https://acme.com/", host: "acme.com" });
  });

  it("What changed lists only differing values", () => {
    const before = [{ field: "sector", value: "UNKNOWN" }, { field: "pension", value: "DEFINED_BENEFIT" }];
    const ch = factsChanges(before, rows);
    expect(ch.map((c) => c.field)).toEqual(["sector", "hqState", "website"]);
    expect(ch[0]).toMatchObject({ from: "Unknown", to: "Government (federal)" });
    expect(factsChanges(rows, rows)).toEqual([]);
  });

  it("pending-admin proposal copy (UX §9.3)", () => {
    const p = { fields: [{ field: "pension", from: "DEFINED_BENEFIT", to: "HYBRID", provenance: "CITED", quote: "q", sourceUrl: "https://a.gov/x", sourceHost: "a.gov" }] };
    expect(proposalSentence(p)).toBe("A new value was found for Pension. An administrator will review it.");
    expect(proposalLines(p)[0]).toMatchObject({ label: "Pension", from: "Defined-benefit pension", to: "Hybrid pension", provenance: "cited" });
    expect(proposalSentence({ fields: [{ field: "sector" }, { field: "pension" }, { field: "hqCity" }] })).toBe("A new value was found for Sector, Pension and HQ city. An administrator will review it.");
    expect(proposalSentence(null)).toBe("");
  });
});

describe("Find fresh link (V1-19)", () => {
  it("offered only on the four statuses, matching the server", () => {
    expect([...RELINK_STATUSES]).toEqual([...SERVER_RELINK]);
    for (const s of ["BROKEN", "OUTDATED", "PLATFORM_CHANGED", "NEEDS_BROWSER"]) expect(relinkOffered({ status: s })).toBe(true);
    for (const s of ["OK", "PENDING", "BLOCKED", "NEEDS_ATTENTION", "INACTIVE"]) expect(relinkOffered({ status: s })).toBe(false);
  });

  it("flag codes map to the status the source catalogue sets", () => {
    for (const [code, status] of Object.entries(RELINK_CODE_STATUS)) expect(SOURCE_ERRORS[code].status).toBe(status);
    expect(relinkOffered({ code: "not_found" })).toBe(true);
    expect(relinkOffered({ code: "timeout" })).toBe(false);
    expect(relinkOffered({ code: "blocked" })).toBe(false);
  });
});

describe("AI judgment on matches (R10)", () => {
  it("only when method is AI", () => {
    expect(aiJudgmentView({ method: "RULES", aiReasons: { reasons: ["x"] } })).toBeNull();
    expect(aiJudgmentView({ method: "AI", aiReasons: null })).toEqual({ reasons: [], dealbreakers: [] });
  });

  it("reasons always; dealbreakers only when hidden", () => {
    const ai = { reasons: ["Uses Kafka", "", "Remote OK", "4th"], dealbreakers: [{ reason: "Requires clearance", quote: "TS/SCI" }], hide: false };
    expect(aiJudgmentView({ method: "AI", aiReasons: ai, hidden: false })).toEqual({ reasons: ["Uses Kafka", "Remote OK", "4th"], dealbreakers: [] });
    expect(aiJudgmentView({ method: "AI", aiReasons: ai, hidden: true }).dealbreakers).toEqual(["Requires clearance"]);
    expect(aiJudgmentView({ method: "AI", aiReasons: { ...ai, hide: true } }).dealbreakers).toEqual(["Requires clearance"]);
  });
});

describe("research error copy", () => {
  const codes = ["research_unavailable", "facts_recheck_too_soon", "relink_not_offered", "research_incomplete", "research_found_nothing", "check_in_progress", "ai_busy", "ai_refused", "invalid_output", "ai_unavailable", "work_timeout", "generic_page_limit", "source_belongs_to_other_company", "probe_invalid", "probe_not_ready", "probe_failed", "watch_limit", "source_limit", "too_many_active_work"];
  it.each(codes)("%s has copy and an action in every research context", (code) => {
    expect(hasCopy(code)).toBe(true);
    for (const ctx of ["search", "relink", "facts", "add_company", "work"]) {
      const v = describeError({ code, status: 400 }, ctx);
      expect(v.message.length).toBeGreaterThan(0);
    }
  });

  it("context-specific copy", () => {
    expect(describeError({ code: "check_in_progress" }, "facts").message).toBe("Facts research for this company is already running. Check back in a minute.");
    expect(describeError({ code: "facts_recheck_too_soon" }, "facts").message).toBe("These facts were checked in the last 24 hours. Try again tomorrow.");
    expect(describeError({ code: "rate_limited", retryAfter: 120 }, "search").message).toContain("{countdown}");
    expect(describeError({ code: "relink_not_offered" }, "relink").message).toBe("Find fresh link is only offered when a page is broken or outdated.");
  });
});

describe("nonce CSP (V1-27, SEC-P2-15)", () => {
  it("scripts need the nonce: no 'unsafe-inline' for scripts, strict-dynamic, no eval outside dev", () => {
    const csp = buildCsp("abc123");
    const script = csp.split("; ").find((d) => d.startsWith("script-src"));
    expect(script).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(script).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(buildCsp("n", { dev: true })).toMatch(/script-src [^;]*'unsafe-eval'/);
  });

  it("styles have no nonce (so 'unsafe-inline' stays effective); no remote images; frames and objects off", () => {
    const csp = buildCsp("n");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  it("a fresh, unguessable nonce per call", () => {
    const a = makeNonce();
    const b = makeNonce();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, "base64")).toHaveLength(16);
  });

  it("the proxy skips API routes and static files, and runs on pages", () => {
    const re = new RegExp(`^${config.matcher[0].source}$`);
    for (const p of ["/today", "/companies/new", "/", "/admin"]) expect(re.test(p)).toBe(true);
    for (const p of ["/api/today", "/_next/static/chunks/a.js", "/favicon.ico"]) expect(re.test(p)).toBe(false);
  });
});

describe("admin facts lookup", () => {
  it("takes a company link or id", () => {
    expect(companyIdFrom("https://app.test/companies/cmabc123?tab=openings")).toBe("cmabc123");
    expect(companyIdFrom("cmabc123")).toBe("cmabc123");
    expect(companyIdFrom("not an id!")).toBeNull();
  });
});
