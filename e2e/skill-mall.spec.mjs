// Skill Mall v1 (owner request 2026-12-16): the home page. Browse cards, add one to the cart, open it, learn
// the words (save one to My phrases), get an AI sample from your own stories (AI_MOCK), start a story from it,
// save it with coaching, and see the coach's card fit with a suggested card you can add. Phone + desktop.
// Screenshots go to e2e/.results/skill-mall-*.png for the owner review.
import { test, expect } from "./support/fixtures.mjs";

test.describe("skill mall @ui", () => {
  test("home → card → sample from my story → record → coach fit → add the suggested card", async ({ page, user }, info) => {
    void user;
    const shot = (name) => page.screenshot({ path: `e2e/.results/skill-mall-${info.project.name}-${name}.png`, fullPage: true });

    // One existing story, so the sample has something to draw from.
    await page.goto("/stories");
    await page.getByRole("switch", { name: "AI story coach" }).click(); // off: stay on the list
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill("Checkout timed out at peak. I added an index and a cache.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("link", { name: /Checkout timed out at peak/ }).first()).toBeVisible();

    // The home is the Skill Mall.
    await page.goto("/");
    await expect(page).toHaveURL(/\/mall$/);
    await expect(page.getByRole("heading", { level: 1, name: "Skill Mall" })).toBeVisible();
    const leadership = page.getByTestId("mall-card").filter({ hasText: "Leadership" });
    await leadership.getByRole("button", { name: "Add Leadership to my cart" }).click();
    await expect(page.getByTestId("mall-cart").getByText("Leadership")).toBeVisible();
    await shot("1-home");

    await leadership.getByRole("link").first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Leadership" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove Leadership from my cart" })).toBeVisible();
    const phrases = page.getByTestId("card-phrases");
    await expect(phrases.getByText("I led a team of … to …")).toBeVisible();
    await expect(page.getByText(/[\u4e00-\u9fff]/)).toHaveCount(0); // owner 2026-12-16: no Chinese in the mall
    await phrases.getByRole("button", { name: "Save I set a clear goal and broke it into milestones. to My phrases" }).click();
    await expect(phrases.getByTestId("card-phrase").filter({ hasText: "I set a clear goal" }).getByText("Saved")).toBeVisible();

    // AI sample from my own story; facts I didn't give are blanks.
    const sample = page.getByTestId("card-sample");
    await sample.getByRole("button", { name: "Make a sample from my stories" }).click();
    await expect(sample.getByTestId("card-sample-text")).toContainText("I took the lead on the fix and ___");
    await expect(sample.getByRole("link", { name: "Checkout timed out at peak" })).toBeVisible();
    await shot("2-card");

    // Start a story from the sample: blanks must be filled before saving.
    await sample.getByRole("button", { name: "Start my story from this" }).click();
    const recorder = page.getByTestId("card-recorder");
    await expect(recorder.getByText("Fill in each ___")).toBeVisible();
    await expect(recorder.getByRole("button", { name: "Save and get coaching" })).toBeDisabled();
    await recorder.getByLabel("Your story (your own words)").fill("We argued about the design for the checkout fix. I listened and we agreed. __offcard__");
    await recorder.getByRole("button", { name: "Save and get coaching" }).click();

    // The story opens in the simple view with the coach checking it against Leadership.
    await expect(page).toHaveURL(/\/stories\/[^/?]+$/);
    const fit = page.getByTestId("rephrase-fit");
    await expect(fit.getByText("This sounds more like Conflict.")).toBeVisible();
    await shot("3-fit");
    await fit.getByRole("button", { name: "Also add to Conflict" }).click();
    await expect(page.getByText("Added to Conflict.").first()).toBeVisible();
    await expect(page.getByTestId("story-cards").getByRole("link", { name: "Conflict" })).toBeVisible();
    await expect(page.getByTestId("story-cards").getByRole("link", { name: "Leadership" })).toBeVisible();

    // Both cards now count the story.
    await page.goto("/mall");
    await expect(page.getByTestId("mall-card").filter({ hasText: "Conflict" })).toContainText("Started · 1 story");
  });
});
