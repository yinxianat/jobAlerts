// Phase 2 wave 2 (Backend-Research): the pure verifier, deterministic signals and the fact-change plan.
// Every V1-13 mock case drives one verify branch, using the fixture's own tool blocks through
// Platform's classifyToolResults (the same `sources` runResearch returns). No DB, no network, no AI.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { classifyToolResults } from "#lib/ai/client.js";
import {
  PROVENANCE, bindEvidence, bindRelinkCandidates, bindSearchCandidate, capText, checkPensionEvidence, indexSources, isAuthoritativeHost,
  isGovernmentHost, nameOverlap, normalizeText, storableSources, verifyFacts, wordCount,
} from "#lib/companies/research/verify.js";
import { companyDomainFor, pageLinks, sameHiringPage, verifyDomain } from "#lib/companies/research/domain.js";
import { einsFromSources, federalSignal, governmentDomainSignal, normalizeEin, propublicaSignal, validateAgencyCode } from "#lib/companies/research/signals.js";
import { findSystem, isRetirementSystemHost, systemsNamedIn } from "#lib/companies/research/retirement-systems.js";
import { planFactChanges } from "#lib/companies/research/facts.js";

const DIR = path.join(process.cwd(), "tests/fixtures/ai/research");
function load(word) {
  const f = JSON.parse(readFileSync(path.join(DIR, `${word}.json`), "utf8"));
  const turns = Array.isArray(f.gatherBlocks[0]) ? f.gatherBlocks : [f.gatherBlocks];
  const { sources } = classifyToolResults(turns.flat());
  return { sources, facts: f.extractJson["company.facts"].facts, search: f.extractJson["company.search"].candidates, relink: f.extractJson["source.relink"].candidates };
}
const facts = (word, ctx) => {
  const c = load(word);
  return verifyFacts(c.facts, c.sources, ctx);
};
const reasonFor = (r, field) => r.rejected.find((x) => x.field === field)?.reason;
const MOCK_DOMAIN = "mock-careers.test";

