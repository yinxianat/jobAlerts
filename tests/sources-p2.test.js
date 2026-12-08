// Phase 2 stage 2b wave 1 (Backend-Sources): Workable, NEOGOV, Workday deferral, robots.txt and the
// deterministic generic-page pass (V1-21..V1-24, ENG-P2-10/11/12/15, SEC-P2-5/10/11). No network.
import crypto from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import * as workable from "#lib/sources/adapters/workable.js";
import * as neogov from "#lib/sources/adapters/neogov.js";
import * as generic from "#lib/sources/adapters/generic.js";
import { adapterFor } from "#lib/sources/adapters/index.js";
import { assertOkStatus } from "#lib/sources/adapters/common.js";
import { probeSource } from "#lib/sources/probe.js";
import { _resetRobotsCache, assertRobotsAllowed, isAllowedByRules, parseRobots, ROBOTS_TTL_MS } from "#lib/sources/robots.js";
import { SourceError, SOURCE_ERRORS } from "#lib/sources/errors.js";
import { canonicalUrl as canon } from "#lib/url-canon.js";
import { fakeFetcher, fixtureJson, fixtureText, jsonRes, textRes } from "./support/source-fixtures.js";

const code = async (p) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof SourceError ? e.code : `other:${e.message}`;
  }
};
const xmlRes = (text, status = 200, url = "https://www.governmentjobs.com/SearchEngine/JobsFeed") => ({ status, url, headers: { "content-type": "text/xml; charset=utf-8" }, text });
const htmlRes = (text, url = "https://www.acme.example/careers", status = 200) => ({ status, url, headers: { "content-type": "text/html" }, text });
const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");

beforeEach(() => _resetRobotsCache());

describe("V1-21: an HTML 429/403 from a JSON or feed endpoint is a bot challenge → blocked", () => {
  it("maps text/html 429 to blocked, JSON 429 to rate_limited, and a page's HTML 429 to rate_limited", () => {
    const err = (res, opts) => {
      try {
        assertOkStatus(res, opts);
        return null;
      } catch (e) {
        return e;
      }
    };
    expect(err({ status: 429, headers: { "content-type": "text/html; charset=utf-8" } })).toMatchObject({ code: "blocked", retryable: false, detail: "status_429_html_challenge" });
    expect(err({ status: 403, headers: { "content-type": "text/html" } })).toMatchObject({ code: "blocked" });
    expect(err({ status: 429, headers: { "content-type": "application/json", "retry-after": "5" } })).toMatchObject({ code: "rate_limited", retryable: true, retryAfter: 5 });
    expect(err({ status: 429, headers: { "content-type": "text/html" } }, { api: false })).toMatchObject({ code: "rate_limited" });
  });

  it("an existing JSON adapter (Greenhouse) turns Workday-style challenge pages into blocked", async () => {
    const f = fakeFetcher(() => htmlRes("<title>Security Check – Enable JavaScript and cookies to continue</title>", "https://x.test/", 429));
    expect(await code(adapterFor("GREENHOUSE").fetchJobs({ platformKey: "acme" }, { fetcher: f }))).toBe("blocked");
  });

  it("Workday URLs are recognised and fail the probe as unsupported_platform without any fetch", async () => {
    for (const url of ["https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite", "https://acme.myworkdaysite.com/recruiting/acme/External"]) {
      const f = fakeFetcher(() => jsonRes({}));
      expect(await probeSource(url, { fetcher: f })).toMatchObject({ ok: false, errorCode: "unsupported_platform", message: "This page uses Workday, which CareerPlans can't read yet.", actions: [] });
      expect(f.calls).toHaveLength(0);
    }
    expect(adapterFor("WORKDAY")).toBeNull();
  });
});

