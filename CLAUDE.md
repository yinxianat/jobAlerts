# CareerPlans: agent guide (read this first)

CareerPlans watches companies the user chooses, reports fresh matching job openings every morning at 06:00 Pacific on a dashboard, tracks applications, researches each company, prepares and drills the user for its interviews, and coaches their career. Its main user is a senior software engineer in the USA, who is also the admin. The project folder is still called `jobAlerts`; the product is **CareerPlans**.

## Where things are

| File | What it is | Authority |
|---|---|---|
| `PLANS/TEAM-BRIEF.md` | Binding decisions, module and API contracts, file ownership for the current phase | **Highest**: overrides the spec |
| `PLANS/careerplans-final-plan.md` | The full spec (all 5 phases) | Source of truth |
| `PLANS/UX-SPEC.md` | Screens, states and exact copy | Binding for UI |
| `PLANS/CAREERPLANS_LESSONS.md` | Expected risks now; real lessons as the build runs | Read before building |
| `PLANS/reference/` | Docs from earlier projects (Leeway, AhaReading). **Best-practice references only**, not specs | See `PLANS/reference/README.md` |
| `~/Projects/AhaReading` | Working reference implementation on the same stack | **Read-only.** Copy patterns, never edit |

The current status is in each file's header. **Phase 1a is built and shipped** (PO 9.0/10). **Phase 2 is next, with S-1 first** (owner decision 2026-12-03); the Ask assistant (1b) moves after phase 2. The phase 2 brief is the last section of `PLANS/TEAM-BRIEF.md` and must pass the pre-build review before builders start. `README.md` and `docs/TECHNICAL.md` explain the built system.

## Rules (non-negotiable)

- **Never `git commit` or `git push`** without explicit permission for that specific action. Show the file list and proposed message, then stop. One approval covers one action.
- **`PLANS/` is git-ignored** and must stay that way.
- **Never commit `.env`.** Every environment variable the code reads goes into `.env.example` with an obviously fake placeholder and a scope tag. No secrets in git, ever. The secret guard (`scripts/check-secrets.mjs`) runs pre-commit.
- **Follow both checklists:** `PLANS/reference/LESSONS-leeway.md` Part 2 ("Leeway rule N") and `PLANS/reference/ahareading/AHA_LESSONS.md` Part 2 ("AHA rule N").
- **Re-verify vendor identifiers on the day you use them** (Claude model IDs, tool versions, beta headers, job-platform endpoints). Write the date in the code comment.
- **Never scrape LinkedIn, Indeed or Glassdoor.**
- **The product's core guarantee:** a failed or suspicious check is shown as a flag, never as "no new jobs", and never closes postings.
- Every error the user can hit shows a clear message and a recovery action (retry, dismiss, sign in again, back).

## Team workflow

Multi-agent, per phase (plan §27):
1. Brief review.
2. Parallel build, with ownership by file glob.
3. Parallel report-only reviews (QA live, Security, Lead, PO).
4. The orchestrator verifies every finding.
5. Contract changes are added to the TEAM-BRIEF.
6. Fixers apply them.
7. Re-review, repeating until the **Product Owner rates the phase ≥ 9/10**.
8. The Technical Writer updates `CAREERPLANS_LESSONS.md` and the plan's revision history.
9. The owner reviews.

Reviewers never edit source, and static reviewers never start servers. QA uses port 3100 and database `careerplans_qa`.

## Stack (planned)

Next.js 16 App Router (JavaScript only, ESM), React 19, Prisma 7 + Postgres, Tailwind v4, Vitest, Playwright, `@anthropic-ai/sdk` (default model `claude-opus-5-5`), nodemailer. There are two processes: `web` (`next start`) and `worker` (`node scripts/worker.mjs`), both deployed on Railway. Code in `src/lib/**` must run under plain Node: no `next/*` imports and no `@/` alias.
