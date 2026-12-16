// Skill Mall "Sample stories" tab (owner request 2026-12-16): from the home, open Sample stories, type a goal, make
// sample people like the user (AI_MOCK), switch person, see their highlighted cards, and "Tell my version" opens the
// card with the story's question ready. Phone + desktop. Screenshots go to e2e/.results/skill-mall-samples-*.png.
import { test, expect } from "./support/fixtures.mjs";

test.describe("skill mall sample stories @ui", () => {
  test("Sample stories tab → make people like me → read a story → tell my version", async ({ page, user }, info) => {
    void user;
    const shot = (name) => page.screenshot({ path: `e2e/.results/skill-mall-samples-${info.project.name}-${name}.png`, fullPage: true });

    await page.goto("/mall");
    const tabs = page.getByTestId("mall-tabs");
    await expect(tabs.getByRole("link", { name: "Cards" })).toHaveAttribute("aria-current", "page");
    await tabs.getByRole("link", { name: "Sample stories" }).click();
    await expect(page).toHaveURL(/\/mall\/samples$/);
    await expect(tabs.getByRole("link", { name: "Sample stories" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("samples-empty")).toBeVisible();

    await page.getByLabel("Your career goal (optional)").fill("Become a tech lead");
    await page.getByRole("button", { name: "Make sample stories" }).click();
    // The worker writes the set in the background; the page checks back until it is ready.
    await expect(page.getByTestId("samples-fictional")).toContainText("made-up people", { timeout: 30_000 });
    const person = page.getByTestId("sample-person");
    await expect(person.getByRole("heading", { level: 2, name: "Maya R." })).toBeVisible();
    await expect(person).toContainText("Software Engineer");
    await expect(person.getByTestId("sample-highlights").getByRole("link").first()).toBeVisible();
    await expect(person.getByTestId("sample-story")).toHaveCount(2);
    await shot("1-person");

    // A step ahead on my goal.
    await page.getByRole("group", { name: "Choose a person" }).getByRole("button", { name: /Priya S\./ }).click();
    await expect(person.getByRole("heading", { level: 2, name: "Priya S." })).toBeVisible();
    await expect(person).toContainText("Senior Software Engineer");
    await expect(person).toContainText("Goal: Become a tech lead");

    // The set is saved: it's still there after a reload, with the goal.
    await page.reload();
    await expect(page.getByLabel("Your career goal (optional)")).toHaveValue("Become a tech lead");
    await expect(page.getByRole("button", { name: "Make new sample stories" })).toBeVisible();

    // Tell my version: the story's main card opens with its question chosen.
    const first = page.getByTestId("sample-story").first();
    const mainCard = (await first.getByRole("link").first().innerText()).split("·")[0].trim();
    await first.getByRole("link", { name: "Tell my version" }).click();
    await expect(page.getByRole("heading", { level: 1, name: mainCard })).toBeVisible();
    await expect(page.getByTestId("card-recorder").getByLabel("Question")).toHaveValue("Tell me about a time you made a hard call.");
    await shot("2-tell-mine");
  });
});
