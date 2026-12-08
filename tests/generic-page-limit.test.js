// Sources review R6 (SEC-P2-5 (6)): an account with a $0 AI budget may watch at most 5 general
// careers pages (GENERIC_HTML). Enforced in every path that makes such a watch visible: addCompany
// (including a re-add of a hidden page), addCompanySource and /replace. 409 generic_page_limit.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCompany, addCompanySource } from "#lib/companies/service.js";
import { replaceSource } from "#lib/sources/watch.js";
import { GENERIC_MAX_WATCHES_FREE } from "#lib/sources/adapters/generic.js";
import { makeSource, makeUser, prisma, resetDb, watch } from "./support/db.js";

beforeEach(async () => {
  await resetDb();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

let n = 0;
/** A generic page (new company each time unless `companyId`); `persist: false` only describes one. */
async function genericPage({ companyId, persist = true } = {}) {
  n += 1;
  const key = `careers${n}-${Date.now().toString(36)}.example.org/jobs`;
  const desc = { platform: "GENERIC_HTML", platformKey: key, url: `https://${key}` };
  if (!persist) return desc;
  if (companyId) return prisma.companySource.create({ data: { companyId, ...desc, status: "OK" } });
  return (await makeSource({ ...desc, name: `Org ${n}` })).source;
}

function probe(user, { platform, platformKey, url }) {
  return prisma.workItem.create({
    data: { type: "source.probe", payload: { url }, status: "DONE", requestedById: user.id, resultJson: { ok: true, platform, platformKey, canonicalUrl: url, companyNameGuess: "Org", jobCount: 3 } },
  });
}

/** A user watching the maximum number of generic pages (each at its own company). */
async function atLimit(budgetCents) {
  const u = await makeUser({ aiDailyBudgetCents: budgetCents });
  const pages = [];
  for (let i = 0; i < GENERIC_MAX_WATCHES_FREE; i += 1) {
    const p = await genericPage();
    await watch(u, p);
    pages.push(p);
  }
  return { u, pages };
}

describe("R6 the $0 generic-page limit", () => {
  it("a $0 user gets 409 generic_page_limit on the 6th generic page, through addCompany and addCompanySource", async () => {
    const { u, pages } = await atLimit(0);
    await expect(addCompany(u, { probeWorkItemId: (await probe(u, await genericPage({ persist: false }))).id })).rejects.toMatchObject({ status: 409, code: "generic_page_limit" });
    await expect(addCompanySource(u, pages[0].companyId, { probeWorkItemId: (await probe(u, await genericPage({ persist: false }))).id })).rejects.toMatchObject({ status: 409, code: "generic_page_limit" });
    // A job-platform page is not limited.
    const gh = { platform: "GREENHOUSE", platformKey: `gh${n}x`, url: `https://job-boards.greenhouse.io/gh${n}x` };
    await expect(addCompany(u, { probeWorkItemId: (await probe(u, gh)).id })).resolves.toMatchObject({ source: { platform: "GREENHOUSE" } });
    expect(await prisma.sourceWatch.count({ where: { userId: u.id, hidden: false, source: { platform: "GENERIC_HTML" } } })).toBe(GENERIC_MAX_WATCHES_FREE);
  });

  it("a user with an AI budget can add a 6th generic page", async () => {
    const { u } = await atLimit(100);
    const added = await addCompany(u, { probeWorkItemId: (await probe(u, await genericPage({ persist: false }))).id });
    expect(added.source.platform).toBe("GENERIC_HTML");
    expect(await prisma.sourceWatch.count({ where: { userId: u.id, hidden: false, source: { platform: "GENERIC_HTML" } } })).toBe(GENERIC_MAX_WATCHES_FREE + 1);
  });

  it("re-adding a hidden generic page counts; /replace of a generic page by another one doesn't", async () => {
    const { u, pages } = await atLimit(0);
    // Hide one, add another in its place (5 visible again), then re-adding the hidden one is refused.
    await prisma.sourceWatch.update({ where: { userId_sourceId: { userId: u.id, sourceId: pages[0].id } }, data: { hidden: true } });
    await addCompany(u, { probeWorkItemId: (await probe(u, await genericPage({ persist: false }))).id });
    await expect(addCompany(u, { probeWorkItemId: (await probe(u, pages[0])).id })).rejects.toMatchObject({ code: "generic_page_limit" });
    // Replacing a visible generic page with a new generic page at the same company stays at 5.
    const next = await genericPage({ persist: false });
    const replaced = await replaceSource(u, pages[1].id, (await probe(u, next)).id);
    expect(replaced.source.platform).toBe("GENERIC_HTML");
    expect(await prisma.sourceWatch.count({ where: { userId: u.id, hidden: false, source: { platform: "GENERIC_HTML" } } })).toBe(GENERIC_MAX_WATCHES_FREE);
  });
});
