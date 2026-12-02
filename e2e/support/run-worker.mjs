// QA-owned: runs the real worker (scripts/worker.mjs) and exposes a readiness port (4556) so
// Playwright's webServer can wait for it and stop it. Stopping this process stops the worker.
import { spawn } from "node:child_process";
import http from "node:http";

const child = spawn(process.execPath, ["--env-file-if-exists=.env", "scripts/worker.mjs"], { stdio: "inherit", env: process.env });
const server = http.createServer((req, res) => {
  res.writeHead(child.exitCode === null ? 200 : 503);
  res.end(child.exitCode === null ? "worker running" : "worker exited");
});
server.listen(Number(process.env.WORKER_READY_PORT || 4556), "127.0.0.1");
const stop = () => {
  child.kill("SIGTERM");
  setTimeout(() => process.exit(0), 20_000).unref();
};
child.on("exit", (code) => {
  console.log(`[run-worker] worker exited ${code}`);
  server.close();
  process.exit(code ?? 0);
});
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, stop);
