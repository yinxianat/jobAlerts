// R3-5 (SEC-R2-3): the 10-sources-per-company-per-user cap holds in every path that makes a
// SourceWatch visible (add company, add page, replace, re-add), and under concurrency.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCompany, addCompanySource } from "#lib/companies/service.js";
import { assertSourceRoom, replaceSource } from "#lib/sources/watch.js";
import { MAX_SOURCES_PER_COMPANY } from "#lib/limits.js";
import { makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

let n = 0;
async function pageOf(companyId) {
  n += 1;
  const key = `cap${n}${Date.now().toString(36)}`;
  return prisma.companySource.create({ data: { companyId, platform: "GREENHOUSE", platformKey: key, url: `https://job-boards.greenhouse.io/${key}`, status: "OK" } });
}

async function probeFor(user, source) {
  return prisma.workItem.create({
    data: { type: "source.probe", payload: { url: source.url }, status: "DONE", requestedById: user.id, resultJson: { ok: true, platform: source.platform, platformKey: source.platformKey, canonicalUrl: source.url, companyNameGuess: "Acme", jobCount: 1 } },
  });
}

const visible = (user, companyId) => prisma.sourceWatch.count({ where: { userId: user.id, hidden: false, source: { companyId } } });

/** A user watching `count` pages of one company. */
async function atPages(count) {
  const u = await makeUser();
  const { source, company } = await makeSource();
  await watch(u, source);
  for (let i = 1; i < count; i += 1) await watch(u, await pageOf(company.id));
  expect(await visible(u, company.id)).toBe(count);
  return { u, company, first: source };
}

describe("R3-5 the per-company source cap everywhere (SEC-R2-3)", () => {
  it("re-adding a hidden page through POST /api/companies is refused at the cap", async () => {
    const { u, company } = await atPages(MAX_SOURCES_PER_COMPANY);
    const old = await pageOf(company.id);
    await prisma.sourceWatch.create({ data: { userId: u.id, sourceId: old.id, hidden: true } });
    await expect(addCompany(u, { probeWorkItemId: (await probeFor(u, old)).id })).rejects.toMatchObject({ code: "source_limit", status: 409 });
    expect(await visible(u, company.id)).toBe(MAX_SOURCES_PER_COMPANY);
  });

  it("replace keeps the count (allowed at the cap), and the replaced page can't be re-added past it", async () => {
    const { u, company, first } = await atPages(MAX_SOURCES_PER_COMPANY);
    const next = await pageOf(company.id);
    await replaceSource(u, first.id, (await probeFor(u, next)).id);
    expect(await visible(u, company.id)).toBe(MAX_SOURCES_PER_COMPANY);
    await expect(addCompany(u, { probeWorkItemId: (await probeFor(u, first)).id })).rejects.toMatchObject({ code: "source_limit" });
    await expect(addCompanySource(u, company.id, { probeWorkItemId: (await probeFor(u, first)).id })).rejects.toMatchObject({ code: "source_limit" });
    expect(await visible(u, company.id)).toBe(MAX_SOURCES_PER_COMPANY);
  });

  it("replace can't add a page when the user is already over the cap", async () => {
    const { u, company, first } = await atPages(MAX_SOURCES_PER_COMPANY + 1); // e.g. left over from before the cap
    const next = await pageOf(company.id);
    await expect(replaceSource(u, first.id, (await probeFor(u, next)).id)).rejects.toMatchObject({ code: "source_limit" });
  });

  it("parallel adds at 9 pages: exactly one succeeds", async () => {
    const { u, company } = await atPages(MAX_SOURCES_PER_COMPANY - 1);
    const pages = [];
    for (let i = 0; i < 4; i += 1) pages.push(await pageOf(company.id));
    const probes = [];
    for (const p of pages) probes.push(await probeFor(u, p));
    const results = await Promise.allSettled(probes.map((p) => addCompanySource(u, company.id, { probeWorkItemId: p.id })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").map((r) => r.reason.code)).toEqual(["source_limit", "source_limit", "source_limit"]);
    expect(await visible(u, company.id)).toBe(MAX_SOURCES_PER_COMPANY);
  });

  it("the check holds a row lock: an add waits for a transaction that is filling the last slot", async () => {
    const { u, company } = await atPages(MAX_SOURCES_PER_COMPANY - 1);
    const [a, b] = [await pageOf(company.id), await pageOf(company.id)];
    let release;
    const hold = new Promise((r) => (release = r));
    let checked;
    const inside = new Promise((r) => (checked = r));
    const first = prisma.$transaction(async (tx) => {
      await assertSourceRoom(tx, { userId: u.id, companyId: company.id });
      checked();
      await hold;
      await tx.sourceWatch.create({ data: { userId: u.id, sourceId: a.id } });
    }, { maxWait: 5000, timeout: 20000 });
    await inside;
    const second = addCompanySource(u, company.id, { probeWorkItemId: (await probeFor(u, b)).id }).then(() => "added", (e) => e.code);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await first;
    expect(await second).toBe("source_limit");
    expect(await visible(u, company.id)).toBe(MAX_SOURCES_PER_COMPANY);
  });
});
