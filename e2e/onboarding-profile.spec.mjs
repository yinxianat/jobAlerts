// Onboarding (UX §6), Profile (UX §14) and Settings devices. Onboarding step 2 and the profile
// re-score both wait on queued work (QA-9).
import { test, expect, board, jobs, ghBoard, addCompany, api, qa9Workaround } from "./support/fixtures.mjs";
import { mintSession } from "./support/db.mjs";

test.describe("Onboarding, Profile, Settings @ui", () => {
  test.use({ userOptions: { onboarded: false, profile: false } });

  test("[QA-9] onboarding: roles → add a company by link → 'Your first check is running' → Today", async ({ page, user }) => {
    const b = ghBoard("onb");
    await board("greenhouse", b.key, { jobs: jobs([1, 2]), companyName: "Onboard QA" });
    await qa9Workaround(page);
    await page.goto("/onboarding");
    await expect(page.getByRole("heading", { name: "What roles are you looking for?" })).toBeVisible();
    await page.getByRole("textbox", { name: "Job titles" }).fill("Software Engineer");
    await page.getByRole("textbox", { name: "Job titles" }).press("Enter");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Add a company to watch." })).toBeVisible();
    await page.getByLabel("Hiring page link").fill(b.url);
    await page.getByRole("button", { name: "Check this page" }).click();
    await page.getByRole("button", { name: /Add Onboard QA/ }).click({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Your first check is running." })).toBeVisible();
    await expect(page.getByText(/Found \d+ roles?, \d+ match/)).toBeVisible({ timeout: 45_000 });
  });

  test("onboarding can be skipped and doesn't come back", async ({ page, user }) => {
    await page.goto("/onboarding");
    await page.getByRole("button", { name: "Skip setup" }).click();
    // Owner decision 2026-12-23: Skip lands on the Skill Mall, the app's home.
    await expect(page).toHaveURL(/\/mall$/);
    await page.goto("/today");
    await expect(page).toHaveURL(/\/today/);
  });

  test("[QA-9] profile save says 'Saved ✓. Re-scoring your matches…' and then finishes", async ({ page, user }) => {
    const b = ghBoard("prof");
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    await addCompany(user.api, b.url);
    await page.goto("/profile");
    await page.getByRole("textbox", { name: "Job titles" }).fill("Software Engineer");
    await page.getByRole("textbox", { name: "Job titles" }).press("Enter");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved ✓. Re-scoring your matches…").or(page.getByText("Saved ✓. Your matches are up to date."))).toBeVisible();
    await expect(page.getByText("Saved ✓. Your matches are up to date.")).toBeVisible({ timeout: 30_000 });
  });

  test("settings: devices list, sign out everywhere else", async ({ page, user }) => {
    const second = api(await mintSession(user.id));
    expect((await second.get("/api/auth/me")).status).toBe(200);
    await page.goto("/settings");
    await expect(page.getByText(/Devices/).first()).toBeVisible();
    await page.getByRole("button", { name: /Sign out everywhere else|Sign out other devices/ }).click();
    const confirm = page.getByRole("dialog").getByRole("button", { name: /Sign out/ });
    if (await confirm.count()) await confirm.click();
    await expect.poll(async () => (await second.get("/api/auth/me")).status).toBe(401);
    expect((await user.api.get("/api/auth/me")).status).toBe(200); // this browser stays signed in
  });
});
