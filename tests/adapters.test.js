import { describe, expect, it } from "vitest";
import * as greenhouse from "#lib/sources/adapters/greenhouse.js";
import * as lever from "#lib/sources/adapters/lever.js";
import * as ashby from "#lib/sources/adapters/ashby.js";
import * as smartrecruiters from "#lib/sources/adapters/smartrecruiters.js";
import * as usajobs from "#lib/sources/adapters/usajobs.js";
import { ADAPTERS, detectFromUrl, detectUnsupported } from "#lib/sources/adapters/index.js";
import { assertOkStatus, PLATFORM_KEY_PATTERN } from "#lib/sources/adapters/common.js";
import { SourceError, SOURCE_ERRORS } from "#lib/sources/errors.js";
import { fakeFetcher, fixtureJson, fixtureText, jsonRes, textRes } from "./support/source-fixtures.js";

const code = async (p) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof SourceError ? e.code : `other:${e.message}`;
  }
};

const ERROR_CASES = (adapter, key = "acme") => {
  it("maps 404 to not_found before parsing", async () => {
    const f = fakeFetcher(() => textRes("Not Found", 404));
    expect(await code(adapter.fetchJobs({ platformKey: key }, { fetcher: f }))).toBe("not_found");
  });
  it("maps 429 to rate_limited (retryable) with Retry-After", async () => {
    const f = fakeFetcher(() => jsonRes({}, 429, { "retry-after": "30" }));
    const err = await adapter.fetchJobs({ platformKey: key }, { fetcher: f }).catch((e) => e);
    expect(err).toMatchObject({ code: "rate_limited", retryable: true, retryAfter: 30, httpStatus: 429 });
  });
  it("maps 5xx to server_error and 403 to blocked", async () => {
    expect(await code(adapter.fetchJobs({ platformKey: key }, { fetcher: fakeFetcher(() => textRes("x", 503)) }))).toBe("server_error");
    expect(await code(adapter.fetchJobs({ platformKey: key }, { fetcher: fakeFetcher(() => textRes("x", 403)) }))).toBe("blocked");
  });
  it("maps malformed JSON and a wrong shape to parse_error", async () => {
    expect(await code(adapter.fetchJobs({ platformKey: key }, { fetcher: fakeFetcher(() => jsonRes("{not json")) }))).toBe("parse_error");
    expect(await code(adapter.fetchJobs({ platformKey: key }, { fetcher: fakeFetcher(() => jsonRes({ unexpected: true })) }))).toBe("parse_error");
  });
  it("refuses a platformKey that could leave the API path, without fetching", async () => {
    const f = fakeFetcher(() => jsonRes({}));
    for (const bad of ["../admin", "a/b", "a?b", "a#b", "..", "", "x".repeat(101)]) {
      expect(await code(adapter.fetchJobs({ platformKey: bad }, { fetcher: f }))).toBe("not_found");
    }
    expect(f.calls).toHaveLength(0);
  });
};

describe("common", () => {
  it("platformKey pattern (Brief v1 change 21)", () => {
    expect(PLATFORM_KEY_PATTERN.test("Ubisoft2")).toBe(true);
    expect(PLATFORM_KEY_PATTERN.test("a b")).toBe(false);
  });
  it("every code an adapter can throw is in the catalogue", () => {
    for (const s of [400, 401, 403, 404, 410, 418, 429, 500, 503]) {
      try {
        assertOkStatus({ status: s, headers: {} });
      } catch (e) {
        expect(SOURCE_ERRORS[e.code], `status ${s} → ${e.code}`).toBeDefined();
      }
    }
  });
});