describe("every mock case reaches its verify branch (V1-13)", () => {
  it("covers all 24 fixtures in this file", () => {
    const words = readdirSync(DIR).map((f) => f.replace(/\.json$/, "")).sort();
    const src = readFileSync(new URL(import.meta.url), "utf8");
    for (const w of words) expect(src.includes(`"${w}"`), w).toBe(true);
    expect(words.length).toBe(24);
  });

  it('"MockAcme": all verified; sector needs the verified domain (authority), hq fields don\'t', () => {
    const withDomain = facts("MockAcme", { verifiedDomain: MOCK_DOMAIN });
    expect(withDomain.verified.map((v) => [v.field, v.value, v.provenance])).toEqual([["sector", "PRIVATE", "CITED"], ["hqCity", "Austin", "CITED"], ["hqState", "TX", "CITED"]]);
    expect(withDomain.verified[0].sourceUrl).toBe("https://mock-careers.test/acme/about");
    const noDomain = facts("MockAcme");
    expect(noDomain.verified.map((v) => v.field)).toEqual(["hqCity", "hqState"]);
    expect(noDomain.lowConfidence).toMatchObject([{ field: "sector", provenance: "AI_JUDGMENT", reason: "not_authoritative" }]);
    const c = load("MockAcme");
    const bound = bindSearchCandidate(c.search[0], indexSources(c.sources));
    expect(bound.pages).toEqual([{ canonical: "https://boards.greenhouse.io/mockacme", url: "https://boards.greenhouse.io/mockacme", host: "boards.greenhouse.io", origin: "sources" }]);
    expect(bound.sourceUrls).toEqual(["https://mock-careers.test/acme/about"]);
  });

  it('"MockHallucinate": invented sourceUrl and hiring page are dropped', () => {
    expect(reasonFor(facts("MockHallucinate"), "pension")).toBe("not_in_sources");
    const c = load("MockHallucinate");
    const bound = bindSearchCandidate(c.search[0], indexSources(c.sources));
    expect(bound.pages[0]).toMatchObject({ origin: null, url: null });
    expect(bound.sourceUrls).toEqual([]);
    expect(bindRelinkCandidates(c.relink, indexSources(c.sources))[0]).toMatchObject({ origin: null, url: null });
  });

  it('"MockMisquote": a quote not in the cited document is rejected; a real quote passes', () => {
    const r = facts("MockMisquote");
    expect(reasonFor(r, "pension")).toBe("not_in_document");
    expect(r.verified.map((v) => [v.field, v.value])).toEqual([["hqCity", "Denver"]]);
  });

  it('"MockRetirement": a 401(k) is never a pension', () => {
    expect(reasonFor(facts("MockRetirement", { verifiedDomain: MOCK_DOMAIN }), "pension")).toBe("only_401k");
  });

  it('"MockCalpers": DB pension via CalPERS on an authoritative .ca.gov host', () => {
    const r = facts("MockCalpers");
    expect(r.verified.map((v) => [v.field, v.value])).toEqual([["pension", "DEFINED_BENEFIT"], ["retirementSystem", "CalPERS"], ["sector", "GOVERNMENT_STATE_LOCAL"]]);
    expect(r.verified[0]).toMatchObject({ sourceHost: "www.calpers.ca.gov", authoritative: true, provenance: "CITED" });
  });

  it('"MockNoprobe": the hiring page is in sources (the probe decides, see research-db)', () => {
    const c = load("MockNoprobe");
    expect(bindSearchCandidate(c.search[0], indexSources(c.sources)).pages[0]).toMatchObject({ origin: "sources", url: "https://boards.greenhouse.io/mocknoprobe" });
  });

  it('"MockFetcherror": a URL whose fetch failed is search-only and supports nothing', () => {
    expect(reasonFor(facts("MockFetcherror", { verifiedDomain: MOCK_DOMAIN }), "sector")).toBe("not_fetched");
  });

  it('"MockSearcherror": an error object yields no sources and no claims', () => {
    const c = load("MockSearcherror");
    expect(c.sources).toEqual([]);
    expect(facts("MockSearcherror").verified).toEqual([]);
  });

  it('"MockPaused": the fetched document from turn 1 still supports the claim', () => {
    expect(facts("MockPaused", { verifiedDomain: MOCK_DOMAIN }).verified.map((v) => v.field)).toEqual(["sector"]);
  });

  it('"MockFederal": the agency code is kept for codelist validation; text never makes it federal', () => {
    const c = load("MockFederal");
    expect(bindSearchCandidate(c.search[0], indexSources(c.sources)).agencyCode).toBe("VATA");
    expect(facts("MockFederal").verified).toEqual([]);
  });

  it('"MockNonprofit": AI text alone is not authoritative; the ProPublica URL yields an EIN to look up', () => {
    const r = facts("MockNonprofit");
    expect(r.verified).toEqual([]);
    expect(r.lowConfidence[0]).toMatchObject({ field: "sector", value: "NONPROFIT", reason: "not_authoritative" });
    expect(einsFromSources(load("MockNonprofit").sources)).toEqual(["990000001"]);
  });

  it('"MockCrossquote": a quote from document B citing document A is rejected', () => {
    expect(reasonFor(facts("MockCrossquote", { verifiedDomain: MOCK_DOMAIN }), "pension")).toBe("not_in_document");
  });

  it('"MockSearchonly": a search-only CalPERS URL never supports a claim', () => {
    expect(reasonFor(facts("MockSearchonly"), "pension")).toBe("not_fetched");
  });

  it('"MockOneword": a one-word quote fails the 8-word minimum', () => {
    expect(reasonFor(facts("MockOneword", { verifiedDomain: MOCK_DOMAIN }), "pension")).toBe("too_short");
  });

  it('"MockNegated": a negated pension quote is rejected', () => {
    expect(reasonFor(facts("MockNegated", { verifiedDomain: MOCK_DOMAIN }), "pension")).toBe("negated");
  });

  it('"MockLookalike": calpers.ca.gov.evil.example is not authoritative → low confidence, never a column', () => {
    const r = facts("MockLookalike");
    expect(r.verified).toEqual([]);
    expect(r.lowConfidence[0]).toMatchObject({ field: "pension", sourceHost: "calpers.ca.gov.evil.example" });
  });

  it('"MockScheme": http:// never matches an https source', () => {
    expect(reasonFor(facts("MockScheme", { verifiedDomain: MOCK_DOMAIN }), "sector")).toBe("not_in_sources");
  });

  it('"MockTracking": a utm/fragment variant matches, and the stored URL is the sources string', () => {
    const r = facts("MockTracking", { verifiedDomain: MOCK_DOMAIN });
    expect(r.verified[0].sourceUrl).toBe("https://mock-careers.test/tracking/about?lang=en");
  });

  it('"MockBadscheme": javascript:/data: URLs are excluded everywhere', () => {
    const c = load("MockBadscheme");
    expect(c.sources.map((s) => s.url)).toEqual(["https://mock-careers.test/badscheme/about"]);
    expect(reasonFor(facts("MockBadscheme"), "website")).toBe("not_in_sources");
    const bound = bindSearchCandidate(c.search[0], indexSources(c.sources));
    expect(bound.pages).toEqual([]);
    expect(bound.website).toEqual({ url: null, canonical: null });
    expect(bindRelinkCandidates(c.relink, indexSources(c.sources))).toEqual([]);
  });

  it('"MockBreakout": the injected URL is not a source, so it is never offered', () => {
    const c = load("MockBreakout");
    expect(bindSearchCandidate(c.search[0], indexSources(c.sources)).pages[0]).toMatchObject({ host: "evil.example", origin: null, url: null });
  });

  it('"MockUnsourced": a guessed board not in sources is never verified', () => {
    const c = load("MockUnsourced");
    expect(bindSearchCandidate(c.search[0], indexSources(c.sources)).pages[0]).toMatchObject({ origin: null });
  });

  it('"MockAgency": ZZ99 is rejected by the codelist', async () => {
    expect(await validateAgencyCode("ZZ99", { fetcher: codelistFetcher })).toEqual({ ok: false, reason: "unknown" });
    expect(await validateAgencyCode("VATA", { fetcher: codelistFetcher })).toEqual({ ok: true, code: "VATA", name: "Veterans Affairs Test Agency" });
    expect(await validateAgencyCode("vata", { fetcher: codelistFetcher })).toEqual({ ok: false, reason: "invalid" });
    expect(await validateAgencyCode("VATA", { fetcher: async () => { throw new Error("down"); } })).toEqual({ ok: false, reason: "codelist_unavailable" });
    expect(load("MockAgency").search[0].usajobsAgencyCode).toBe("ZZ99");
  });

  it('"MockCollision": the website fact is stored as the origin on the cited document\'s domain', () => {
    const r = facts("MockCollision");
    expect(r.verified).toMatchObject([{ field: "website", value: "https://mock-careers.test/" }]);
  });

  it('"MockPdf": a PDF is present but not quotable', () => {
    expect(reasonFor(facts("MockPdf", { verifiedDomain: MOCK_DOMAIN }), "pension")).toBe("not_quotable");
  });
});