describe("Workable (V1-23, ENG-P2-12)", () => {
  it("matchUrl: apply.workable.com/{key}, job pages, the widget API, and {key}.workable.com", () => {
    expect(workable.matchUrl("https://apply.workable.com/huggingface/")).toEqual({ platformKey: "huggingface" });
    expect(workable.matchUrl("https://apply.workable.com/huggingface/j/81B46579FE/")).toEqual({ platformKey: "huggingface" });
    expect(workable.matchUrl("https://apply.workable.com/api/v1/widget/accounts/huggingface?details=true")).toEqual({ platformKey: "huggingface" });
    expect(workable.matchUrl("https://huggingface.workable.com/")).toEqual({ platformKey: "huggingface" });
    for (const bad of ["https://apply.workable.com/", "https://apply.workable.com/j/81B46579FE", "https://www.workable.com/", "https://apply.workable.com/a.b/", "https://evil.example/huggingface", "not a url"]) {
      expect(workable.matchUrl(bad), bad).toBeNull();
    }
    expect(workable.canonicalUrl("huggingface")).toBe("https://apply.workable.com/huggingface/");
  });

  it("normal: one request to the v1 widget with details=true; shortcode, shortlink, telecommuting, HTML description", async () => {
    const f = fakeFetcher(() => jsonRes(fixtureText("workable/account.json")));
    const out = await workable.fetchJobs({ platformKey: "huggingface" }, { fetcher: f });
    expect(f.calls).toEqual([{ url: "https://apply.workable.com/api/v1/widget/accounts/huggingface?details=true", opts: expect.objectContaining({ accept: "json" }) }]);
    expect(out).toMatchObject({ complete: true, totalCount: 3, companyName: "Hugging Face" });
    const [first] = out.jobs;
    expect(first).toMatchObject({
      externalId: "81B46579FE",
      title: "Open-Source Machine Learning Engineer - EMEA Remote",
      url: "https://apply.workable.com/j/81B46579FE",
      locationText: "Paris, Île-de-France, France",
      workplace: "REMOTE",
      department: "Open Source",
    });
    expect(first.postedAt.toISOString()).toBe("2026-05-29T00:00:00.000Z");
    expect(first.descriptionText).toContain("• Python & PyTorch");
    expect(first.descriptionText).not.toMatch(/<|&amp;/);
  });

  it("falls back to the built job URL when shortlink is not https; skips items without a shortcode", async () => {
    const body = fixtureJson("workable/account.json");
    body.jobs[0].shortlink = "http://apply.workable.com/j/81B46579FE";
    body.jobs[0].url = "javascript:alert(1)";
    body.jobs[1].shortcode = "";
    const out = await workable.fetchJobs({ platformKey: "huggingface" }, { fetcher: fakeFetcher(() => jsonRes(body)) });
    expect(out.jobs.map((j) => j.externalId)).toEqual(["81B46579FE", "DB4D7C0EC8"]);
    expect(out.jobs[0].url).toBe("https://apply.workable.com/j/81B46579FE");
  });

  it("its plain-text 404 is not_found (checked before parsing); other statuses and shapes", async () => {
    expect(await code(workable.fetchJobs({ platformKey: "zz-no-such-acct" }, { fetcher: fakeFetcher(() => textRes(fixtureText("workable/404.txt"), 404)) }))).toBe("not_found");
    expect(await code(workable.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => textRes("x", 503)) }))).toBe("server_error");
    expect(await code(workable.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => jsonRes("{nope")) }))).toBe("parse_error");
    expect(await code(workable.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => jsonRes({ name: "x" })) }))).toBe("parse_error");
    expect(await workable.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => jsonRes({ name: "Acme", jobs: [] })) })).toMatchObject({ jobs: [], complete: true });
  });

  it("refuses keys that could leave the API path, without fetching", async () => {
    const f = fakeFetcher(() => jsonRes({ jobs: [] }));
    for (const bad of ["../admin", "a/b", "a.b", "a?b", "", "j", "x".repeat(101)]) expect(await code(workable.fetchJobs({ platformKey: bad }, { fetcher: f }))).toBe("not_found");
    expect(f.calls).toHaveLength(0);
  });

  it("probe: a Workable URL or an embedded Workable board", async () => {
    const f = fakeFetcher(() => jsonRes(fixtureText("workable/account.json")));
    expect(await probeSource("https://apply.workable.com/huggingface/", { fetcher: f })).toMatchObject({
      ok: true, platform: "WORKABLE", platformKey: "huggingface", canonicalUrl: "https://apply.workable.com/huggingface/", companyNameGuess: "Hugging Face", jobCount: 3,
    });
    const g = fakeFetcher((url) => (url.startsWith("https://acme.example") ? htmlRes('<iframe src="https://apply.workable.com/huggingface/"></iframe>', url) : jsonRes(fixtureText("workable/account.json"))));
    expect(await probeSource("https://acme.example/careers", { fetcher: g })).toMatchObject({ ok: true, platform: "WORKABLE", platformKey: "huggingface" });
  });
});