describe("Greenhouse", () => {
  process.env.USAJOBS_API_KEY ??= "";
  it("matchUrl: boards., job-boards., embed and API hosts", () => {
    expect(greenhouse.matchUrl("https://boards.greenhouse.io/airbnb")).toEqual({ platformKey: "airbnb" });
    expect(greenhouse.matchUrl("https://job-boards.greenhouse.io/airbnb/jobs/123")).toEqual({ platformKey: "airbnb" });
    expect(greenhouse.matchUrl("https://boards.greenhouse.io/embed/job_board?for=acme")).toEqual({ platformKey: "acme" });
    expect(greenhouse.matchUrl("https://boards-api.greenhouse.io/v1/boards/acme/jobs")).toEqual({ platformKey: "acme" });
    expect(greenhouse.matchUrl("https://greenhouse.io/acme")).toBeNull();
    expect(greenhouse.matchUrl("https://boards.greenhouse.io/")).toBeNull();
  });

  it("normal: decodes entities then strips tags; keeps https custom-domain URLs", async () => {
    const f = fakeFetcher(() => jsonRes(fixtureText("greenhouse/jobs.json")));
    const out = await greenhouse.fetchJobs({ platformKey: "airbnb" }, { fetcher: f });
    expect(f.calls[0].url).toBe("https://boards-api.greenhouse.io/v1/boards/airbnb/jobs?content=true");
    expect(f.calls[0].opts.accept).toBe("json");
    expect(out.complete).toBe(true);
    expect(out.jobs).toHaveLength(3);
    expect(out.companyName).toBe("Airbnb");
    const j = out.jobs[0];
    expect(j.url).toMatch(/^https:\/\/careers\.airbnb\.com\/positions\//);
    expect(j.descriptionText).not.toMatch(/&lt;|<div|&quot;/);
    expect(j.descriptionText.length).toBeGreaterThan(50);
    expect(j.locationText).toBe("Barcelona, Spain");
    expect(j.postedAt).toBeInstanceOf(Date);
  });

  it("builds the platform URL when absolute_url is not https", async () => {
    const body = fixtureJson("greenhouse/jobs.json");
    body.jobs[0].absolute_url = "javascript:alert(1)";
    body.jobs[1].absolute_url = "http://insecure.example/x";
    const out = await greenhouse.fetchJobs({ platformKey: "airbnb" }, { fetcher: fakeFetcher(() => jsonRes(body)) });
    expect(out.jobs[0].url).toBe(`https://job-boards.greenhouse.io/airbnb/jobs/${body.jobs[0].id}`);
    expect(out.jobs[1].url).toBe(`https://job-boards.greenhouse.io/airbnb/jobs/${body.jobs[1].id}`);
  });

  it("empty board is a complete empty result", async () => {
    const out = await greenhouse.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => jsonRes({ jobs: [], meta: { total: 0 } })) });
    expect(out).toMatchObject({ jobs: [], complete: true, totalCount: 0 });
  });

  it("recorded 404 body", async () => {
    expect(await code(greenhouse.fetchJobs({ platformKey: "nope" }, { fetcher: fakeFetcher(() => jsonRes(fixtureText("greenhouse/404.json"), 404)) }))).toBe("not_found");
  });
  ERROR_CASES(greenhouse);
});

describe("Lever", () => {
  const page = fixtureJson("lever/page.json");
  const many = (n, offset = 0) => Array.from({ length: n }, (_, i) => ({ ...page[0], id: `id-${offset + i}` }));

  it("matchUrl: US and EU hosts", () => {
    expect(lever.matchUrl("https://jobs.lever.co/palantir")).toEqual({ platformKey: "palantir" });
    expect(lever.matchUrl("https://jobs.eu.lever.co/acme/123")).toEqual({ platformKey: "acme" });
    expect(lever.matchUrl("https://api.lever.co/v0/postings/acme?mode=json")).toEqual({ platformKey: "acme" });
    expect(lever.canonicalUrl("acme", "https://jobs.eu.lever.co/acme")).toBe("https://jobs.eu.lever.co/acme");
  });

  it("normal: maps fields from a recorded page", async () => {
    const out = await lever.fetchJobs({ platformKey: "palantir" }, { fetcher: fakeFetcher(() => jsonRes(page)) });
    expect(out.complete).toBe(true);
    expect(out.jobs).toHaveLength(page.length);
    const j = out.jobs[0];
    expect(j.url).toBe(page[0].hostedUrl);
    expect(j.workplace).toBe("HYBRID");
    expect(j.locationText).toBe("Singapore, Singapore");
    expect(j.postedAt).toBeInstanceOf(Date);
  });

  it("pages with limit=100 until a short page", async () => {
    const f = fakeFetcher((url) => {
      const skip = Number(new URL(url).searchParams.get("skip"));
      return jsonRes(skip === 0 ? many(100) : skip === 100 ? many(100, 100) : many(7, 200));
    });
    const out = await lever.fetchJobs({ platformKey: "acme" }, { fetcher: f });
    expect(f.calls.map((c) => new URL(c.url).searchParams.get("skip"))).toEqual(["0", "100", "200"]);
    expect(new URL(f.calls[0].url).searchParams.get("limit")).toBe("100");
    expect(out.jobs).toHaveLength(207);
    expect(out.complete).toBe(true);
  });

  it("uses the EU API host for an EU board", async () => {
    const f = fakeFetcher(() => jsonRes([]));
    await lever.fetchJobs({ platformKey: "acme", url: "https://jobs.eu.lever.co/acme" }, { fetcher: f });
    expect(f.calls[0].url).toMatch(/^https:\/\/api\.eu\.lever\.co\/v0\/postings\/acme\?/);
  });

  it("stops at the page budget with complete:false", async () => {
    const f = fakeFetcher((url) => jsonRes(many(100, Number(new URL(url).searchParams.get("skip")))));
    const out = await lever.fetchJobs({ platformKey: "acme" }, { fetcher: f, pageBudget: 3 });
    expect(f.calls).toHaveLength(3);
    expect(out.complete).toBe(false);
    expect(out.jobs).toHaveLength(300);
  });

  it("empty array is complete; {ok:false} is not_found", async () => {
    expect(await lever.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => jsonRes([])) })).toMatchObject({ jobs: [], complete: true });
    expect(await code(lever.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => jsonRes(fixtureText("lever/404.json"), 404)) }))).toBe("not_found");
    expect(await code(lever.fetchJobs({ platformKey: "acme" }, { fetcher: fakeFetcher(() => jsonRes({ ok: false })) }))).toBe("not_found");
  });
  ERROR_CASES(lever);
});

