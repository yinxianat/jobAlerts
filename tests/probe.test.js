import { beforeEach, describe, expect, it } from "vitest";
import { probeSource } from "#lib/sources/probe.js";
import { SourceError } from "#lib/sources/errors.js";
import { _resetRobotsCache } from "#lib/sources/robots.js";
import { fakeFetcher, fixtureText, jsonRes, textRes } from "./support/source-fixtures.js";

const html = (body, url = "https://acme.example/careers", status = 200) => ({ status, url, headers: { "content-type": "text/html" }, text: body });

describe("probeSource detection matrix (plan §8.2, Brief v1 change 31)", () => {
  beforeEach(() => _resetRobotsCache());
  it("URL pattern → adapter first page only, no page fetch", async () => {
    const f = fakeFetcher(() => jsonRes(fixtureText("greenhouse/jobs.json")));
    const out = await probeSource("https://boards.greenhouse.io/airbnb", { fetcher: f });
    expect(out).toMatchObject({ ok: true, platform: "GREENHOUSE", platformKey: "airbnb", canonicalUrl: "https://job-boards.greenhouse.io/airbnb", companyNameGuess: "Airbnb", jobCount: 3 });
    expect(out.sampleTitles).toHaveLength(3);
    expect(f.calls).toHaveLength(1);
  });

  it("Lever probe fetches only the first page", async () => {
    const page = JSON.parse(fixtureText("lever/page.json"));
    const full = Array.from({ length: 100 }, (_, i) => ({ ...page[0], id: `x${i}` }));
    const f = fakeFetcher(() => jsonRes(full));
    const out = await probeSource("https://jobs.lever.co/palantir", { fetcher: f });
    expect(f.calls).toHaveLength(1);
    expect(out).toMatchObject({ ok: true, platform: "LEVER", jobCount: 100, complete: false });
  });

  it("SmartRecruiters uses totalFound for the count", async () => {
    const f = fakeFetcher(() => jsonRes(fixtureText("smartrecruiters/page.json")));
    expect(await probeSource("https://jobs.smartrecruiters.com/Ubisoft2", { fetcher: f })).toMatchObject({ ok: true, jobCount: 223, companyNameGuess: "Ubisoft" });
  });

  it('SmartRecruiters 200 + empty → not_found_or_empty with "Add anyway" and the candidate', async () => {
    const f = fakeFetcher(() => jsonRes(fixtureText("smartrecruiters/empty.json")));
    const out = await probeSource("https://jobs.smartrecruiters.com/nonexistent-zzzq", { fetcher: f });
    expect(out).toMatchObject({ ok: false, errorCode: "not_found_or_empty", actions: ["add_anyway"], candidate: { platform: "SMARTRECRUITERS", platformKey: "nonexistent-zzzq", jobCount: 0 } });
    expect(out.message).toBe('We found no open roles for "nonexistent-zzzq". Check the company name in the link.');
  });

  it("other platforms with 0 jobs are still addable (ok:true, jobCount 0)", async () => {
    const f = fakeFetcher(() => jsonRes({ jobs: [], meta: { total: 0 } }));
    expect(await probeSource("https://boards.greenhouse.io/quiet", { fetcher: f })).toMatchObject({ ok: true, jobCount: 0 });
  });

  it("a careers page that embeds a Greenhouse board", async () => {
    const f = fakeFetcher((url) =>
      url.startsWith("https://acme.example") ? html('<html><title>Acme</title><script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script></html>') : jsonRes({ jobs: [], meta: { total: 0 } })
    );
    const out = await probeSource("https://acme.example/careers", { fetcher: f });
    expect(out).toMatchObject({ ok: true, platform: "GREENHOUSE", platformKey: "acme" });
    // robots.txt (V1-24: before the first fetch of a page that may be generic), the page, the board
    expect(f.calls.map((c) => c.url)).toEqual(["https://acme.example/robots.txt", "https://acme.example/careers", expect.stringContaining("boards-api.greenhouse.io")]);
  });

  it("a careers page that links to a Lever board; a redirect to a board", async () => {
    const f = fakeFetcher((url) => (url.startsWith("https://acme.example") ? html('<a href="https://jobs.lever.co/acme">Jobs</a>') : jsonRes([])));
    expect(await probeSource("https://acme.example/careers", { fetcher: f })).toMatchObject({ ok: true, platform: "LEVER", platformKey: "acme" });
    const g = fakeFetcher((url) => (url.startsWith("https://acme.example") ? html("<p>x</p>", "https://jobs.ashbyhq.com/acme") : jsonRes({ jobs: [] })));
    expect(await probeSource("https://acme.example/jobs", { fetcher: g })).toMatchObject({ ok: true, platform: "ASHBY", platformKey: "acme" });
  });

  it("phase-2 platforms → unsupported_platform (URL or embedded)", async () => {
    expect(await probeSource("https://acme.wd5.myworkdayjobs.com/External", { fetcher: fakeFetcher(() => html("")) })).toMatchObject({ ok: false, errorCode: "unsupported_platform", message: "This page uses Workday, which CareerPlans can't read yet." });
    const f = fakeFetcher(() => html('<iframe src="https://acme.wd1.myworkdayjobs.com/External"></iframe>'));
    expect(await probeSource("https://acme.example/careers", { fetcher: f })).toMatchObject({ ok: false, errorCode: "unsupported_platform", message: "This page uses Workday, which CareerPlans can't read yet." });
  });

  it("no board → not_a_job_board (E6 copy); a JS shell → needs_browser", async () => {
    const plain = await probeSource("https://acme.example/about", { fetcher: fakeFetcher(() => html(`<p>${"About us. ".repeat(50)}</p>`)) });
    expect(plain).toMatchObject({ ok: false, errorCode: "not_a_job_board", message: "We couldn't find job listings on that page. Try the page that lists open roles (often /careers or /jobs)." });
    const shell = await probeSource("https://acme.example/careers", { fetcher: fakeFetcher(() => html('<div id="root"></div><script src="/app.js"></script>')) });
    expect(shell).toMatchObject({ ok: false, errorCode: "needs_browser" });
  });

  it("SSRF-blocked → url_blocked (E7 copy); garbage input", async () => {
    const f = fakeFetcher(() => new SourceError("url_blocked"));
    expect(await probeSource("http://10.0.0.1/careers", { fetcher: f })).toMatchObject({ ok: false, errorCode: "url_blocked", message: "That address can't be checked. Use a public https:// link." });
    expect(await probeSource("", { fetcher: f })).toMatchObject({ ok: false, errorCode: "url_blocked" });
    expect(await probeSource("not a url", { fetcher: f })).toMatchObject({ ok: false, errorCode: "url_blocked" });
    expect(await probeSource(`https://x.example/${"a".repeat(2100)}`, { fetcher: f })).toMatchObject({ ok: false, errorCode: "url_blocked" });
  });

  it("board 404, page 404, page 403, timeout", async () => {
    expect(await probeSource("https://jobs.ashbyhq.com/nope", { fetcher: fakeFetcher(() => textRes("Not Found", 404)) })).toMatchObject({ ok: false, errorCode: "not_found" });
    expect(await probeSource("https://acme.example/careers", { fetcher: fakeFetcher(() => html("", undefined, 404)) })).toMatchObject({ ok: false, errorCode: "not_found" });
    expect(await probeSource("https://acme.example/careers", { fetcher: fakeFetcher(() => html("", undefined, 403)) })).toMatchObject({ ok: false, errorCode: "blocked" });
    expect(await probeSource("https://acme.example/careers", { fetcher: fakeFetcher(() => new SourceError("timeout")) })).toMatchObject({ ok: false, errorCode: "timeout" });
  });

  it("USAJOBS: validates the agency code against the codelist first", async () => {
    process.env.USAJOBS_API_KEY = ["k", "1"].join("");
    process.env.USAJOBS_USER_AGENT_EMAIL = "owner@example.test";
    const f = fakeFetcher((url) => (url.includes("codelist") ? jsonRes(fixtureText("usajobs/codelist.json")) : jsonRes(fixtureText("usajobs/search.json"))));
    expect(await probeSource("https://www.usajobs.gov/search/results/?a=AF00", { fetcher: f })).toMatchObject({ ok: true, platform: "USAJOBS", platformKey: "AF00", companyNameGuess: "Department of the Air Force Headquarters", jobCount: 2 });
    const unknown = fakeFetcher(() => jsonRes(fixtureText("usajobs/codelist.json")));
    expect(await probeSource("ZZ99", { fetcher: unknown })).toMatchObject({ ok: false, errorCode: "not_found" });
    expect(unknown.calls).toHaveLength(1);
    process.env.USAJOBS_API_KEY = "";
  });
});
