// Real test-DB helpers for Features tests (the guard in tests/setup.js has already pointed
// DATABASE_URL at the verified *_test database).
import prisma from "#lib/db.js";
import { randomUUID } from "node:crypto";

const TABLES = ["JobStatusEvent", "JobMatch", "FlagDismissal", "SourceWatch", "WatchedCompany", "SourceCheck", "CheckRun", "JobPosting", "CompanySource", "Company", "Profile", "WorkItem", "AdminAudit", "Session", "EmailToken", "User"];

/** Delete every row this suite touches. */
export async function resetDb() {
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")} CASCADE`);
}

let n = 0;
/** @returns {Promise<object>} a user */
export async function makeUser(overrides = {}) {
  n += 1;
  const tag = `${Date.now()}${n}${randomUUID().slice(0, 4)}`;
  return prisma.user.create({ data: { email: `u${tag}@example.test`, canonicalEmail: `u${tag}@example.test`, username: `u${tag}`, emailVerifiedAt: new Date(), ...overrides } });
}

/** @returns {Promise<{company:object, source:object}>} */
export async function makeSource({ platform = "GREENHOUSE", platformKey, name = "Acme", status = "OK", lastJobCount = null, ...rest } = {}) {
  n += 1;
  const key = platformKey ?? `acme${n}${randomUUID().slice(0, 4)}`;
  const company = await prisma.company.create({ data: { name, normalizedName: name.toLowerCase() } });
  const source = await prisma.companySource.create({
    data: { companyId: company.id, platform, platformKey: key, url: `https://job-boards.greenhouse.io/${key}`, status, lastJobCount, ...rest },
  });
  return { company, source };
}

/** Watch a source (and its company) as a user. */
export async function watch(user, source, { paused = false } = {}) {
  await prisma.watchedCompany.upsert({ where: { userId_companyId: { userId: user.id, companyId: source.companyId } }, create: { userId: user.id, companyId: source.companyId }, update: {} });
  return prisma.sourceWatch.upsert({ where: { userId_sourceId: { userId: user.id, sourceId: source.id } }, create: { userId: user.id, sourceId: source.id, paused }, update: { paused, hidden: false } });
}

/** A Greenhouse API job object. */
export function ghJob(id, { title = `Software Engineer ${id}`, location = "Remote - US", content = "We use Java and Kafka." } = {}) {
  return { id, title, absolute_url: `https://job-boards.greenhouse.io/acme/jobs/${id}`, location: { name: location }, content, departments: [{ name: "Engineering" }], first_published: "2026-11-20T00:00:00Z", company_name: "Acme" };
}

/** A fetcher that answers every Greenhouse API call with `jobs` (array or function). */
export function ghFetcher(jobs) {
  const fn = async (url, opts) => {
    fn.calls.push({ url, opts });
    const list = typeof jobs === "function" ? await jobs(url) : jobs;
    if (list instanceof Error) throw list;
    if (list && typeof list === "object" && !Array.isArray(list)) return list;
    return { status: 200, url, headers: { "content-type": "application/json" }, text: JSON.stringify({ jobs: list, meta: { total: list.length } }) };
  };
  fn.calls = [];
  return fn;
}

export { prisma };