describe("Ashby", () => {
  const board = fixtureJson("ashby/board.json");

  it("matchUrl", () => {
    expect(ashby.matchUrl("https://jobs.ashbyhq.com/ramp")).toEqual({ platformKey: "ramp" });
    expect(ashby.matchUrl("https://api.ashbyhq.com/posting-api/job-board/ramp")).toEqual({ platformKey: "ramp" });
  });

  it("normal: compensation, workplace, plain description", async () => {
    const out = await ashby.fetchJobs({ platformKey: "ramp" }, { fetcher: fakeFetcher(() => jsonRes(board)) });
    expect(out.complete).toBe(true);
    const j = out.jobs[0];
    expect(j.url).toBe(board.jobs[0].jobUrl);
    expect(j.workplace).toBe("HYBRID");
    expect(j.salaryMin).toBeGreaterThan(100000);
    expect(j.salaryPeriod).toBe("YEAR");
    expect(j.descriptionText.length).toBeGreaterThan(20);
  });

  it("drops jobs with isListed:false", async () => {
    const body = { ...board, jobs: [...board.jobs, { ...board.jobs[0], id: "hidden-1", isListed: false }] };
    const out = await ashby.fetchJobs({ platformKey: "ramp" }, { fetcher: fakeFetcher(() => jsonRes(body)) });
    expect(out.jobs.map((j) => j.externalId)).not.toContain("hidden-1");
  });

  it("its plain-text 404 is not_found, not parse_error", async () => {
    const f = fakeFetcher(() => textRes(fixtureText("ashby/404.txt"), 404, { "content-type": "text/plain; charset=utf-8" }));
    expect(await code(ashby.fetchJobs({ platformKey: "nope" }, { fetcher: f }))).toBe("not_found");
  });

  it("empty board", async () => {
    expect(await ashby.fetchJobs({ platformKey: "ramp" }, { fetcher: fakeFetcher(() => jsonRes({ apiVersion: "1", jobs: [] })) })).toMatchObject({ jobs: [], complete: true });
  });
  ERROR_CASES(ashby);
});