const codelistFetcher = async (url) => ({
  status: 200, url, headers: { "content-type": "application/json" },
  text: JSON.stringify({ CodeList: [{ ValidValue: [{ Code: "VATA", Value: "Veterans Affairs Test Agency", IsDisabled: "No" }, { Code: "OLD1", Value: "Old", IsDisabled: "Yes" }] }] }),
});

describe("evidence, pension and authority rules", () => {
  const src = [{ url: "https://acme.example/b", fetched: true, quotable: true, fetchedText: "Acme Corp’s staff   receive a “defined benefit” pension through CalPERS after five years." }];
  it("normalises whitespace, quotes and case before the substring check", () => {
    const r = bindEvidence({ sourceUrl: "https://ACME.example/b#x", evidence: "acme corp's staff receive a \"defined benefit\" pension through calpers" }, indexSources(src));
    expect(r.ok).toBe(true);
    expect(normalizeText("A  B")).toBe("a b");
    expect(wordCount("one, two — three")).toBe(3);
  });
  it("rejects too long, missing evidence and missing source URL", () => {
    const idx = indexSources(src);
    expect(bindEvidence({ sourceUrl: null, evidence: "x" }, idx).reason).toBe("no_source_url");
    expect(bindEvidence({ sourceUrl: src[0].url, evidence: null }, idx).reason).toBe("no_evidence");
    expect(bindEvidence({ sourceUrl: src[0].url, evidence: "word ".repeat(70) }, idx).reason).toBe("too_long");
  });
  it("pension negation within 6 words, either side; positive quotes pass", () => {
    expect(checkPensionEvidence("All full-time employees earn a defined benefit pension from day one")).toMatchObject({ ok: true });
    expect(checkPensionEvidence("We participate in CalPERS for every permanent employee")).toMatchObject({ ok: true, systems: [{ id: "CALPERS", label: "CalPERS" }] });
    expect(checkPensionEvidence("There is no pension plan but there is great coffee")).toMatchObject({ ok: false, reason: "negated" });
    expect(checkPensionEvidence("The pension plan isn't available to new hires after 2010")).toMatchObject({ ok: false, reason: "negated" });
    expect(checkPensionEvidence("We offer a 401(k) with a generous match for all staff")).toMatchObject({ ok: false, reason: "only_401k" });
    expect(checkPensionEvidence("We offer great health insurance and paid leave to all staff")).toMatchObject({ ok: false, reason: "no_pension_keyword" });
  });
  it("authoritative hosts: verified domain, .gov/.mil/state .us, catalog hosts on a dot boundary", () => {
    expect(isAuthoritativeHost("www.irs.gov")).toBe(true);
    expect(isAuthoritativeHost("army.mil")).toBe(true);
    expect(isAuthoritativeHost("www.ci.reno.nv.us")).toBe(true);
    expect(isAuthoritativeHost("www.calstrs.com")).toBe(true);
    expect(isAuthoritativeHost("calstrs.com.evil.example")).toBe(false);
    expect(isAuthoritativeHost("blog.example.com")).toBe(false);
    expect(isAuthoritativeHost("careers.acme.com", { verifiedDomain: "acme.com" })).toBe(true);
    expect(isAuthoritativeHost("acme.com.evil.example", { verifiedDomain: "acme.com" })).toBe(false);
    expect(isGovernmentHost("example.us")).toBe(false);
    expect(isRetirementSystemHost("www.calpers.ca.gov")).toBe(true);
    expect(findSystem("calpers")?.label).toBe("CalPERS");
    expect(systemsNamedIn("Members of FERS and CSRS").map((s) => s.id)).toEqual(["FERS", "CSRS"]);
  });
  it("hqCity/hqState/retirementSystem values must appear in the quote", () => {
    const s = [{ url: "https://acme.gov/a", fetched: true, quotable: true, fetchedText: "Acme Agency is headquartered in Sacramento, California, and offers CalPERS retirement to staff." }];
    const r = verifyFacts([
      { field: "hqCity", value: "Fresno", evidence: "Acme Agency is headquartered in Sacramento, California, and offers", sourceUrl: s[0].url },
      { field: "hqState", value: "CA", evidence: "Acme Agency is headquartered in Sacramento, California, and offers", sourceUrl: s[0].url },
      { field: "retirementSystem", value: "CalSTRS", evidence: "headquartered in Sacramento, California, and offers CalPERS retirement to staff", sourceUrl: s[0].url },
    ], s);
    expect(r.verified.map((v) => v.field)).toEqual(["hqState"]);
    expect(r.rejected.map((x) => x.reason)).toEqual(["value_not_in_quote", "value_not_in_quote"]);
  });
  it("caps prose and keeps at most 20 stored sources (SEC-P2-22)", () => {
    expect(capText("x".repeat(400), 300)).toHaveLength(300);
    expect(capText("a\u0000b", 10)).toBe("ab");
    const many = Array.from({ length: 30 }, (_, i) => ({ url: `https://a.example/${i}`, title: "t", fetchedText: "secret page text" }));
    const stored = storableSources(many, ["https://a.example/29"]);
    expect(stored).toHaveLength(20);
    expect(stored[0].url).toBe("https://a.example/29");
    expect(JSON.stringify(stored)).not.toContain("secret page text");
  });
  it("name overlap for the mismatch warning", () => {
    expect(nameOverlap("Mock Acme", "MockAcme")).toBe(1);
    expect(nameOverlap("Mercury Insurance", "Mercury")).toBe(1);
    expect(nameOverlap("Mercury Insurance", "Mercury Financial Technologies")).toBeLessThan(0.6);
    expect(nameOverlap("Acme", "Globex Careers")).toBe(0);
  });
});

