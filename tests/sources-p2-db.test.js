// Phase 2 wave 1 (Backend-Sources) on the real test DB: a generic page that needs AI fails its
// check with ai_unavailable and never touches postings (V1-24), and the $0 generic-page limit (SEC-P2-5).
import { beforeEach, describe, expect, it } from "vitest";
import { checkSource } from "#lib/sources/runner.js";
import { _resetRobotsCache } from "#lib/sources/robots.js";
import { assertGenericWatchRoom, GENERIC_MAX_WATCHES_FREE } from "#lib/sources/adapters/generic.js";
import { makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";
import { fakeFetcher, fixtureText, textRes } from "./support/source-fixtures.js";

const PAGE = "https://www.acme.example/careers";
const site = (html) => fakeFetcher((url) => (url.endsWith("/robots.txt") ? textRes("", 404, {}, url) : { status: 200, url, headers: { "content-type": "text/html" }, text: html }));
let n = 0;
const genericSource = (extra = {}) => {
  n += 1;
  return makeSource({ platform: "GENERIC_HTML", platformKey: `${"a".repeat(38)}${String(n).padStart(2, "0")}`, url: n === 1 ? PAGE : `${PAGE}/${n}`, ...extra });
};

beforeEach(async () => {
  await resetDb();
  _resetRobotsCache();
});

describe("a generic page's check (V1-24)", () => {
  it("≥ 3 job links → OK with postings keyed by sha1(canonical URL)", async () => {
    const { source } = await genericSource({ status: "PENDING" });
    const r = await checkSource(source.id, { fetcher: site(fixtureText("generic/listing.html")) });
    expect(r).toMatchObject({ outcome: "OK", newCount: 4, complete: true });
    const rows = await prisma.jobPosting.findMany({ where: { sourceId: source.id } });
    expect(rows.every((p) => /^[0-9a-f]{40}$/.test(p.externalId))).toBe(true);
  });

  it("fewer than 3 job links → FAILED ai_unavailable (retryable, muted), never OK; postings untouched", async () => {
    const { source } = await genericSource({ status: "OK", lastJobCount: 4 });
    await checkSource(source.id, { fetcher: site(fixtureText("generic/listing.html")) });
    _resetRobotsCache();
    const before = await prisma.jobPosting.count({ where: { sourceId: source.id, closedAt: null } });
    expect(before).toBe(4);

    const deferred = await checkSource(source.id, { finalAttempt: false, fetcher: site(fixtureText("generic/few-links.html")) });
    expect(deferred).toMatchObject({ outcome: "FAILED", errorCode: "ai_unavailable", deferred: true, retryable: true });

    _resetRobotsCache();
    const r = await checkSource(source.id, { fetcher: site(fixtureText("generic/few-links.html")) });
    expect(r).toMatchObject({ outcome: "FAILED", errorCode: "ai_unavailable", retryable: true, newCount: 0, closedCount: 0 });
    expect(await prisma.jobPosting.count({ where: { sourceId: source.id, closedAt: null } })).toBe(4);
    const s = await prisma.companySource.findUnique({ where: { id: source.id } });
    expect(s).toMatchObject({ lastErrorCode: "ai_unavailable", status: "OK", lastJobCount: 4 });
  });
});

describe("the $0-account generic-page limit (SEC-P2-5 (6))", () => {
  it(`allows ${GENERIC_MAX_WATCHES_FREE} visible generic watches at $0, then refuses; budget > 0, hidden and other platforms don't count`, async () => {
    const user = await makeUser();
    const sources = [];
    for (let i = 0; i < GENERIC_MAX_WATCHES_FREE; i++) {
      await assertGenericWatchRoom(prisma, { userId: user.id, budgetCents: 0 });
      const { source } = await genericSource();
      await watch(user, source);
      sources.push(source);
    }
    const { source: board } = await makeSource();
    await watch(user, board);
    const err = await assertGenericWatchRoom(prisma, { userId: user.id, budgetCents: 0 }).catch((e) => e);
    expect(err).toMatchObject({ status: 409, code: "source_limit", extra: { limit: "generic_html" } });
    expect(err.message).toBe("You can watch up to 5 careers pages that aren't on a job platform. Remove one to add another.");
    await expect(assertGenericWatchRoom(prisma, { userId: user.id, budgetCents: 200 })).resolves.toBeUndefined();
    await expect(assertGenericWatchRoom(prisma, { userId: user.id, budgetCents: 0, exceptSourceId: sources[0].id })).resolves.toBeUndefined();
    await prisma.sourceWatch.update({ where: { userId_sourceId: { userId: user.id, sourceId: sources[1].id } }, data: { hidden: true } });
    await expect(assertGenericWatchRoom(prisma, { userId: user.id, budgetCents: 0 })).resolves.toBeUndefined();
  });
});
