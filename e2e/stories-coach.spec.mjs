// The AI story coach is on by default (owner decision 2026-12-10): saving a quick-capture story opens it with
// the coach drafting. Turning the switch off keeps you on the list and saves the story as written.
import { test, expect } from "./support/fixtures.mjs";

const NOTES = "Our checkout service kept timing out during peak sales. I traced it to a slow query, added an index and a cache, and p99 latency dropped from 4 s to 300 ms.";

test.describe("AI story coach default @ui", () => {
  // These cover the Full (STAR) view's coach; the Simple view is the default since 2026-12-16 (stories-simple.spec).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("cp.storyView", "full"));
  });

  test("on by default: Save opens the story and the coach starts a draft", async ({ page, user }) => {
    void user;
    await page.goto("/stories");
    const coach = page.getByRole("switch", { name: "AI story coach" });
    await expect(coach).toHaveAttribute("aria-checked", "true");
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill(NOTES);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page).toHaveURL(/\/stories\/[^/?]+$/); // the one-shot ?polish=1 is removed once the draft starts
    await expect(page.getByRole("heading", { name: "AI story coach" })).toBeVisible();
  });

  test("switched off: Save stays on the list, and the choice is remembered", async ({ page, user }) => {
    void user;
    await page.goto("/stories");
    const coach = page.getByRole("switch", { name: "AI story coach" });
    await coach.click();
    await expect(coach).toHaveAttribute("aria-checked", "false");
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill(NOTES);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    // Stays on the list and the story is saved as written. (The 8 s toast offering the coach can expire
    // under a loaded test run, so it isn't the check.)
    await expect(page.getByRole("link", { name: /Our checkout service kept timing out/ }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/stories$/);
    await page.reload();
    await expect(page.getByRole("switch", { name: "AI story coach" })).toHaveAttribute("aria-checked", "false");
  });

  test("the coach reviews the raw story, suggests sentences with blanks, and suggests topics", async ({ page, user }) => {
    void user;
    await page.goto("/stories");
    await page.getByPlaceholder("What happened? Rough notes are fine.").fill(`${NOTES} __suggestclaim__`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const panel = page.getByTestId("polish-panel");
    await expect(panel.getByText("Already strong")).toBeVisible();
    await expect(panel.getByText("What an interviewer will miss")).toBeVisible();
    // The invented "30%" in a suggestion is blanked; the topic naming a company the user never mentioned is dropped.
    const suggestions = panel.getByTestId("coach-suggestions");
    await expect(suggestions.getByText("This cut costs by ___ for the team.")).toBeVisible();
    await expect(panel.getByText(/Acme Corp/)).toHaveCount(0);
    await expect(panel.getByTestId("coach-topics").getByText("Tell me about a time you solved a difficult problem.")).toBeVisible();

    // A suggestion goes into the feedback box; Redraft refuses until every blank is filled.
    await suggestions.getByRole("button", { name: "Use in feedback" }).first().click();
    const feedback = panel.getByLabel("Tell the AI what to change (optional)");
    await expect(feedback).toHaveValue(/^Result: As a result, ___ improved from ___ to ___\.$/);
    await panel.getByRole("button", { name: "Redraft" }).click();
    await expect(panel.getByText("Replace each ___ with your own detail, or delete it.")).toBeVisible();
    await feedback.fill("Result: As a result, p99 latency improved from 4 s to 300 ms.");
    await panel.getByRole("button", { name: "Redraft" }).click();
    await expect(panel.getByTestId("polish-round")).toContainText("Round 2");

    // "Write it" starts a new story with that topic above the capture box.
    await panel.getByRole("link", { name: "Write it" }).first().click();
    await expect(page).toHaveURL(/\/stories\?topic=/);
    await expect(page.getByTestId("active-prompt")).toContainText("A time you helped a teammate get unblocked.");
  });
});
