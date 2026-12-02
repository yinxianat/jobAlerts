// CareerPlans end-to-end suite (QA-owned). Phase 1a.
// Three processes: the mock job-board server (127.0.0.1:4555), `next dev` on :3100 with its own
// build folder, and the real worker. All use the QA database. `reuseExistingServer` lets you keep
// them running between runs.
//
// The suite talks to the QA database directly (e2e/support/db.mjs) to create users and sessions
// without spending the auth rate limits, and to age timestamps (the 15-minute "checked recently"
// skip, the 10-minute Check now limit) so freshness can be tested without waiting.
import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;
const QA_DB = process.env.QA_DATABASE_URL || `postgresql://${process.env.USER}@localhost:5432/careerplans_qa`;

const appEnv = {
  DATABASE_URL: QA_DB,
  BASE_URL,
  AI_MOCK: "1",
  DEV_EMAIL_LINKS: "1",
  SOURCE_FETCH_ALLOWLIST: "127.0.0.1:4555",
  SOURCE_API_BASE_OVERRIDE: "http://127.0.0.1:4555",
  ADMIN_EMAILS: "qa-admin@example.test",
  NEXT_DIST_DIR: ".next-qa",
  // Never send real email from tests, whatever .env holds.
  SMTP_HOST: "",
  SMTP_USER: "",
  SMTP_PASS: "",
  SMTP_USERNAME: "",
  SMTP_PASSWORD: "",
};

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.mjs$/,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "e2e/.results/results.json" }], ["html", { open: "never", outputFolder: "e2e/.report" }]],
  outputDir: "e2e/.results/artifacts",
  globalSetup: "./e2e/support/warmup.mjs",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
  },
  projects: [
    { name: "desktop-chromium", testIgnore: /late\//, use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
    // iPhone 13 geometry + touch. UI specs only (API/backend specs run once, on desktop).
    { name: "mobile-webkit", testIgnore: /late\//, use: { ...devices["iPhone 13"] }, grep: /@ui|@mobile/ },
    // Runs last and alone: it deletes today's scheduled run, pauses every other source and demotes
    // other admins, which would disturb the parallel specs.
    { name: "late-serial", testMatch: /late\/.*\.spec\.mjs$/, dependencies: ["desktop-chromium", "mobile-webkit"], fullyParallel: false, use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: [
    {
      command: "node e2e/support/source-mock-server.mjs",
      url: "http://127.0.0.1:4555/__health",
      reuseExistingServer: true,
      timeout: 20_000,
    },
    {
      command: `npx next dev -p ${PORT}`,
      url: `${BASE_URL}/api/health`,
      reuseExistingServer: true,
      timeout: 180_000,
      env: appEnv,
    },
    {
      command: "node e2e/support/run-worker.mjs",
      url: "http://127.0.0.1:4556/",
      reuseExistingServer: true,
      timeout: 60_000,
      env: appEnv,
    },
  ],
});