describe("NEOGOV (V1-22, ENG-P2-11)", () => {
  it("matchUrl: /careers/{key} (any case, job pages) and the feed URL; the key pattern", () => {
    expect(neogov.matchUrl("https://www.governmentjobs.com/careers/seattle")).toEqual({ platformKey: "seattle" });
    expect(neogov.matchUrl("https://governmentjobs.com/careers/LACounty/jobs/4712345/senior-engineer")).toEqual({ platformKey: "lacounty" });
    expect(neogov.matchUrl("https://www.governmentjobs.com/SearchEngine/JobsFeed?agency=seattle")).toEqual({ platformKey: "seattle" });
    for (const bad of ["https://www.governmentjobs.com/", "https://www.governmentjobs.com/careers/", "https://www.governmentjobs.com/careers/a.b", `https://www.governmentjobs.com/careers/${"a".repeat(61)}`, "https://evil.example/careers/seattle", "https://governmentjobs.com.evil.example/careers/seattle"]) {
      expect(neogov.matchUrl(bad), bad).toBeNull();
    }
    expect(neogov.canonicalUrl("seattle")).toBe("https://www.governmentjobs.com/careers/seattle");
  });

  it("normal: one feed request on the constant host, accept xml, 16 MB cap; fields, salary and descriptions", async () => {
    const f = fakeFetcher(() => xmlRes(fixtureText("neogov/feed.xml")));
    const out = await neogov.fetchJobs({ platformKey: "seattle" }, { fetcher: f });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe("https://www.governmentjobs.com/SearchEngine/JobsFeed?agency=seattle");
    expect(f.calls[0].opts).toMatchObject({ accept: "xml", maxBytes: 16 * 1024 * 1024 });
    expect(out).toMatchObject({ complete: true, totalCount: 4, companyName: "Seattle" });
    const [a, b, c, d] = out.jobs;
    expect(a).toMatchObject({
      externalId: "4712345", title: "Senior Software Engineer & Architect", url: "https://www.governmentjobs.com/careers/seattle/jobs/4712345-0",
      locationText: "Seattle, WA", department: "Seattle IT", salaryMin: 132000, salaryMax: 165501, salaryPeriod: "YEAR",
    });
    expect(a.descriptionText).toBe("Build & run the city's permit systems.\n\n• Java");
    expect(a.postedAt.toISOString()).toBe("2026-11-30T18:00:00.000Z");
    expect(b).toMatchObject({ externalId: "4712400", title: "Data Analyst <Hybrid>".replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(), salaryMin: 4800, salaryMax: 6100, salaryPeriod: "MONTH", descriptionText: "Analyse transit data." });
    expect(c).toMatchObject({ externalId: "4712500", salaryMin: 22, salaryMax: 24, salaryPeriod: "HOUR", descriptionText: "Supervise swimmers at public pools.", department: null });
    // An http: link is never stored; zero salaries are "not published".
    expect(d).toMatchObject({ externalId: "4712600", url: "https://www.governmentjobs.com/careers/seattle/jobs/4712600", salaryMin: null, salaryMax: null, salaryPeriod: null, postedAt: null });
  });

  it("a single item and an empty channel parse; an empty feed is a complete empty result", async () => {
    expect((await neogov.fetchJobs({ platformKey: "onejob" }, { fetcher: fakeFetcher(() => xmlRes(fixtureText("neogov/single.xml"))) })).jobs.map((j) => j.externalId)).toEqual(["100"]);
    expect(await neogov.fetchJobs({ platformKey: "quiet" }, { fetcher: fakeFetcher(() => xmlRes(fixtureText("neogov/empty.xml"))) })).toMatchObject({ jobs: [], complete: true, companyName: "Quiet Town" });
  });

  it("a 200 <Error> is not_found when the agency page still exists, redirected_away when it 302s to the homepage", async () => {
    const feedOff = fakeFetcher((url) => (url.includes("JobsFeed") ? xmlRes(fixtureText("neogov/error.xml")) : htmlRes("<p>Agency page</p>", url)));
    const err = await neogov.fetchJobs({ platformKey: "sanfrancisco" }, { fetcher: feedOff }).catch((e) => e);
    expect(err).toMatchObject({ code: "not_found" });
    expect(feedOff.calls.map((c) => c.url)).toEqual(["https://www.governmentjobs.com/SearchEngine/JobsFeed?agency=sanfrancisco", "https://www.governmentjobs.com/careers/sanfrancisco"]);
    const unknown = fakeFetcher((url) => (url.includes("JobsFeed") ? xmlRes(fixtureText("neogov/error.xml")) : htmlRes("<p>Home</p>", "https://www.governmentjobs.com/")));
    expect(await neogov.fetchJobs({ platformKey: "nosuchagency" }, { fetcher: unknown }).catch((e) => e)).toMatchObject({ code: "redirected_away", vars: { host: "www.governmentjobs.com" } });
    const pageDown = fakeFetcher((url) => (url.includes("JobsFeed") ? xmlRes(fixtureText("neogov/error.xml")) : new SourceError("timeout")));
    expect(await code(neogov.fetchJobs({ platformKey: "x" }, { fetcher: pageDown }))).toBe("not_found");
  });

  it("refuses any DTD (no entity expansion) and malformed XML as parse_error", async () => {
    expect(await neogov.fetchJobs({ platformKey: "x" }, { fetcher: fakeFetcher(() => xmlRes(fixtureText("neogov/billion-laughs.xml"))) }).catch((e) => e)).toMatchObject({ code: "parse_error", detail: "xml_dtd_refused" });
    expect(await code(neogov.fetchJobs({ platformKey: "x" }, { fetcher: fakeFetcher(() => xmlRes("<html><body>maintenance</body></html>")) }))).toBe("parse_error");
    expect(await code(neogov.fetchJobs({ platformKey: "x" }, { fetcher: fakeFetcher(() => xmlRes("<rss><channel><item>")) }))).toBe("parse_error");
  });

  it("entities are never expanded by the parser: only our fixed table decodes them", () => {
    const { channel } = neogov.parseFeed('<rss><channel><item><title>A &amp; B &custom; &#x3C;i&#x3E;</title></item></channel></rss>');
    expect(channel.item[0].title).toBe("A &amp; B &custom; &#x3C;i&#x3E;");
  });

  it("status mapping before parsing (HTML challenge 429 → blocked) and key validation without fetching", async () => {
    expect(await code(neogov.fetchJobs({ platformKey: "x" }, { fetcher: fakeFetcher(() => htmlRes("<p>challenge</p>", "https://x/", 429)) }))).toBe("blocked");
    expect(await code(neogov.fetchJobs({ platformKey: "x" }, { fetcher: fakeFetcher(() => textRes("x", 500)) }))).toBe("server_error");
    const f = fakeFetcher(() => xmlRes(""));
    for (const bad of ["../x", "Seattle", "a.b", "", "a".repeat(61), "a&b"]) expect(await code(neogov.fetchJobs({ platformKey: bad }, { fetcher: f }))).toBe("not_found");
    expect(f.calls).toHaveLength(0);
  });

  it("probe: a governmentjobs.com careers URL; an agency without a feed", async () => {
    const f = fakeFetcher(() => xmlRes(fixtureText("neogov/feed.xml")));
    expect(await probeSource("https://www.governmentjobs.com/careers/seattle", { fetcher: f })).toMatchObject({ ok: true, platform: "NEOGOV", platformKey: "seattle", canonicalUrl: "https://www.governmentjobs.com/careers/seattle", companyNameGuess: "Seattle", jobCount: 4 });
    const g = fakeFetcher((url) => (url.includes("JobsFeed") ? xmlRes(fixtureText("neogov/error.xml")) : htmlRes("<p>Home</p>", "https://www.governmentjobs.com/")));
    expect(await probeSource("https://www.governmentjobs.com/careers/nosuch", { fetcher: g })).toMatchObject({ ok: false, errorCode: "redirected_away", message: "This page now redirects to www.governmentjobs.com." });
  });
});