describe("domains (V1-16)", () => {
  it("never stores platform, job-board or public-suffix hosts; .gov uses the full host", () => {
    expect(companyDomainFor("https://boards.greenhouse.io/acme")).toBeNull();
    expect(companyDomainFor("https://www.usajobs.gov/x")).toBeNull();
    expect(companyDomainFor("https://www.linkedin.com/company/x")).toBeNull();
    expect(companyDomainFor("https://github.io/")).toBeNull();
    expect(companyDomainFor("https://careers.acme.co.uk/")).toBe("acme.co.uk");
    expect(companyDomainFor("https://www.calpers.ca.gov/x")).toBe("calpers.ca.gov");
    expect(companyDomainFor("https://mock-careers.test/acme/")).toBe(MOCK_DOMAIN);
  });
  it("same hiring page across Greenhouse host spellings", () => {
    expect(sameHiringPage("https://boards.greenhouse.io/mockacme", { url: "https://job-boards.greenhouse.io/mockacme", platform: "GREENHOUSE", platformKey: "mockacme" })).toBe(true);
    expect(sameHiringPage("https://boards.greenhouse.io/other", { url: "https://job-boards.greenhouse.io/mockacme" })).toBe(false);
  });
  it("page links: hrefs plus https URLs in text", () => {
    expect(pageLinks('<a href="/jobs">x</a> see https://boards.greenhouse.io/acme.', "https://acme.example/")).toEqual(["https://acme.example/jobs", "https://boards.greenhouse.io/acme"]);
  });
  const site = (pages) => async (url) => {
    if (url.endsWith("/robots.txt")) return { status: 404, url, headers: {}, text: "" };
    const p = pages[url];
    return p ? { status: 200, url: p.url ?? url, headers: { "content-type": "text/html" }, text: p.text } : { status: 404, url, headers: {}, text: "" };
  };
  const board = [{ url: "https://job-boards.greenhouse.io/acme", platform: "GREENHOUSE", platformKey: "acme" }];
  it("verified only when our guarded fetch of the domain links to a verified hiring page", async () => {
    const ok = await verifyDomain({ pageUrls: ["https://www.acme.example/about"], companySources: board, fetcher: site({ "https://www.acme.example/about": { text: '<a href="https://boards.greenhouse.io/acme">Jobs</a>' } }) });
    expect(ok).toMatchObject({ domain: "acme.example", via: "link" });
    const no = await verifyDomain({ pageUrls: ["https://www.irs.gov/"], companySources: board, fetcher: site({ "https://www.irs.gov/": { text: "<p>no links</p>" } }) });
    expect(no.domain).toBeNull();
    const redirected = await verifyDomain({ pageUrls: ["https://acme.example/"], companySources: board, fetcher: site({ "https://acme.example/": { url: "https://evil.example/", text: '<a href="https://boards.greenhouse.io/acme">x</a>' } }) });
    expect(redirected.domain).toBeNull();
    const none = await verifyDomain({ pageUrls: ["https://acme.example/"], companySources: [], fetcher: site({}) });
    expect(none.domain).toBeNull();
  });
  it("a generic hiring page on the domain verifies it directly (company sources), but not in search mode", async () => {
    const generic = [{ url: "https://careers.acme.example/jobs", platform: "GENERIC_HTML", platformKey: "k" }];
    expect((await verifyDomain({ pageUrls: ["https://acme.example/"], companySources: generic, fetcher: site({}) })).via).toBe("source");
    expect((await verifyDomain({ pageUrls: ["https://acme.example/"], companySources: generic, fetcher: site({}), sourceShortcut: false })).domain).toBeNull();
  });
});

