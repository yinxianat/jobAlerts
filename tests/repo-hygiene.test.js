// Adapted from AhaReading tests/repo-hygiene.test.js on 2026-11-27: no secrets in git, every env var
// documented, the secret guard runs, anchored .gitignore, Prisma schema valid (Brief v1 change 40).
import { describe, it, expect, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const ignored = (path) => spawnSync("git", ["check-ignore", "-q", path]).status === 0;

describe("repository hygiene: no secrets in git", () => {
  it("ignores every env file except the template", () => {
    for (const f of [".env", ".env.local", ".env.production", ".env.test", ".env.railway"]) expect(ignored(f)).toBe(true);
    expect(ignored(".env.example")).toBe(false);
  });

  it("ignores PLANS, build folders and generated code, but not source under similarly named folders (Leeway rule 50)", () => {
    for (const p of ["PLANS/TEAM-BRIEF.md", ".next/x", ".next-qa/x", ".next-fe/x", "node_modules/x", "src/generated/prisma/client.ts"]) expect(ignored(p), p).toBe(true);
    for (const p of ["src/app/api/admin/logs/route.js", "prisma/migrations/x/migration.sql", "docs/deploy.md", "src/lib/auth/common-passwords.js"]) expect(ignored(p), p).toBe(false);
  });

  it("the secret guard finds nothing in committable files", () => {
    const out = spawnSync("node", ["scripts/check-secrets.mjs", "--all"], { encoding: "utf8" });
    expect(out.stderr).toBe("");
    expect(out.status).toBe(0);
  });

  it("the pre-commit hook runs the secret guard", () => {
    expect(readFileSync(".githooks/pre-commit", "utf8")).toMatch(/node scripts\/check-secrets\.mjs/);
  });

  it(".env.example holds placeholders only (no 32+ char hex values)", () => {
    expect(readFileSync(".env.example", "utf8")).not.toMatch(/=["']?[A-Fa-f0-9]{32,}/);
  });

  it(".env.example documents every env var the code reads, with a scope tag", () => {
    const src = execFileSync("grep", ["-rhoE", "process\\.env\\.[A-Z_0-9]+|process\\.env\\[\"[A-Z_0-9]+\"\\]|isSet\\(\"[A-Z_0-9]+\"\\)|FromEnv\\(\"[A-Z_0-9]+\"", "src", "scripts", "next.config.mjs", "prisma.config.mjs"], { encoding: "utf8" });
    const names = new Set(src.match(/[A-Z][A-Z0-9_]{2,}/g));
    names.delete("NODE_ENV");
    const template = readFileSync(".env.example", "utf8");
    expect([...names].filter((n) => !template.includes(n))).toEqual([]);
    for (const line of template.split("\n").filter((l) => /^[A-Z][A-Z0-9_]+=/.test(l))) {
      const name = line.split("=")[0];
      const block = template.slice(Math.max(0, template.indexOf(line) - 600), template.indexOf(line));
      expect(/\[(ALL|PROD|WORKER|LOCAL ONLY)\]/.test(block), `${name} has no scope tag above it`).toBe(true);
    }
  });

  it("the removed SESSION_DEFAULT_DAYS is not read (Brief v1 change 15)", () => {
    const hits = spawnSync("grep", ["-rn", "SESSION_DEFAULT_DAYS", "src", "scripts"], { encoding: "utf8" });
    expect(hits.stdout).toBe("");
  });
});

describe("secret patterns", async () => {
  const { SECRET_PATTERNS, ASSIGNMENT_ALLOWED } = await import("../scripts/secret-patterns.mjs");
  const j = (...p) => p.join("");
  const hits = (line) => SECRET_PATTERNS.filter(([re]) => re.test(line)).map(([, label]) => label);

  it.each([
    [j("SMTP_PASS=", "hunter2hunter2xyz"), "credential assignment"],
    [j("SESSION_SECRET=", "ab".repeat(20)), "hard-coded secret value"],
    [j("key: re", "_abcdefghijklmnopqrstuvwx"), "Resend API key"],
  ])("flags %s", (line, label) => expect(hits(line)).toContain(label));

  it.each(['SESSION_SECRET="replace-with-openssl-rand-hex-32"', 'SMTP_PASS=""', '  missing_session_secret: "fatal",'])("does not cry wolf on %s", (line) => expect(hits(line)).toEqual([]));

  it("only the template may hold placeholder assignments", () => {
    expect([...ASSIGNMENT_ALLOWED]).toEqual([".env.example"]);
  });
});

describe("platform config", () => {
  it("HSTS and COOP in production builds; the page CSP is per-request nonce based (V1-27, SEC-P2-15)", async () => {
    const saved = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      vi.resetModules();
      const { default: config } = await import("../next.config.mjs");
      const [all] = await config.headers();
      const keys = all.headers.map((h) => h.key);
      expect(keys).toEqual(expect.arrayContaining(["Strict-Transport-Security", "Cross-Origin-Opener-Policy"]));
    } finally {
      process.env.NODE_ENV = saved;
    }
    // Phase 2 moved the page CSP to src/proxy.js (Next 16's renamed middleware) so each request gets a nonce.
    const { buildCsp } = await import("../src/proxy.js");
    const csp = buildCsp("n0nce");
    const script = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src"));
    expect(script).toContain("'nonce-n0nce'");
    expect(script).not.toContain("'unsafe-inline'"); // AI text reaches the page from phase 2 on
    expect(csp).toMatch(/img-src 'self' data:(;| blob:)/); // no images from research URLs
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("Railway's migrate step needs no devDependency (prisma.config.mjs does not import dotenv)", () => {
    expect(readFileSync("prisma.config.mjs", "utf8")).not.toMatch(/import\s+["']dotenv|from\s+["']dotenv/);
  });

  it("railway.worker.json starts the worker with no health check and no pre-deploy (ENG-R1-4, R2-23)", () => {
    const cfg = JSON.parse(readFileSync("railway.worker.json", "utf8"));
    expect(cfg.deploy.startCommand).toBe("npm run worker");
    expect(cfg.deploy.healthcheckPath).toBeUndefined();
    expect(cfg.deploy.preDeployCommand).toBeUndefined();
    expect(cfg.deploy.restartPolicyType).toBe("ALWAYS");
    expect(readFileSync("docs/deploy.md", "utf8")).toContain("railway.worker.json");
  });

  it("railway.json runs migrations pre-deploy with the /api/health check", () => {
    const cfg = JSON.parse(readFileSync("railway.json", "utf8"));
    expect(cfg.deploy).toMatchObject({ healthcheckPath: "/api/health", preDeployCommand: ["npm run db:deploy"] });
    // The chain must end in prisma migrate deploy, and start must run it again as a safety net.
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["db:deploy"]).toBe("node scripts/db-deploy.mjs");
    expect(pkg.scripts.start).toMatch(/^npm run db:deploy && next start$/);
    expect(readFileSync("scripts/db-deploy.mjs", "utf8")).toMatch(/"prisma",\s*"migrate",\s*"deploy"/);
  });

  it("prisma validate passes", () => {
    const out = spawnSync("npx", ["prisma", "validate"], { encoding: "utf8" });
    expect(out.status, out.stderr).toBe(0);
  }, 30_000);

  it("migrations are additive: no DROP or column-type change after the init migration", () => {
    const dirs = execFileSync("ls", ["prisma/migrations"], { encoding: "utf8" }).split("\n").filter((d) => /^\d/.test(d)).sort().slice(1);
    // Named, reviewed exceptions only. Each one removes no data.
    const ALLOWED = {
      // V1-16 / SEC-P2-4: Company.domain stops being unique (it becomes a plain index); no rows change.
      "20261203231244_phase2_research": ['DROP INDEX "Company_domain_key";'],
    };
    for (const d of dirs) {
      let sql = readFileSync(`prisma/migrations/${d}/migration.sql`, "utf8");
      for (const stmt of ALLOWED[d] ?? []) sql = sql.replace(stmt, "");
      expect(sql, d).not.toMatch(/\bDROP\s+(TABLE|COLUMN|INDEX)\b|ALTER\s+COLUMN[^;]*\bTYPE\b/i);
    }
  });
});
