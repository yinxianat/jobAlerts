// ENG-8 / Brief v1 change 27: a 5,000-job board diffs on the real test DB inside the
// transaction timeout. The fixture is generated at runtime (no big file in git).
import { beforeAll, describe, expect, it } from "vitest";
import { checkSource } from "#lib/sources/runner.js";
import { ghFetcher, ghJob, makeSource, prisma, resetDb } from "./support/db.js";

const N = 5000;
const board = (offset = 0, edit = () => false) =>
  Array.from({ length: N }, (_, i) => {
    const id = offset + i;
    return ghJob(id, { title: `Software Engineer ${id}${edit(id) ? " (edited)" : ""}`, content: "&lt;p&gt;Java, Kafka, AWS&lt;/p&gt;".repeat(20) });
  });

beforeAll(resetDb);

describe("diff at scale", () => {
  it("first check of 5,000 jobs, then a diff with 500 new, 500 closed and 500 edited, each < 30 s", async () => {
    const { source } = await makeSource();
    let t = Date.now();
    const first = await checkSource(source.id, { fetcher: ghFetcher(board()) });
    const firstMs = Date.now() - t;
    expect(first).toMatchObject({ outcome: "OK", newCount: N, closedCount: 0 });
    expect(firstMs).toBeLessThan(30_000);

    t = Date.now();
    // Jobs 500..5499: 0..499 disappear, 5000..5499 are new, 1000..1499 edited. 10% drop is not suspicious.
    const second = await checkSource(source.id, { fetcher: ghFetcher(board(500, (id) => id >= 1000 && id < 1500)) });
    const secondMs = Date.now() - t;
    expect(second).toMatchObject({ outcome: "OK", newCount: 500, closedCount: 500 });
    expect(second.matchPostingIds).toHaveLength(1000);
    expect(secondMs).toBeLessThan(30_000);
    expect(await prisma.jobPosting.count({ where: { sourceId: source.id, closedAt: null } })).toBe(N);
    expect(await prisma.jobPosting.count({ where: { sourceId: source.id, title: { endsWith: "(edited)" } } })).toBe(500);
    console.log(`[diff-scale] first ${firstMs} ms, second ${secondMs} ms`);
  }, 90_000);
});