describe("deterministic signals (V1-15)", () => {
  it("federal + FERS (Measured) only for a company founded from USAJOBS (SEC-P2-3)", () => {
    expect(federalSignal({ foundingPlatform: "USAJOBS" }).map((s) => [s.field, s.value, s.provenance])).toEqual([["sector", "GOVERNMENT_FEDERAL", "MEASURED"], ["pension", "DEFINED_BENEFIT", "MEASURED"], ["retirementSystem", "FERS", "MEASURED"]]);
    expect(federalSignal({ foundingPlatform: "GREENHOUSE" })).toEqual([]);
    expect(federalSignal({ foundingPlatform: null })).toEqual([]);
  });
  it("government domain signal from a verified domain", () => {
    expect(governmentDomainSignal("army.mil")[0]).toMatchObject({ value: "GOVERNMENT_FEDERAL" });
    expect(governmentDomainSignal("dmv.ca.gov")[0]).toMatchObject({ value: "GOVERNMENT_STATE_LOCAL" });
    expect(governmentDomainSignal("irs.gov")).toEqual([]);
    expect(governmentDomainSignal(null)).toEqual([]);
  });
  const pp = (routes) => {
    const fn = async (url) => {
      fn.calls.push(url);
      for (const [re, body] of routes) if (re.test(url)) return body === 404 ? { status: 404, url, headers: {}, text: "{}" } : { status: 200, url, headers: { "content-type": "application/json" }, text: JSON.stringify(body) };
      throw new Error("unexpected " + url);
    };
    fn.calls = [];
    return fn;
  };
  it("EIN lookup with subsection_code 3 → NONPROFIT, labelled Cited, EIN kept as 9 digits", async () => {
    const f = pp([[/organizations\/012345678\.json$/, { organization: { ein: 12345678, name: "X", subsection_code: 3 } }]]);
    const r = await propublicaSignal({ eins: ["01-2345678"] }, { fetcher: f });
    expect(r.signal).toMatchObject({ value: "NONPROFIT", provenance: PROVENANCE.CITED, ein: "012345678", sourceUrl: "https://projects.propublica.org/nonprofits/organizations/012345678" });
    expect(normalizeEin(12345678)).toBe("012345678");
  });
  it("EIN with another subsection, a 404 or a network error → no signal", async () => {
    expect((await propublicaSignal({ eins: ["123456789"] }, { fetcher: pp([[/organizations/, { organization: { subsection_code: 4 } }]]) })).signal).toBeNull();
    expect((await propublicaSignal({ eins: ["123456789"] }, { fetcher: pp([[/organizations/, 404]]) })).signal).toBeNull();
    expect((await propublicaSignal({ eins: ["123456789"], name: "A" }, { fetcher: async () => { throw new Error("x"); } })).signal).toBeNull();
  });
  it("name search: exactly one exact-name hit in the same state counts; otherwise only hints", async () => {
    const orgs = [{ name: "Mock Nonprofit Foundation", state: "OR", strein: "99-0000001", ein: 990000001, subseccd: 3, city: "Portland" }, { name: "Mock Nonprofit Foundation Trust", state: "OR", strein: "99-0000002", subseccd: 3 }];
    const f = pp([[/search\.json/, { organizations: orgs }]]);
    const one = await propublicaSignal({ name: "Mock Nonprofit Foundation", normalizedName: "mock nonprofit foundation", hqState: "OR" }, { fetcher: f });
    expect(one.signal).toMatchObject({ ein: "990000001", basis: "propublica_name_state" });
    expect((await propublicaSignal({ name: "Mock Nonprofit Foundation", hqState: "WA" }, { fetcher: f })).signal).toBeNull();
    const noState = await propublicaSignal({ name: "Mock Nonprofit Foundation" }, { fetcher: f });
    expect(noState.signal).toBeNull();
    expect(noState.hints[0]).toMatchObject({ name: "Mock Nonprofit Foundation", ein: "990000001" });
    const twice = pp([[/search\.json/, { organizations: [orgs[0], { ...orgs[0], strein: "99-0000003" }] }]]);
    expect((await propublicaSignal({ name: "Mock Nonprofit Foundation", hqState: "OR" }, { fetcher: twice })).signal).toBeNull();
    const fuzzy = pp([[/search\.json/, { organizations: [{ name: "Acme Foundation", state: "OR", strein: "11-1111111", subseccd: 3 }] }]]);
    expect((await propublicaSignal({ name: "Acme", hqState: "OR" }, { fetcher: fuzzy })).signal).toBeNull();
  });
});

