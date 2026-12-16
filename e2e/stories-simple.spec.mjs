// Simple story view (owner request 2026-12-16): the default. Saving a quick-capture story opens it with the AI
// coach rephrasing (AI_MOCK fixture): a suggested title, better wordings and a final draft. Saving stores the
// title and the final version; the user's words are kept. "Full (STAR)" shows everything and is remembered.
// Screenshots go to e2e/.results/stories-simple-*.png for the owner review.
import { test, expect } from "./support/fixtures.mjs";

const NOTES = "Checkout timed out at peak. I added a index and a cache.";

test.describe("simple story view @ui", () => {
  test("record, rephrase with the coach, save the title and final version, then go Full", async ({ page, user }, info) => {
    void user;
    const shot = (name) => page.screenshot({ path: `e2e/.results/stories-simple-${info.project.name}-${name}.png`, fullPage: true });
    await page.goto("/stories");
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill(NOTES);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/\/stories\/[^/?]+$/); // the one-shot ?rephrase=1 is removed once it starts

    // Simple view: no STAR, no month, no tags.
    await expect(page.getByRole("radio", { name: "Simple" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("button", { name: "Shape it for interviews (STAR)" })).toHaveCount(0);
    await expect(page.getByText("When did it happen?")).toHaveCount(0);

    const result = page.getByTestId("rephrase-result");
    await expect(result.getByLabel("Suggested title")).toHaveValue("Checkout timed out at peak");
    const wordings = result.getByTestId("rephrase-wordings");
    await expect(wordings.getByText("I added a index and a cache.")).toBeVisible();
    await expect(wordings.getByText("I added an index and a cache.")).toBeVisible();
    await expect(result.getByLabel("Final draft (you can edit it)")).toHaveValue("Checkout timed out at peak. I added an index and a cache.");
    await shot("1-coach");

    await result.getByLabel("Suggested title").fill("Fixing checkout timeouts at peak");
    await result.getByRole("button", { name: "Save title and final version" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Fixing checkout timeouts at peak" })).toBeVisible();
    await expect(result).toHaveCount(0);
    await expect(page.getByLabel("Final version", { exact: true })).toHaveValue("Checkout timed out at peak. I added an index and a cache.");
    await expect(page.getByLabel("Your story (your own words)")).toHaveValue(NOTES);
    await expect(page.getByText("All changes saved.")).toBeVisible();
    await shot("2-saved");

    // Saved for real, and the list card shows the final version.
    await page.reload();
    await expect(page.getByLabel("Final version", { exact: true })).toHaveValue("Checkout timed out at peak. I added an index and a cache.");

    // Full (STAR) shows everything and is remembered.
    await page.getByRole("radio", { name: "Full (STAR)" }).click();
    await expect(page.getByRole("button", { name: "Shape it for interviews (STAR)" })).toBeVisible();
    await expect(page.getByLabel("Final version", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("radio", { name: "Full (STAR)" })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("radio", { name: "Simple" }).click();
    await page.goto("/stories");
    await expect(page.getByRole("link", { name: /Fixing checkout timeouts at peak/ }).first()).toBeVisible();
    await expect(page.getByText("Checkout timed out at peak. I added an index and a cache.").first()).toBeVisible();
  });

  test("flags a fact that isn't in your words, and asks before leaving an edited draft", async ({ page, user }) => {
    void user;
    await page.goto("/stories");
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill(`${NOTES} __rephraseclaim__`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const result = page.getByTestId("rephrase-result");
    await expect(result.getByText("Check these before you save")).toBeVisible();
    await expect(result.getByText(/“30%”/)).toBeVisible();
    await result.getByLabel("Final draft (you can edit it)").fill("Checkout timed out at peak. I added an index and a cache.");
    await page.getByRole("link", { name: "Stories", exact: true }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
});
