// Phone layout (UX §1.7, §3; AHA rules 22–23). Runs on both projects; the assertions that only
// make sense on a phone are skipped on desktop.
import { test, expect, board, jobs, addCompany, ghBoard } from "./support/fixtures.mjs";

const isPhone = (testInfo) => testInfo.project.name.startsWith("mobile");

test.describe("phone layout @mobile", () => {
  test("bottom tab bar Today · Jobs · Companies · More; Check now reachable and ≥ 44 px", async ({ page, user }, testInfo) => {
    test.skip(!isPhone(testInfo), "phone only");
    const b = ghBoard("mob");
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    await addCompany(user.api, b.url);
    await page.goto("/today");
    const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Jobs" }) }).last();
    for (const name of ["Today", "Jobs", "Companies"]) await expect(nav.getByRole("link", { name })).toBeVisible();
    await expect(nav.getByRole("button", { name: "More" }).or(nav.getByRole("link", { name: "More" }))).toBeVisible();
    const check = page.getByRole("button", { name: "Check now" });
    await expect(check).toBeInViewport();
    const box = await check.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    // The active username is visible on the phone too (UX §3).
    await expect(page.getByText(user.username).filter({ visible: true }).first()).toBeVisible();
    // No horizontal scrolling.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("AHA rule 22: the undo toast still expires after a tap on touch devices", async ({ page, user }, testInfo) => {
    test.skip(!isPhone(testInfo), "phone only");
    const b = ghBoard("mob");
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    await addCompany(user.api, b.url);
    await user.api.post("/api/today/mark-seen", {});
    await page.goto("/jobs");
    await page.getByRole("button", { name: "Save Software Engineer 1" }).tap();
    const toast = page.getByRole("button", { name: "Undo" });
    await expect(toast).toBeVisible();
    // A tap on the toast text emulates mouseenter on WebKit; the timer must keep running.
    await page.getByText("Saved.", { exact: true }).filter({ visible: true }).first().tap();
    await expect(toast).toBeHidden({ timeout: 8_000 });
  });

  test("job detail: the status control and its save button are reachable on a phone", async ({ page, user }, testInfo) => {
    test.skip(!isPhone(testInfo), "phone only");
    const b = ghBoard("mob");
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    await addCompany(user.api, b.url);
    await page.goto("/jobs");
    await page.getByRole("link", { name: "Software Engineer 1", exact: true }).tap();
    await expect(page.getByText("Seen", { exact: true }).first()).toBeVisible();
    await page.getByRole("radio", { name: "Saved" }).tap();
    const save = page.getByRole("button", { name: "Move to Saved" });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await save.tap();
    await expect.poll(async () => (await user.api.get("/api/jobs?tab=saved")).json.counts.saved).toBe(1);
  });

  test("More menu reaches Profile, Settings and Sign out", async ({ page, user }, testInfo) => {
    test.skip(!isPhone(testInfo), "phone only");
    await page.goto("/today");
    const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Jobs" }) }).last();
    await nav.getByRole("button", { name: "More" }).or(nav.getByRole("link", { name: "More" })).tap();
    await expect(page.getByRole("link", { name: "Profile" }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Settings" }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" }).filter({ visible: true }).first()).toBeVisible();
  });
});