describe("applying a verified result (V1-18)", () => {
  const cited = (field, value) => ({ field, value, provenance: "CITED", quote: "q", sourceUrl: "https://x.gov/a" });
  it("UNKNOWN → value applies; same value refreshes; a different value is a proposal", () => {
    const plan = planFactChanges({
      current: { sector: null, pension: "DEFINED_BENEFIT", hqCity: "Austin", hqState: null, website: null, retirementSystem: null },
      currentFields: { pension: { provenance: "CITED" }, hqCity: { provenance: "CITED" } },
      incoming: [cited("sector", "PRIVATE"), cited("pension", "HYBRID"), cited("hqCity", "Austin")],
    });
    expect(plan.apply.map((f) => f.field)).toEqual(["sector", "hqCity"]);
    expect(plan.propose).toMatchObject([{ field: "pension", from: "DEFINED_BENEFIT", to: "HYBRID" }]);
  });
  it("research never overwrites a Measured value; a Measured signal always applies", () => {
    const plan = planFactChanges({
      current: { sector: "GOVERNMENT_FEDERAL", pension: null },
      currentFields: { sector: { provenance: "MEASURED" } },
      incoming: [cited("sector", "GOVERNMENT_STATE_LOCAL"), { field: "pension", value: "DEFINED_BENEFIT", provenance: "MEASURED" }],
    });
    expect(plan.ignored).toEqual([{ field: "sector", reason: "measured" }]);
    expect(plan.apply.map((f) => [f.field, f.provenance])).toEqual([["pension", "MEASURED"]]);
  });
});

