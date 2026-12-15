// English practice (owner request 2026-12-15): from a story, make a simple English version (AI_MOCK fixture),
// save a key phrase, climb the practice ladder by typing, ask "How do I say…?", and review the phrase in
// My phrases. Screenshots go to e2e/.results/english-practice-*.png for the owner review.
import { test, expect } from "./support/fixtures.mjs";

const NOTES = "Checkout timed out at peak. I added an index and a cache. Latency went back to normal.";

test.describe("english practice @ui", () => {
  test("make an English version, practice it, save and review a phrase", async ({ page, user }, info) => {
    void user;
    const shot = (name) => page.screenshot({ path: `e2e/.results/english-practice-${info.project.name}-${name}.png`, fullPage: true });

    await page.goto("/stories");
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill(NOTES);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/\/stories\/[a-z0-9]+/);

    await page.getByTestId("english-practice-entry").getByRole("link", { name: "Practice in English" }).click();
    await expect(page.getByRole("heading", { name: "Practice in English" })).toBeVisible();
    await expect(page.getByLabel("Your story, your way")).toHaveValue(NOTES);
    await shot("1-source");

    await page.getByRole("button", { name: "Make my English version" }).click();
    const english = page.getByTestId("practice-english");
    await expect(english.getByText("I added an index and a cache.", { exact: true })).toBeVisible();
    await expect(english.getByText("（意思）I added an index and a cache.")).toBeVisible();
    const phrase = english.getByTestId("practice-phrase").filter({ hasText: "I added an" });
    await phrase.getByRole("button", { name: "Save" }).click();
    await expect(phrase.getByText("Saved")).toBeVisible();
    // Once there's a version, the source folds into a summary bar with "Edit your words".
    await expect(page.getByTestId("practice-source-summary")).toBeVisible();
    await expect(page.getByLabel("Your story, your way")).toHaveCount(0);
    await shot("2-english");

    // Ladder: step 1 passes with the full text; the blanks step shows the meaning in place of the phrase.
    const ladder = page.getByTestId("practice-ladder");
    await ladder.getByLabel("What you said (you can also type)").fill(NOTES);
    await ladder.getByRole("button", { name: "Check", exact: true }).click();
    await expect(ladder.getByTestId("practice-result")).toContainText("Well done: 3 of 3 key phrases.");
    await ladder.getByRole("button", { name: "Next: Fill the blanks" }).click();
    await expect(ladder.getByText("（短语）I added an")).toBeVisible();
    await ladder.getByLabel("What you said (you can also type)").fill("Checkout timed out. Latency went back.");
    await ladder.getByRole("button", { name: "Check", exact: true }).click();
    await expect(ladder.getByTestId("practice-result")).toContainText("2 of 3 key phrases. You're getting there.");
    await expect(ladder.getByTestId("practice-result")).toContainText("→ I added an");
    await shot("3-ladder");

    // Progress survives a reload: step 1 is ticked.
    await page.reload();
    await expect(page.getByTestId("practice-ladder").getByRole("button", { name: "Read aloud (done)" })).toBeVisible();
    // ...and so is the saved phrase.
    await expect(page.getByTestId("practice-english").getByTestId("practice-phrase").filter({ hasText: "I added an" }).getByText("Saved")).toBeVisible();
    // The version is remade elsewhere (another tab): a check on the old page loads the new one, keeps the
    // words, and the next check saves.
    const storyId = page.url().match(/\/stories\/([^/]+)\/practice/)[1];
    const origin = new URL(page.url()).origin;
    const remade = await page.request.post(`/api/stories/${storyId}/practice`, { headers: { origin }, data: { source: NOTES, helpLang: "zh" } });
    expect(remade.ok()).toBe(true);
    const ladder2 = page.getByTestId("practice-ladder");
    await ladder2.getByRole("button", { name: /Read aloud/ }).click();
    await ladder2.getByLabel("What you said (you can also type)").fill(NOTES);
    await ladder2.getByRole("button", { name: "Check", exact: true }).click();
    await expect(ladder2.getByText("Your English version changed (maybe in another tab)")).toBeVisible();
    await expect(ladder2.getByLabel("What you said (you can also type)")).toHaveValue(NOTES);
    await ladder2.getByRole("button", { name: "Check", exact: true }).click();
    await expect(ladder2.getByTestId("practice-result")).toContainText("Well done: 3 of 3 key phrases.");
    await expect(ladder2.getByRole("button", { name: "Read aloud (done)" })).toBeVisible();
    // Edit your words opens the source again.
    await page.getByTestId("practice-source-summary").getByRole("button", { name: "Edit your words" }).click();
    await expect(page.getByLabel("Your story, your way")).toHaveValue(NOTES);

    // How do I say…?
    const say = page.getByTestId("practice-say");
    await say.getByLabel("Word or phrase").fill("主导");
    await say.getByRole("button", { name: "Ask" }).click();
    await expect(say.getByText("take ownership of")).toBeVisible();
    await shot("4-say");

    // My phrases: review the saved phrase.
    await page.goto("/stories/phrases");
    const review = page.getByTestId("phrase-review");
    await expect(review.getByText("（短语）I added an")).toBeVisible();
    await review.getByRole("button", { name: "Show the English" }).click();
    await expect(review.getByText("I added an", { exact: true })).toBeVisible();
    await shot("5-phrases");
    await review.getByRole("button", { name: "Good" }).click();
    const done = page.getByTestId("phrases-done");
    await expect(done).toBeVisible();
    // Extra practice of cards that aren't due: works, and doesn't change their schedule.
    await done.getByRole("button", { name: "Practice 10 more" }).click();
    await expect(review).toContainText("(extra practice)");
    await review.getByRole("button", { name: "Show the English" }).click();
    await review.getByRole("button", { name: "Easy" }).click();
    await expect(done).toContainText("Extra practice doesn't change when they come back.");
    await expect(page.getByText("All saved phrases (1)")).toBeVisible();
    await page.getByRole("button", { name: "Delete I added an" }).click();
    await expect(page.getByText("No phrases yet")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to my stories" })).toBeVisible();
  });
});
