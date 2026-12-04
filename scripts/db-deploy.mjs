/**
 * Initialise or upgrade the database schema, with errors that say how to fix them (Leeway G6).
 * Railway runs this as the web service's pre-deploy step (railway.json), and `npm run start` runs it
 * again before `next start` as a safety net, in case the service isn't reading railway.json.
 * `prisma migrate deploy` takes a Postgres advisory lock, so running it twice is safe.
 *
 * 1. Check DATABASE_URL exists and looks like a reachable Postgres URL (never prints the password).
 * 2. Run `prisma migrate deploy` (creates every table on an empty database, applies new migrations).
 * 3. Verify: every folder in prisma/migrations has a finished row in _prisma_migrations.
 * Exits non-zero on any failure, so Railway stops the deploy instead of starting a broken app.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import pg from "pg";

try {
  process.loadEnvFile();
} catch {
  // No .env file: normal on Railway, where variables are already in process.env.
}

const FIX_MISSING = [
  "How to fix on Railway:",
  "  1. In your project, click + New → Database → Add PostgreSQL (Railway doesn't create one for you).",
  '  2. Open the web service → Variables → add DATABASE_URL with the value ${{Postgres.DATABASE_URL}}',
  "     (use your database service's name if it isn't \"Postgres\"). Do the same on the worker service.",
  "  3. Redeploy the web service. This step will then create the tables.",
].join("\n");

function fail(message, fix = "") {
  console.error(`\n[db-deploy] FAILED: ${message}${fix ? `\n${fix}` : ""}\n`);
  process.exit(1);
}

/** @param {string} raw @returns {string} host:port/db, without credentials, for log lines */
function describe(raw) {
  try {
    const u = new URL(raw);
    return `${u.hostname}:${u.port || "5432"}${u.pathname}`;
  } catch {
    return "(unparseable URL)";
  }
}

const raw = (process.env.DATABASE_URL ?? "").trim();
if (!raw) fail("DATABASE_URL is not set, so there is no database to set up.", FIX_MISSING);
if (raw.includes("${{")) {
  fail("DATABASE_URL still contains a literal ${{…}} reference, so Railway couldn't resolve it.",
    "Check that the referenced service name matches your Postgres service exactly (case-sensitive), e.g. ${{Postgres.DATABASE_URL}}.");
}
let url;
try {
  url = new URL(raw);
} catch {
  fail("DATABASE_URL isn't a valid URL.", "It should start with postgresql:// followed by the user, password, host, port and database name. On Railway, use the ${{Postgres.DATABASE_URL}} reference instead of typing it.");
}
if (!/^postgres(ql)?:$/.test(url.protocol)) fail(`DATABASE_URL must start with postgresql:// (got ${url.protocol}//).`);
if (process.env.RAILWAY_ENVIRONMENT && ["localhost", "127.0.0.1", "::1"].includes(url.hostname)) {
  fail("DATABASE_URL points at localhost, but this is running on Railway.", FIX_MISSING);
}

console.log(`[db-deploy] Applying migrations to ${describe(raw)} …`);
const prisma = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", env: process.env });
if (prisma.status !== 0) {
  fail("`prisma migrate deploy` did not succeed (see its output above).",
    "Common causes: the database isn't reachable yet (wait for the Postgres service to be Active, then redeploy), " +
      "or DATABASE_URL points at the wrong database.");
}

const expected = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d/.test(d.name)).map((d) => d.name);
const client = new pg.Client({ connectionString: raw, connectionTimeoutMillis: 10_000 });
try {
  await client.connect();
  const { rows } = await client.query(
    `SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`
  );
  const applied = new Set(rows.map((r) => r.migration_name));
  const missing = expected.filter((m) => !applied.has(m));
  if (missing.length) fail(`these migrations are not applied: ${missing.join(", ")}.`, "Redeploy the web service; if it repeats, check the Postgres logs.");
  const { rows: t } = await client.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`);
  console.log(`[db-deploy] OK: ${expected.length} migrations applied, ${t[0].n} tables in ${describe(raw)}.`);
} catch (err) {
  fail(`couldn't verify the schema: ${err.code ?? ""} ${String(err.message).replace(raw, "[DATABASE_URL]")}`);
} finally {
  await client.end().catch(() => {});
}