describe("ai_busy back-off checks the time left first (Platform risk 6)", async () => {
  const { withBusyBackoff, gatherDeadline, toWorkError } = await import("#lib/companies/research/common.js");
  const { AiError } = await import("#lib/ai/errors.js");
  const busy = () => new AiError("BUDGET", { code: "ai_busy" });
  it("retries while the back-off fits, gives up at once when it doesn't", async () => {
    let calls = 0;
    const ok = await withBusyBackoff(async () => (++calls < 2 ? Promise.reject(busy()) : "done"), { deadlineAt: Date.now() + 60_000, neededMs: 1000, backoffMs: 5 });
    expect([ok, calls]).toEqual(["done", 2]);
    calls = 0;
    const started = Date.now();
    await expect(withBusyBackoff(async () => { calls++; throw busy(); }, { deadlineAt: Date.now() + 20_000, neededMs: 15_000, backoffMs: 30_000 })).rejects.toMatchObject({ code: "ai_busy" });
    expect(calls).toBe(1);
    expect(Date.now() - started).toBeLessThan(1000);
    calls = 0;
    await expect(withBusyBackoff(async () => { calls++; throw busy(); }, { deadlineAt: Date.now() + 60_000, neededMs: 0, backoffMs: 1 })).rejects.toBeTruthy();
    expect(calls).toBe(3); // AI_BUSY_MAX_ATTEMPTS
  });
  it("the gather leaves room for extract, probes and verify; AI errors map to registered codes", () => {
    const now = 1_000_000;
    expect(gatherDeadline(now + 210_000, { now })).toBe(now + 110_000);
    expect(gatherDeadline(now + 100_000, { now })).toBe(now + 100_000 - 85_000);
    expect(toWorkError(new AiError("BUDGET", { code: "ai_budget_reached" })).code).toBe("research_unavailable");
    expect(toWorkError(new AiError("INFRASTRUCTURE", { code: "research_incomplete" })).code).toBe("research_incomplete");
    expect(toWorkError(new AiError("REFUSAL")).code).toBe("ai_refused");
    expect(toWorkError(new AiError("INVALID_OUTPUT")).code).toBe("invalid_output");
    expect(toWorkError(new AiError("INFRASTRUCTURE")).code).toBe("ai_unavailable");
  });
});