describe("robots.txt (V1-24, SEC-P2-11, ENG-P2-15)", () => {
  it("parses groups: our token beats *, longest match wins, Allow wins ties, wildcards and $", () => {
    const txt = "User-agent: *\nDisallow: /\n\nUser-agent: CareerPlansBot\nUser-agent: other\nDisallow: /careers/private\nAllow: /careers/private/open\nDisallow: /*.pdf$\nDisallow: /tmp*/x\nSitemap: https://x/s.xml\n";
    const rules = parseRobots(txt);
    expect(isAllowedByRules(rules, "/careers")).toBe(true);
    expect(isAllowedByRules(rules, "/careers/private/jobs")).toBe(false);
    expect(isAllowedByRules(rules, "/careers/private/open/1")).toBe(true);
    expect(isAllowedByRules(rules, "/files/a.pdf")).toBe(false);
    expect(isAllowedByRules(rules, "/files/a.pdf?x=1")).toBe(true);
    expect(isAllowedByRules(rules, "/tmp123/x")).toBe(false);
    // Only the * group applies to us here.
    expect(isAllowedByRules(parseRobots("User-agent: *\nDisallow: /careers\n\nUser-agent: Googlebot\nDisallow:\n"), "/careers/jobs")).toBe(false);
    expect(isAllowedByRules(parseRobots("User-agent: *\nDisallow:\n"), "/anything")).toBe(true);
    expect(isAllowedByRules(parseRobots("User-agent: c\nDisallow: /\n"), "/x")).toBe(true); // a prefix of our token is not our token
    expect(isAllowedByRules(parseRobots("<html><title>Not robots</title></html>"), "/x")).toBe(true);
  });

  it("a disallow is blocked; robots is fetched through the fetcher, same-host only, and cached 24 h", async () => {
    const f = fakeFetcher((url) => textRes("User-agent: *\nDisallow: /careers\n", 200, {}, url));
    const err = await assertRobotsAllowed("https://www.acme.example/careers/jobs", { fetcher: f }).catch((e) => e);
    expect(err).toMatchObject({ code: "blocked", detail: "robots_disallow" });
    expect(SOURCE_ERRORS.blocked.userMessage).toBe("The site blocked our check.");
    expect(f.calls).toEqual([{ url: "https://www.acme.example/robots.txt", opts: expect.objectContaining({ sameHostRedirectsOnly: true, accept: "html" }) }]);
    await assertRobotsAllowed("https://www.acme.example/about", { fetcher: f });
    expect(f.calls).toHaveLength(1); // cached
    const later = Date.now() + ROBOTS_TTL_MS + 1000;
    await assertRobotsAllowed("https://www.acme.example/about", { fetcher: f, now: later });
    expect(f.calls).toHaveLength(2); // expired
  });

  it("missing robots (4xx), an off-host redirect or an unreadable type allows; 5xx/429/network fail retryably and are not cached", async () => {
    expect(await code(assertRobotsAllowed("https://a.example/careers", { fetcher: fakeFetcher((u) => textRes("nope", 404, {}, u)) }))).toBe("ok");
    _resetRobotsCache();
    expect(await code(assertRobotsAllowed("https://b.example/careers", { fetcher: fakeFetcher(() => textRes("User-agent: *\nDisallow: /", 200, {}, "https://other.example/robots.txt")) }))).toBe("ok");
    expect(await code(assertRobotsAllowed("https://c.example/careers", { fetcher: fakeFetcher(() => new SourceError("url_blocked", { detail: "redirect_off_host" })) }))).toBe("ok");
    expect(await code(assertRobotsAllowed("https://d.example/careers", { fetcher: fakeFetcher(() => new SourceError("parse_error", { detail: "content_type" })) }))).toBe("ok");
    const down = fakeFetcher((u) => textRes("err", 503, {}, u));
    expect(await assertRobotsAllowed("https://e.example/careers", { fetcher: down }).catch((e) => e)).toMatchObject({ code: "server_error", retryable: true });
    expect(await code(assertRobotsAllowed("https://e.example/careers", { fetcher: down }))).toBe("server_error");
    expect(down.calls).toHaveLength(2);
    expect(await code(assertRobotsAllowed("https://f.example/careers", { fetcher: fakeFetcher((u) => textRes("slow", 429, {}, u)) }))).toBe("rate_limited");
    expect(await code(assertRobotsAllowed("https://g.example/careers", { fetcher: fakeFetcher(() => new SourceError("timeout")) }))).toBe("timeout");
  });
});

