# CareerPlans

**Fresh job openings from the companies you choose, checked every morning, plus an application tracker that stays honest about what it knows.**

You add a company by pasting the link to the page where it lists its jobs. Every day at 06:00 Pacific, CareerPlans checks those pages, works out what's new, scores each opening against your profile, and shows the matches on a dashboard called **Today**. From there you track each application from *Saved* to *Offer*.

> 📘 **Want to learn how it works inside?** Read the **[Technical Guide: design, implementation, AI integration and security](docs/TECHNICAL.md)**.

---

## What it does today (phase 1a)

| Area | What you get |
|---|---|
| **Accounts** | Email-first registration, then a username and password. Admin-created invites, password reset, sessions that last 90 days by default (up to 1 year, set by the user), a list of signed-in devices, and "sign out everywhere else". |
| **Companies** | Add a company by pasting its jobs page. Supported: **Greenhouse, Lever, Ashby, SmartRecruiters, USAJOBS** (US federal). A company can have several hiring pages. |
| **Daily check** | Runs every day at **06:00 America/Los_Angeles** (correct across daylight-saving changes), plus a **Check now** button. |
| **Today** | New *strong* matches grouped by company, a collapsed *Possible matches* section, flags for broken or failing pages, and when each page was last checked. |
| **Job tracker** | Tabs for New, Saved, Applied, Interviewing, Offer and Archive. Status changes can be back-dated, with notes, a timeline, undo, and an "No update for N days" nudge. |
| **Admin** | Users and invites, a registration switch, per-user AI budgets, check runs, sources with a "why did it fail?" view, the work queue, errors, and infrastructure health. |

### The promise the product is built around

> **A failed or suspicious check is shown as a flag, never as "no new jobs", and it never marks jobs as closed.**

If a company's page breaks, gets blocked, times out, or suddenly lists zero jobs, you see a flag with the reason and what to do next. Postings are only marked closed by a complete, successful check. The [Technical Guide §5](docs/TECHNICAL.md#5-the-daily-check-pipeline-and-the-core-guarantee) explains how this is enforced.

### What it will never do

- Scrape LinkedIn, Indeed or Glassdoor. It reads public hiring-platform feeds and official APIs only.
- Change your data from an AI suggestion without your click (this applies from phase 1b).
- Show a link to a hiring page it hasn't fetched and verified itself.

---

## Tech stack

Next.js 16 (App Router, JavaScript only) · React 19 · PostgreSQL + Prisma 7 · Tailwind CSS v4 · `@anthropic-ai/sdk` · Vitest · Playwright · Railway

It runs as **two processes from one codebase**: `web` (the UI and API) and `worker` (the job queue and the 06:00 scheduler). Both share one Postgres database.

---

## Quick start (local)

Requirements: **Node 24** (≥ 22.18) and **PostgreSQL** running locally.

```bash
npm ci                                   # installs and runs `prisma generate`
cp .env.example .env                     # then fill in the values below
createdb careerplans && createdb careerplans_test
npx prisma migrate deploy                # creates the tables
```

Minimum `.env` for local development:

```env
DATABASE_URL="postgresql://YOUR_USER@localhost:5432/careerplans"
TEST_DATABASE_URL="postgresql://YOUR_USER@localhost:5432/careerplans_test"
SESSION_SECRET="<openssl rand -hex 32>"
EMAIL_TOKEN_SECRET="<a different openssl rand -hex 32>"
BASE_URL="http://localhost:3000"
ADMIN_EMAILS="you@example.com"           # this email becomes admin when verified
DEV_EMAIL_LINKS="1"                      # local only: sign-up links appear on screen, no SMTP needed
AI_MOCK="1"                              # local only: fake AI, no API key needed
```

Run it in two terminals:

```bash
npm run dev        # web on http://localhost:3000
npm run worker     # the queue + scheduler (checks, matching, maintenance)
```

`next start` (production mode) **refuses to start** while local-only switches like `AI_MOCK` or `DEV_EMAIL_LINKS` are set. That's intentional (see the [Technical Guide §8.6](docs/TECHNICAL.md#86-production-safety-switches)).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Next.js dev server |
| `npm run worker` | Worker process (queue + scheduler) |
| `npm run worker:selftest` | Proves the worker can load shared code and reach the database |
| `npm test` | Unit and integration tests (Vitest, against `TEST_DATABASE_URL`) |
| `npm run test:e2e` | End-to-end tests (Playwright). Starts its own server, worker and fake job boards |
| `npm run lint` | ESLint (it also bans Next-only imports inside `src/lib`) |
| `npm run build` | `prisma generate` + production build |
| `npm run check:secrets` | Scans the repository for credential-shaped strings |

Test status at the end of phase 1a: **709 unit/integration tests** and **148 end-to-end tests** (desktop Chrome and iPhone WebKit), all passing.

---

## Project layout

```
src/app/            pages (auth, Today, Jobs, Companies, Profile, Settings, Admin) and API routes (src/app/api)
src/components/     UI components, grouped by screen
src/lib/            shared server code; runs under both Next.js and plain Node (the worker)
  auth/             passwords (scrypt), sessions, email tokens, guards
  sources/          SSRF-guarded fetcher, platform adapters, probe, check runner, diff engine
  matching/         rule-based scoring and per-user fan-out
  tracking/         job status, the Today view model
  jobs/             Postgres work queue, worker loop, scheduler, handlers
  ai/               Anthropic client wrapper, budgets, pricing, dev-only mock
  admin/            diagnostics, overview, user management
  client/           browser-only helpers (fetch wrapper, error copy, polling)
prisma/             schema and migrations
scripts/worker.mjs  worker entry point
tests/              Vitest suites        e2e/   Playwright suites + fake job-board server
docs/               deploy.md (Railway), TECHNICAL.md (how it all works)
```

## Deploying

See **[docs/deploy.md](docs/deploy.md)**. It covers two Railway services (web + worker), a shared Postgres database, the required environment variables, and the settings to verify on deploy day.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| **1a** | Accounts, companies, daily checks, Today, job tracking, admin | ✅ Done |
| **2** | **Now.** First S-1 (simpler, safer run tracking with a join table), then find a company by name with AI research, company facts (sector, pension) with sources, "find a fresh link", Workday/Workable and generic careers pages, AI judging borderline matches | 🔨 In progress |
| 1b | **Ask**: an AI assistant on every page that proposes actions you confirm (moved after phase 2) | Planned |
| 3 | **Company Prep**: what each target company looks for, its hiring trend, its interview process, and your skill gaps | Planned |
| 4 | **Interview Practice**: question bank, flashcards, AI feedback, mock interviews, Story Bank with English polish, voice | Planned |
| 5 | **Career Coach**: career scenarios, roadmaps, and Market Pulse from the postings CareerPlans collects | Planned |

## License

Private project. All rights reserved.
