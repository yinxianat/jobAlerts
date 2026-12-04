# Deploying CareerPlans on Railway

CareerPlans runs as **two services from one repository and one Postgres database** (plan §5):

| Service | Start command | Health check | Runs migrations? |
|---|---|---|---|
| `web` | `npm run start` (`next start`) | `/api/health`, timeout 300 s | Yes, in the pre-deploy step |
| `worker` | `npm run worker` (`node --env-file-if-exists=.env scripts/worker.mjs`) | None (Railway restarts it on exit); `/api/health` on web reads its heartbeat | **Never** |

Both run **Node 24** (`.nvmrc` is `24`; `package.json` requires `>= 22.18` because the worker loads the generated Prisma `.ts` client with Node's built-in type stripping).

## 1. Postgres (the database is NOT created automatically)

Railway doesn't add a database for you. Do this once, before the first deploy:

1. In the Railway project: **+ New → Database → Add PostgreSQL**. Wait until it shows **Active**.
2. On the **web** service: **Variables → New Variable** → `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`. Use your database service's exact name if it isn't "Postgres"; the name is case-sensitive.
3. Do the same on the **worker** service.
4. **Redeploy web.** Its pre-deploy step runs `npm run db:deploy` (`scripts/db-deploy.mjs`), which:
   - checks `DATABASE_URL` and prints how to fix it if it's missing, unresolved (`${{…}}` left literal) or pointing at localhost;
   - runs `prisma migrate deploy`, which **creates every table** on an empty database and applies new migrations;
   - verifies every migration is applied, then logs `[db-deploy] OK: N migrations applied, M tables in host:port/db`.

   It never prints the password.

**Safety net:** `npm run start` runs `db:deploy` again before `next start`, so the tables are created even if the web service isn't using `railway.json` (for example, the dashboard's config-file path points elsewhere). Prisma takes a Postgres advisory lock, so running it twice is safe.

**Troubleshooting "no tables / no database":**

| Deploy log shows | Cause | Fix |
|---|---|---|
| `[db-deploy] FAILED: DATABASE_URL is not set` | No Postgres service, or no variable on web | Steps 1–2 above |
| `…still contains a literal ${{…}}` | The reference name doesn't match the DB service | Use the exact service name |
| `…points at localhost` | A local URL was pasted into Railway | Use the `${{Postgres.DATABASE_URL}}` reference |
| `prisma migrate deploy did not succeed` | The DB isn't Active yet, or the wrong DB | Wait for Postgres to be Active, then redeploy web |
| No `[db-deploy]` lines at all | The service isn't building from this repo, or the start command was overridden | Settings: clear any custom start/pre-deploy command, and set the config file to `railway.json` |

The **worker** never migrates. It waits, logging `waiting_for_migrations`, until web has applied them.

## 2. The web service

`railway.json` in the repo configures it (Leeway rule 52):

- Build: `npm run build` (`prisma generate && next build`).
- Pre-deploy: `npx prisma migrate deploy`. This is the only place migrations run. They must be additive (old code keeps running against the new schema during the overlap).
- Start: `npm run start`.
- Health check: `/api/health`, timeout 300 s. It returns 503 when the database is unreachable or unmigrated, a secret is missing, weak or still the placeholder, `BASE_URL` is unusable, or the configuration is unsafe for production. It returns 200 `degraded` when the worker heartbeat is stale, there's no AI key, SMTP is missing or failing, or there's no USAJOBS key.

On start, the web process calls `assertSafeConfig()` (`src/instrumentation.js`) and exits if the configuration is unsafe (see §4).

## 3. The worker service

Railway applies a repo's `railway.json` to **every** service deployed from that repo unless the service points at another config file, and config-as-code overrides dashboard settings (ENG-R1-4). Without the step below, the worker would start `next start` with web's health check and pre-deploy step, and nothing would claim work or run the 06:00 scheduler. So the worker has its own file, `railway.worker.json`:

- Build: `npm ci` (postinstall runs `prisma generate`; the worker also regenerates the client itself if `src/generated` is missing).
- Start: `npm run worker`. **No health check path, no pre-deploy step** (the worker never runs migrations).
- Restart policy `ALWAYS`: a worker that exits (for example on an unsafe config or a broken handler module, which now fails at start, R2-24) is restarted and the deploy shows it.
- `drainingSeconds: 30` (`WORKER_DRAIN_MS` in `src/lib/timeouts.js`). On SIGTERM the worker stops claiming work, aborts running handlers, waits up to 15 s, then puts unfinished items back in the queue.

Setup:

1. **New service → same GitHub repo.**
2. **Settings → Config-as-code → Config file path:** `railway.worker.json`. *Verify on deploy day* that the worker's deploy log shows `npm run worker` and no health check, and that the setting names (`drainingSeconds`, `restartPolicyType: ALWAYS`) are accepted by the current schema.
3. If the dashboard shows a start command or health check path on the worker, clear them.
4. Leave `web` on the default `railway.json`.
5. **Variables:** the same as web (reference shared variables), plus `WORKER_CONCURRENCY` if you want more than 4 slots. Set `NODE_ENV=production` explicitly: unlike `next start`, plain `node` doesn't set it. (`RAILWAY_ENVIRONMENT` also counts as production, so a forgotten `NODE_ENV` makes the worker refuse to start instead of running with test doubles.)
6. **Settings → Networking:** enable **Outbound IPv6** on both services if SMTP is used (Railway drops outbound SMTP on its IPv4 path; Leeway rule 58j).

Before claiming work, the worker waits until every folder in `prisma/migrations` is applied, writing the heartbeat version `waiting_for_migrations` meanwhile. So deploying the worker before web's migration finishes is safe: health shows *degraded* until it's done.

## 4. Variables

Every variable is documented with its scope in `.env.example`. In production **both processes exit non-zero** if any of these hold (Brief v1 change 16):

- `AI_MOCK`, `SOURCE_FETCH_ALLOWLIST`, `DEV_EMAIL_LINKS` or `SOURCE_API_BASE_OVERRIDE` is set;
- `SESSION_SECRET` or `EMAIL_TOKEN_SECRET` is under 32 bytes, equal to the other, or still the template placeholder;
- `BASE_URL` isn't `https://…`;
- `RAILWAY_ENVIRONMENT` is set while `NODE_ENV` isn't `production`.

Generate each secret with `openssl rand -hex 32`. Never reuse a value between environments.

Outside production, those local-only switches still take effect **only when `BASE_URL`'s host is `localhost` or `127.0.0.1`** (R2-20). A staging box or any non-Railway deploy with a real hostname ignores them, and both processes log a `[CRITICAL]` line naming the ignored variables.

The database session is pinned to UTC (`db.js` passes `-c TimeZone=UTC`), so DB-side defaults and raw `now()` agree with Prisma's UTC timestamps.

## 5. One-time release steps

### S-1: run-sources join table (phase 2, stage 2a; migration `20261203223138_s1_run_sources`)

This release changes how check runs track their sources (`CheckRunSource`, `MatchLink`). The migration backfills runs that are still in flight from the old `payload.runIds` JSON. An old worker running next to the new schema would record checks for no run, so **for this one release, old and new workers must not overlap**:

1. **Pick the time.** Never deploy between **05:45 and 07:30 Pacific**: the 06:00 daily run must not be in flight.
2. **Stop the worker service** (Railway → worker → *Remove* the active deployment, or scale it to 0). Wait until its log shows `[worker] stopped; re-queued N item(s)`.
3. **Deploy web.** Its pre-deploy step runs `npx prisma migrate deploy`, which applies the migration and its backfill.
4. **Start the new worker** (redeploy the worker service on the same commit). It waits for migrations, then claims work.
5. **Check:** `/admin` → Overview shows no run stuck "checking". A run started by the old web process during the switch (Check now, Add company) without rows finishes through the sweep within 30 minutes (`RUN_SWEEP_AGE_MS`), with its missing pages counted as failed.

Later releases go back to the normal overlap, since every migration after this one is additive again.

## 6. After the first deploy

1. Open `/api/health` and confirm `status: "ok"` or an expected `degraded`.
2. Register with an address listed in `ADMIN_EMAILS`. It's promoted to admin when you verify it.
3. Open `/admin` → **Infrastructure**: environment completeness, the migration list, worker heartbeat age and the SMTP probe.
4. Open `/admin` → **Overview** the next morning after 06:30 Pacific: the daily run must be there.

## Build-day checks still open (TEAM-BRIEF "Not resolved")

- Whether Railway overwrites a client-supplied `X-Real-IP` (send a spoofed header and compare the rate-limit key).
- Railway's maximum HTTP duration and SSE buffering (phase 1b assistant).
- The worker drain setting's exact name and maximum.

## Accepted risks (updated 2026-12-01, round 3)

`npm audit --omit=dev` is clean as of 2026-12-01 (round 3):
- `effect` ReDoS (GHSA-7589-6fvf-x4pw) is resolved by `"overrides": {"effect": "^3.22.5"}` in `package.json` (it came only through `@prisma/config`). `prisma generate` and `migrate deploy` were re-run with the override. Re-check the override at every Prisma bump, and drop it once Prisma depends on a fixed `effect` itself.
- `cross-spawn` (GHSA-ghv9-86vm-4v8m, Windows-only) is resolved by `npm audit fix` (now 7.1.2 through `@prisma/dev` and eslint).

Still accepted:
- **CSP `'unsafe-inline'` scripts:** a Next.js limitation for now; move to a nonce-based CSP (middleware) in phase 1b, before model output is rendered.
- **The app-wide account-email ceiling (200 per 15 min) can be used up by an attacker.** Low impact; it logs an error when hit. Diagnostics alerting is a follow-up.
- **`replacedById` is first-writer-wins (SEC-R1-8).** When two users replace the same shared source with different new links, only the first link is recorded on the old source; each user's own watch still moves to the link they chose. Revisit with the run-sources join table in phase 1b.