describe("generic careers pages: the deterministic pass (V1-24, SEC-P2-11)", () => {
  const PAGE = "https://www.acme.example/careers";
  const route = (pages) =>
    fakeFetcher((url) => {
      if (url.endsWith("/robots.txt")) return textRes("User-agent: *\nDisallow: /private\n", 200, {}, url);
      const hit = pages[url];
      if (!hit) return htmlRes("", url, 404);
      return typeof hit === "string" ? htmlRes(hit, url) : hit;
    });

  it("<a href> only, https only, same registrable domain or a known ATS host; titles; dedupe by canonical URL", async () => {
    const out = await generic.extractGenericJobs(fixtureText("generic/listing.html"), PAGE);
    expect(out.jobs.map((j) => j.title)).toEqual(["Senior Software Engineer", "Hydrologist II", "Water Treatment Operator (Hybrid)", "Data Engineer"]);
    const [a, , c, d] = out.jobs;
    // The stored URL is the link as on the page; the id is sha1 of its canonical form.
    expect(a.url).toBe("https://www.acme.example/careers/jobs/1201-senior-software-engineer?utm_source=site");
    expect(a.externalId).toBe(sha1(canon("https://www.acme.example/careers/jobs/1201-senior-software-engineer")));
    expect(c.workplace).toBe("HYBRID");
    expect(d.url).toBe("https://boards.greenhouse.io/acmewater/jobs/4455");
    const all = out.links.map((l) => l.url).join(" ");
    for (const never of ["evil.example", "http://", "javascript:", "/jobs/999", "/jobs/1206"]) expect(all).not.toContain(never);
    expect(out).toMatchObject({ needsAi: false, jsShell: false, pageTitle: "Careers at Acme Water District" });
  });

  it("content hash: visible text plus sorted canonical links, not the raw HTML", async () => {
    const html = fixtureText("generic/listing.html");
    const base = (await generic.extractGenericJobs(html, PAGE)).contentHash;
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    // A new CSRF nonce in a script and a new tracking value change nothing.
    expect((await generic.extractGenericJobs(html.replace("nonce-123", "nonce-456").replace("utm_source=site", "utm_source=mail"), PAGE)).contentHash).toBe(base);
    expect((await generic.extractGenericJobs(html.replace("2 million", "3 million"), PAGE)).contentHash).not.toBe(base);
    expect((await generic.extractGenericJobs(html.replace("/careers/jobs/1203", "/careers/jobs/1299"), PAGE)).contentHash).not.toBe(base);
    expect(generic.contentHashOf("a  b", ["y", "x", "x"])).toBe(generic.contentHashOf("a b", ["x", "y"]));
  });

  it("caps postings at 200", async () => {
    const html = Array.from({ length: 260 }, (_, i) => `<a href="/careers/jobs/${i}">Engineer number ${i}</a>`).join("\n");
    const out = await generic.extractGenericJobs(html, PAGE);
    expect(out.jobs).toHaveLength(200);
    expect(out.truncated).toBe(true);
  });

  it("looksLikePostingUrl: detail pages yes, listings, filters and info pages no", () => {
    const yes = ["https://a.example/careers/jobs/123", "https://a.example/jobs/senior-engineer", "https://a.example/job-1234-engineer", "https://a.example/apply?gh_jid=55", "https://a.example/en/positions/9"];
    const no = ["https://a.example/careers", "https://a.example/careers/jobs", "https://a.example/careers/benefits", "https://a.example/jobs/search", "https://a.example/about/team", "https://a.example/"];
    for (const u of yes) expect(generic.looksLikePostingUrl(new URL(u), false), u).toBe(true);
    for (const u of no) expect(generic.looksLikePostingUrl(new URL(u), false), u).toBe(false);
    expect(generic.looksLikePostingUrl(new URL("https://jobs.lever.co/acme/1b2c"), true)).toBe(true);
  });

  it("readPage: robots first, then the page once; job links are never fetched", async () => {
    const f = route({ [PAGE]: fixtureText("generic/listing.html") });
    const out = await generic.readPage({ url: PAGE }, { fetcher: f });
    expect(f.calls.map((c) => c.url)).toEqual(["https://www.acme.example/robots.txt", PAGE]);
    expect(out).toMatchObject({ complete: true, totalCount: 4, needsAi: false, companyName: "Careers at Acme Water District" });
    expect(out.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("fetchJobs: ≥ 3 job links → a result; < 3 → ai_unavailable (FAILED, retryable) until wave 2; readPage reports needsAi", async () => {
    expect((await generic.fetchJobs({ url: PAGE }, { fetcher: route({ [PAGE]: fixtureText("generic/listing.html") }) })).jobs).toHaveLength(4);
    const few = route({ [PAGE]: fixtureText("generic/few-links.html") });
    const err = await generic.fetchJobs({ url: PAGE }, { fetcher: few }).catch((e) => e);
    expect(err).toMatchObject({ code: "ai_unavailable", retryable: true });
    _resetRobotsCache();
    const read = await generic.readPage({ url: PAGE }, { fetcher: route({ [PAGE]: fixtureText("generic/few-links.html") }) });
    expect(read).toMatchObject({ needsAi: true, complete: true, totalCount: 2 });
    expect(read.jobs.map((j) => j.title)).toEqual(["Facilities Manager", "Electrician"]);
    expect(read.links.map((l) => l.url)).toContain("https://www.acme.example/about");
  });

  it("failure codes: robots disallow (no page fetch), JS shell, 404, 403, redirects", async () => {
    const blocked = fakeFetcher((url) => (url.endsWith("/robots.txt") ? textRes("User-agent: *\nDisallow: /careers", 200, {}, url) : htmlRes("x", url)));
    expect(await code(generic.fetchJobs({ url: PAGE }, { fetcher: blocked }))).toBe("blocked");
    expect(blocked.calls).toHaveLength(1);
    _resetRobotsCache();
    expect(await code(generic.fetchJobs({ url: PAGE }, { fetcher: route({ [PAGE]: fixtureText("generic/shell.html") }) }))).toBe("needs_browser");
    expect(await code(generic.fetchJobs({ url: "https://www.acme.example/gone" }, { fetcher: route({}) }))).toBe("not_found");
    expect(await code(generic.fetchJobs({ url: PAGE }, { fetcher: route({ [PAGE]: htmlRes("no", PAGE, 403) }) }))).toBe("blocked");
    expect(await code(generic.fetchJobs({ url: PAGE }, { fetcher: route({ [PAGE]: htmlRes("busy", PAGE, 429) }) }))).toBe("rate_limited");
    const away = route({ [PAGE]: htmlRes(fixtureText("generic/listing.html"), "https://www.other.example/") });
    expect(await generic.fetchJobs({ url: PAGE }, { fetcher: away }).catch((e) => e)).toMatchObject({ code: "redirected_away", vars: { host: "www.other.example" } });
    const moved = route({ [PAGE]: htmlRes("", "https://acme.wd5.myworkdayjobs.com/External") });
    expect(await generic.fetchJobs({ url: PAGE }, { fetcher: moved }).catch((e) => e)).toMatchObject({ code: "platform_changed", vars: { from: "Careers page", to: "Workday" } });
    // A move to a sibling subdomain of the same registrable domain is fine.
    const sub = route({ [PAGE]: htmlRes(fixtureText("generic/listing.html"), "https://careers.acme.example/") });
    expect(await code(generic.fetchJobs({ url: PAGE }, { fetcher: sub }))).toBe("ok");
    expect(await code(generic.fetchJobs({ url: "http://www.acme.example/careers" }, { fetcher: route({}) }))).toBe("url_blocked");
  });

  it("the registry exposes it, and it never matches a URL pattern", () => {
    expect(adapterFor("GENERIC_HTML")).toBe(generic);
    expect(generic.matchUrl("https://www.acme.example/careers")).toBeNull();
    expect(generic.platformKeyFor("https://www.acme.example/careers")).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("probe on a generic page (never AI)", () => {
  const PAGE = "https://www.acme.example/careers";
  const site = (body, robots = "User-agent: *\nDisallow:\n") => fakeFetcher((url) => (url.endsWith("/robots.txt") ? textRes(robots, 200, {}, url) : htmlRes(body, url)));

  const noBoard = () => fixtureText("generic/listing.html").replace(/<li><a href="https:\/\/boards\.greenhouse\.io[^\n]*\n/, "");

  it("≥ 3 job links → ok GENERIC_HTML with a sha1 key of the canonical URL", async () => {
    const f = site(noBoard());
    const out = await probeSource(`${PAGE}?utm_source=ad`, { fetcher: f });
    expect(out).toMatchObject({ ok: true, platform: "GENERIC_HTML", canonicalUrl: PAGE, platformKey: sha1(PAGE), companyNameGuess: "Careers at Acme Water District", jobCount: 3, complete: true, needsAi: false });
    expect(out.sampleTitles).toEqual(["Senior Software Engineer", "Hydrologist II", "Water Treatment Operator (Hybrid)"]);
    expect(f.calls).toHaveLength(2); // robots + the page; nothing else
  });

  it("a page that links to a supported board's postings still probes as that board (preferred over generic)", async () => {
    const f = fakeFetcher((url) => (url.endsWith("/robots.txt") ? textRes("", 404, {}, url) : url.startsWith(PAGE) ? htmlRes(fixtureText("generic/listing.html"), url) : jsonRes({ jobs: [], meta: { total: 0 } })));
    expect(await probeSource(PAGE, { fetcher: f })).toMatchObject({ ok: true, platform: "GREENHOUSE", platformKey: "acmewater" });
  });

  it("1–2 job links → ok with needsAi (wave 2 reads it); none → not_a_job_board; a shell → needs_browser", async () => {
    expect(await probeSource(PAGE, { fetcher: site(fixtureText("generic/few-links.html")) })).toMatchObject({ ok: true, platform: "GENERIC_HTML", jobCount: 2, needsAi: true });
    _resetRobotsCache();
    expect(await probeSource(PAGE, { fetcher: site(`<p>${"About us. ".repeat(50)}</p>`) })).toMatchObject({ ok: false, errorCode: "not_a_job_board" });
    _resetRobotsCache();
    expect(await probeSource(PAGE, { fetcher: site(fixtureText("generic/shell.html")) })).toMatchObject({ ok: false, errorCode: "needs_browser" });
  });

  it("robots.txt is checked before the page fetch; a disallow is blocked with plain copy", async () => {
    const f = site(fixtureText("generic/listing.html"), "User-agent: *\nDisallow: /careers\n");
    expect(await probeSource(PAGE, { fetcher: f })).toMatchObject({ ok: false, errorCode: "blocked", message: "The site blocked our check." });
    expect(f.calls.map((c) => c.url)).toEqual(["https://www.acme.example/robots.txt"]);
  });
});
