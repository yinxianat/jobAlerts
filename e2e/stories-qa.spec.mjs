// Coach Q&A (owner request 2026-12-10): the coach asks follow-up questions, the user answers, asks for a
// rephrase, saves it, and the next draft uses the answer.
import { test, expect } from "./support/fixtures.mjs";

const NOTES = "Our checkout service kept timing out during peak sales. I traced it to a slow query and added an index and a cache.";

test.describe("coach questions @ui", () => {
  // These cover the Full (STAR) view's coach; the Simple view is the default since 2026-12-16 (stories-simple.spec).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("cp.storyView", "full"));
  });

  test("answer a coach question, rephrase it, save it, and put it into the draft", async ({ page, user }) => {
    void user;
    await page.goto("/stories");
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill(NOTES);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const qa = page.getByTestId("coach-qa");
    // The first draft's question shows up in Coach questions.
    const first = qa.getByTestId("coach-question").filter({ hasText: "What changed because of your work?" });
    await expect(first).toBeVisible();

    await first.getByRole("button", { name: "Answer" }).click();
    await first.getByLabel("Your answer").fill("p99 latency dropped from 4 s to 300 ms");
    await first.getByRole("button", { name: "Help me rephrase" }).click();
    const wording = first.getByLabel("Coach's wording (you can edit it)");
    await expect(wording).toHaveValue(/^In short: p99 latency dropped from 4 s to 300 ms\.$/);
    await first.getByRole("button", { name: "Save this version" }).click();

    const saved = qa.getByTestId("coach-answer");
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText("In short: p99 latency dropped");
    await saved.getByText("Your original words").click();
    await expect(saved).toContainText("p99 latency dropped from 4 s to 300 ms");
    await expect(qa.getByTestId("coach-question").filter({ hasText: "What changed because of your work?" })).toHaveCount(0);

    // Ask for more questions; skip one.
    await qa.getByRole("button", { name: "Ask me more questions" }).click();
    await expect(qa.getByTestId("coach-question")).toHaveCount(3);
    const skipMe = qa.getByTestId("coach-question").first();
    const skippedText = await skipMe.locator("p").first().textContent();
    await skipMe.getByRole("button", { name: "Skip" }).click();
    await expect(qa.getByTestId("coach-question").filter({ hasText: skippedText })).toHaveCount(0);

    // The saved answer survives a reload and goes into the next draft.
    await page.reload();
    await expect(page.getByTestId("coach-answer")).toHaveCount(1);
    await page.getByRole("button", { name: "Update the draft with my answers" }).click();
    await expect(page.getByTestId("polish-round")).toContainText("Round 2");
  });
});
