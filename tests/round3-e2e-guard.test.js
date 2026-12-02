// R3-8 (SEC-R2-5): the e2e helpers refuse any QA_DATABASE_URL that isn't a local *_qa database,
// so a mis-set variable can never point the destructive late-serial SQL at a real database.
import { describe, expect, it } from "vitest";
import { qaDatabaseProblem } from "../e2e/support/db.mjs";

describe("R3-8 e2e database guard", () => {
  it("accepts a local *_qa database", () => {
    expect(qaDatabaseProblem("postgresql://me@localhost:5432/careerplans_qa")).toBeNull();
    expect(qaDatabaseProblem("postgresql://me@127.0.0.1:5432/other_qa")).toBeNull();
  });

  it("refuses a name that doesn't end in _qa, a remote host, or garbage", () => {
    expect(qaDatabaseProblem("postgresql://me@localhost:5432/careerplans")).toMatch(/_qa/);
    expect(qaDatabaseProblem("postgresql://me@localhost:5432/careerplans_test")).toMatch(/_qa/);
    expect(qaDatabaseProblem("postgresql://me@localhost:5432/careerplans_qa_old")).toMatch(/_qa/);
    expect(qaDatabaseProblem("postgresql://u:p@db.railway.internal:5432/railway_qa")).toMatch(/local/);
    expect(qaDatabaseProblem("not a url")).not.toBeNull();
    expect(qaDatabaseProblem("")).not.toBeNull();
  });
});