describe("SmartRecruiters", () => {
  const page = fixtureJson("smartrecruiters/page.json");

  it("matchUrl: jobs., careers. and API hosts", () => {
    expect(smartrecruiters.matchUrl("https://jobs.smartrecruiters.com/Ubisoft2")).toEqual({ platformKey: "Ubisoft2" });
    expect(smartrecruiters.matchUrl("https://careers.smartrecruiters.com/BoschGroup")).toEqual({ platformKey: "BoschGroup" });
    expect(smartrecruiters.matchUrl("https://api.smartrecruiters.com/v1/companies/x/postings")).toEqual({ platformKey: "x" });
  });

  it("normal: builds the public posting URL, description null", async () => {
    const out = await smartrecruiters.fetchJobs({ platformKey: "Ubisoft2" }, { fetcher: fakeFetcher(() => jsonRes({ ...page, totalFound: page.content.length })) });
    const j = out.jobs[0];
    expect(j.url).toBe(`https://jobs.smartrecruiters.com/Ubisoft2/${page.content[0].id}`);
    expect(j.descriptionText).toBeNull();
    expect(j.locationText).toBe("Quebec city, QUEBEC, Canada");
    expect(out.companyName).toBe("Ubisoft");
    expect(out.complete).toBe(true);
  });

  it("pages with limit=100&offset=n until totalFound", async () => {
    const item = page.content[0];
    const f = fakeFetcher((url) => {
      const offset = Number(new URL(url).searchParams.get("offset"));
      const n = offset < 200 ? 100 : 50;
      return jsonRes({ offset, limit: 100, totalFound: 250, content: Array.from({ length: n }, (_, i) => ({ ...item, id: String(offset + i) })) });
    });
    const out = await smartrecruiters.fetchJobs({ platformKey: "acme" }, { fetcher: f });
    expect(f.calls.map((c) => new URL(c.url).searchParams.get("offset"))).toEqual(["0", "100", "200"]);
    expect(out.jobs).toHaveLength(250);
    expect(out.complete).toBe(true);
    expect(out.totalCount).toBe(250);
  });

  it("first page only reports totalFound as the count and complete:false", async () => {
    const out = await smartrecruiters.fetchJobs({ platformKey: "Ubisoft2" }, { fetcher: fakeFetcher(() => jsonRes(page)), firstPageOnly: true });
    expect(out.totalCount).toBe(223);
    expect(out.complete).toBe(false);
  });

  it("200 + empty list (an unknown company looks like this) is a complete empty result", async () => {
    const out = await smartrecruiters.fetchJobs({ platformKey: "nonexistent" }, { fetcher: fakeFetcher(() => jsonRes(fixtureText("smartrecruiters/empty.json"))) });
    expect(out).toMatchObject({ jobs: [], complete: true, totalCount: 0 });
  });
  ERROR_CASES(smartrecruiters);
});

describe("USAJOBS (search shape unverified: vendor docs)", () => {
  const withEnv = async (fn) => {
    const saved = { k: process.env.USAJOBS_API_KEY, e: process.env.USAJOBS_USER_AGENT_EMAIL };
    process.env.USAJOBS_API_KEY = ["test", "key", "value"].join("-");
    process.env.USAJOBS_USER_AGENT_EMAIL = "owner@example.test";
    try {
      return await fn();
    } finally {
      process.env.USAJOBS_API_KEY = saved.k ?? "";
      process.env.USAJOBS_USER_AGENT_EMAIL = saved.e ?? "";
    }
  };
  const search = fixtureJson("usajobs/search.json");

  it("matchUrl: search URL, API URL, bare code", () => {
    expect(usajobs.matchUrl("https://www.usajobs.gov/search/results/?a=AF00")).toEqual({ platformKey: "AF00" });
    expect(usajobs.matchUrl("https://www.usajobs.gov/Search/Results?A=he38&k=x")).toEqual({ platformKey: "HE38" });
    expect(usajobs.matchUrl("AF00")).toEqual({ platformKey: "AF00" });
    expect(usajobs.matchUrl("acme")).toBeNull();
    expect(usajobs.matchUrl("https://www.usajobs.gov/")).toBeNull();
  });

  it("sends the key and email headers to data.usajobs.gov only", async () => {
    await withEnv(async () => {
      const f = fakeFetcher(() => jsonRes(search));
      const out = await usajobs.fetchJobs({ platformKey: "AF00" }, { fetcher: f });
      expect(new URL(f.calls[0].url).host).toBe("data.usajobs.gov");
      expect(f.calls[0].opts.headers).toMatchObject({ "User-Agent": "owner@example.test" });
      expect(f.calls[0].opts.headers["Authorization-Key"]).toBeTruthy();
      expect(out.jobs).toHaveLength(2);
      expect(out.jobs[0]).toMatchObject({ salaryMin: 117962, salaryMax: 153354, salaryPeriod: "YEAR" });
      expect(out.jobs[1].workplace).toBe("REMOTE");
      expect(out.complete).toBe(true);
    });
  });

  it("without the key is not_configured and never fetches", async () => {
    const saved = process.env.USAJOBS_API_KEY;
    process.env.USAJOBS_API_KEY = "";
    const f = fakeFetcher(() => jsonRes(search));
    expect(await code(usajobs.fetchJobs({ platformKey: "AF00" }, { fetcher: f }))).toBe("not_configured");
    expect(f.calls).toHaveLength(0);
    process.env.USAJOBS_API_KEY = saved ?? "";
  });

  it("401 with a key is not_configured (operator problem); shape errors are parse_error", async () => {
    await withEnv(async () => {
      expect(await code(usajobs.fetchJobs({ platformKey: "AF00" }, { fetcher: fakeFetcher(() => jsonRes(fixtureText("usajobs/401.json"), 401)) }))).toBe("not_configured");
      expect(await code(usajobs.fetchJobs({ platformKey: "AF00" }, { fetcher: fakeFetcher(() => jsonRes({ nope: 1 })) }))).toBe("parse_error");
      expect(await code(usajobs.fetchJobs({ platformKey: "AF00" }, { fetcher: fakeFetcher(() => jsonRes({}, 429)) }))).toBe("rate_limited");
    });
  });

  it("codelist lookup: known, unknown, disabled", async () => {
    const f = fakeFetcher(() => jsonRes(fixtureText("usajobs/codelist.json")));
    expect(await usajobs.lookupAgency("AF00", { fetcher: f })).toEqual({ code: "AF00", name: "Department of the Air Force Headquarters" });
    expect(await usajobs.lookupAgency("ZZ99", { fetcher: f })).toBeNull();
  });
});

