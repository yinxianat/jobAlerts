// Scaffold proof (TEAM-BRIEF decision 4 / Brief v1 change 18): Vitest resolves `#lib/*` and the Prisma `.ts` client.
import { describe, expect, it } from "vitest";
import prisma from "#lib/db.js";

describe("scaffold", () => {
  it("imports shared code via #lib and reaches the test database", async () => {
    const rows = await prisma.$queryRaw`SELECT current_database() AS db`;
    expect(rows[0].db).toMatch(/^careerplans(_[a-z]+)?_test$/);
  });
});
