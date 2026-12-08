/**
 * Worker entry point: work-queue loop + scheduler tick (plan §19). Owner: Backend-Platform.
 * Start: `node --env-file-if-exists=.env scripts/worker.mjs` (Brief v1 change 17).
 * `--selftest` proves the worker can import shared code and reach the database (decision 4).
 */
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { hostname } from "node:os";
import { randomBytes } from "node:crypto";

// The Prisma client is generated into the git-ignored src/generated; regenerate it if missing
// (Brief v1 change 18). Done before importing anything that loads it.
if (!existsSync(new URL("../src/generated/prisma/client.ts", import.meta.url))) {
  console.log("[worker] generating the Prisma client");
  execFileSync("npx", ["prisma", "generate"], { stdio: "inherit" });
}

const { assertSafeConfig } = await import("#lib/env.js");
const { default: prisma } = await import("#lib/db.js");

async function selftest() {
  const { assertDoneHooks } = await import("#lib/jobs/queue.js");
  await import("#lib/jobs/handlers/index.js"); // registers the done hooks, as the worker does
  assertDoneHooks(); // ENG-S1-6: check runs finish through these hooks
  const rows = await prisma.$queryRaw`SELECT 1 AS ok`;
  if (rows?.[0]?.ok !== 1) throw new Error("database self-test returned an unexpected result");
  console.log("worker selftest ok: #lib import + done hooks registered + Prisma client + database reachable");
}

async function main() {
  assertSafeConfig({ label: "worker" });
  const { runWorker } = await import("#lib/jobs/worker.js");
  const workerId = `${hostname()}:${process.pid}:${randomBytes(3).toString("hex")}`;
  const version = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12) || "dev";
  const controller = new AbortController();
  let stopping = false;
  for (const sig of ["SIGTERM", "SIGINT"]) {
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      console.log("[worker] shutdown requested; finishing current work");
      controller.abort();
    });
  }
  console.log("[worker] started");
  const { requeued } = await runWorker({ workerId, version, signal: controller.signal });
  console.log(`[worker] stopped; re-queued ${requeued} item(s)`);
}

if (process.argv.includes("--selftest")) {
  selftest()
    .then(() => prisma.$disconnect())
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("worker selftest FAILED:", error.message);
      process.exit(1);
    });
} else {
  main()
    .then(() => prisma.$disconnect())
    .then(() => process.exit(0))
    .catch((error) => {
      console.error("[worker] crashed:", error?.message);
      process.exit(1);
    });
}
