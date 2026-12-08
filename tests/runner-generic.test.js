// Backend-Sources review R4 (runner.js, phase 2): a generic page's content hash is saved only after
// an OK result (R4a), and a generic page's 404 is not re-probed into "redirected away" (R4b).
// The adapter is stubbed so this tests the runner, not the HTML extraction.
import { beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ fetchJobs: null }));
vi.mock("#lib/sources/adapters/index.js", async (orig) => {
  const real = await orig();
  return { ...real, adapterFor: (platform) => (platform === "GENERIC_HTML" ? { fetchJobs: (...a) => stub.fetchJobs(...a) } : real.adapterFor(platform)) };
});

import { checkSource } from "#lib/sources/runner.js";
import { SourceError } from "#lib/sources/errors.js";
import { makeSource, prisma, resetDb } from "./support/db.js";

const job = (id) => ({ externalId: `e${id}`, title: `Software Engineer ${id}`, url: `https://careers.example.org/jobs/${id}`, locationText: null, descriptionText: null, workplace: null });

function genericSource(extra = {}) {
  return makeSource({ platform: "GENERIC_HTML", platformKey: `careers.example.org/${Math.random().toString(36).slice(2)}`, url: "https://careers.example.org/jobs", ...extra });
}

beforeEach(async () => {
  await resetDb();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("R4a lastContentHash is written on OK results only", () => {
  it("an OK check saves the page's content hash", async () => {
    const { source } = await genericSource();
    stub.fetchJobs = async () => ({ jobs: [job(1), job(2), job(3)], complete: true, contentHash: "hash-ok" });
    const r = await checkSource(source.id, { fetcher: vi.fn() });
    expect(r.outcome).toBe("OK");
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).lastContentHash).toBe("hash-ok");
  });

  it("a failed or suspicious check leaves the previous hash alone", async () => {
    const { source } = await genericSource({ lastContentHash: "hash-before", lastJobCount: 40 });
    stub.fetchJobs = async () => { throw new SourceError("ai_unavailable", { detail: "needs_ai_extraction" }); };
    expect((await checkSource(source.id, { fetcher: vi.fn() })).outcome).toBe("FAILED");
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).lastContentHash).toBe("hash-before");

    stub.fetchJobs = async () => ({ jobs: [job(1)], complete: true, contentHash: "hash-drop" }); // 40 → 1: a suspicious drop
    expect((await checkSource(source.id, { fetcher: vi.fn() })).outcome).toBe("SUSPICIOUS");
    expect((await prisma.companySource.findUnique({ where: { id: source.id } })).lastContentHash).toBe("hash-before");
  });
});

describe("R4b a generic page's 404 is not re-probed", () => {
  it("stays not_found, without fetching the page again", async () => {
    const { source } = await genericSource();
    stub.fetchJobs = async () => { throw new SourceError("not_found", { httpStatus: 404 }); };
    // A re-probe would land on the page's own host, which no PLATFORM_HOSTS entry lists.
    const fetcher = vi.fn(async (url) => ({ status: 200, url, headers: { "content-type": "text/html" }, text: "<html></html>" }));
    const r = await checkSource(source.id, { fetcher });
    expect(r).toMatchObject({ outcome: "FAILED", errorCode: "not_found" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
