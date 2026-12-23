// Phone layout (UX §1.7, §3; AHA rules 22–23). Runs on both projects; the assertions that only
// make sense on a phone are skipped on desktop.
import { test, expect, board, jobs, addCompany, ghBoard } from "./support/fixtures.mjs";

const isPhone = (testInfo) => testInfo.project.name.startsWith("mobile");

test.describe("phone layout @mobile", () => {
  // Owner decisions 2026-12-16 and 2026-12-23: Skill Mall · Stories · More on the main bar; Today,
  // Jobs and Companies all sit inside More.
  test("bottom tab bar Skill Mall · Stories · More; Today is inside More; Check now reachable and ≥ 44 px", async ({ page, user }, testInfo) => {
    test.skip(!isPhone(testInfo), "phone only");
    const b = ghBoard("mob");
    await board("greenhouse", b.key, { jobs: jobs([1, 2]) });
    await addCompany(user.api, b.url);
    await page.goto("/today");
    const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Stories" }) }).last();
    for (const name of ["Skill Mall", "Stories"]) await expect(nav.getByRole("link", { name })).toBeVisible();
    for (const name of ["Jobs", "Today"]) await expect(nav.getByRole("link", { name })).toHaveCount(0);
    const moreTab = nav.getByRole("button", { name: "More" });
    await expect(moreTab).toBeVisible();
    // Every tab sits on one row inside the viewport (More once wrapped under Today when Stories was added).
    const boxes = await Promise.all([...["Skill Mall", "Stories"].map((name) => nav.getByRole("link", { name }).boundingBox()), moreTab.boundingBox()]);
    const vw = page.viewportSize().width;
    for (const b of boxes) {
      expect(Math.abs(b.y - boxes[0].y)).toBeLessThanOrEqual(1);
      expect(b.x + b.width).toBeLessThanOrEqual(vw + 1);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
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

  test("More menu reaches Jobs, Companies, Profile, Settings and Sign out", async ({ page, user }, testInfo) => {
    test.skip(!isPhone(testInfo), "phone only");
    await page.goto("/today");
    const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Stories" }) }).last();
    await nav.getByRole("button", { name: "More" }).or(nav.getByRole("link", { name: "More" })).tap();
    await expect(page.getByRole("link", { name: "Jobs" }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Companies" }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Profile" }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Settings" }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out" }).filter({ visible: true }).first()).toBeVisible();
    // The close button, a tap on the backdrop and navigation each close the sheet.
    const sheet = page.getByRole("dialog", { name: "More" });
    await page.getByRole("button", { name: "Close menu" }).tap();
    await expect(sheet).toBeHidden();
    await nav.getByRole("button", { name: "More" }).tap();
    await page.mouse.click(20, 120);
    await expect(sheet).toBeHidden();
    await nav.getByRole("button", { name: "More" }).tap();
    await sheet.getByRole("link", { name: "Settings" }).tap();
    await expect(page).toHaveURL(/\/settings/);
    await expect(sheet).toBeHidden();
    await expect(nav.getByRole("button", { name: "More" })).toHaveAttribute("aria-expanded", "false");
  });
});