describe("registry", () => {
  it("every adapter exports the contract", () => {
    for (const [platform, a] of Object.entries(ADAPTERS)) {
      expect(a.platform).toBe(platform);
      expect(typeof a.matchUrl).toBe("function");
      expect(typeof a.fetchJobs).toBe("function");
      expect(typeof a.canonicalUrl).toBe("function");
    }
  });
  it("detects by URL pattern; Workday is recognised but unsupported (V1-21); Workable and NEOGOV are supported", () => {
    expect(detectFromUrl("https://boards.greenhouse.io/airbnb")).toEqual({ platform: "GREENHOUSE", platformKey: "airbnb", canonicalUrl: "https://job-boards.greenhouse.io/airbnb" });
    expect(detectFromUrl("https://example.com/careers")).toBeNull();
    expect(detectUnsupported("https://acme.wd5.myworkdayjobs.com/en-US/External")).toBe("WORKDAY");
    expect(detectUnsupported("https://acme.myworkdaysite.com/recruiting/acme/External")).toBe("WORKDAY");
    expect(detectUnsupported("https://apply.workable.com/acme/")).toBeNull();
    expect(detectFromUrl("https://apply.workable.com/acme/")).toEqual({ platform: "WORKABLE", platformKey: "acme", canonicalUrl: "https://apply.workable.com/acme/" });
    expect(detectFromUrl("https://www.governmentjobs.com/careers/sacramento")).toEqual({ platform: "NEOGOV", platformKey: "sacramento", canonicalUrl: "https://www.governmentjobs.com/careers/sacramento" });
  });
});

describe("adapters stop paging before the item's deadline (R2-25, ENG-R1-8)", () => {
  const leverPage = (n, from) => Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, text: `Engineer ${from + i}`, hostedUrl: `https://jobs.lever.co/acme/p${from + i}`, categories: { location: "Remote" }, createdAt: 1700000000000 }));
  it("Lever returns complete:false after the first page when the next one wouldn't fit", async () => {
    const fetcher = fakeFetcher((url) => jsonRes(leverPage(100, Number(new URL(url).searchParams.get("skip")))));
    const out = await lever.fetchJobs({ platformKey: "acme", url: "https://jobs.lever.co/acme" }, { fetcher, deadlineAt: Date.now() + 5_000 });
    expect(fetcher.calls).toHaveLength(1);
    expect(out.complete).toBe(false);
    expect(out.jobs).toHaveLength(100);
  });
  it("with time left it keeps paging to the end", async () => {
    const fetcher = fakeFetcher((url) => {
      const skip = Number(new URL(url).searchParams.get("skip"));
      return jsonRes(leverPage(skip === 0 ? 100 : 3, skip));
    });
    const out = await lever.fetchJobs({ platformKey: "acme", url: "https://jobs.lever.co/acme" }, { fetcher, deadlineAt: Date.now() + 60_000 });
    expect(out.complete).toBe(true);
    expect(out.jobs).toHaveLength(103);
  });
});
