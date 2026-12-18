// Skill Mall "Job prep" tab (owner request 2026-12-18): paste (and speak) a job description with company details,
// make the prep (AI_MOCK, real worker), read what the job wants and the questions, pick a candidate and read their
// answers with highlighted key phrases, ask for a new answer and a new candidate, then delete the prep.
// Phone + desktop. Screenshots go to e2e/.results/skill-mall-prep-*.png.
import { test, expect } from "./support/fixtures.mjs";

const FAKE_SPEECH = () => {
  window.__speech = [];
  class FakeRecognition {
    start() {
      setTimeout(() => {
        this.onstart?.();
        const said = window.__speech.shift() ?? "";
        const result = Object.assign([{ transcript: said, confidence: 0.9 }], { isFinal: true });
        this.onresult?.({ resultIndex: 0, results: [result] });
      }, 30);
    }
    stop() {
      setTimeout(() => this.onend?.(), 10);
    }
    abort() {
      this.stop();
    }
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
};

const JD = "Senior Backend Engineer at Acme\nWe build payment APIs in Java and Kafka on AWS. You will own services end to end, mentor two engineers, and keep releases safe.";

test.describe("skill mall job prep @ui", () => {
  test("paste and speak a job → questions → candidates' answers → new answer → new candidate → delete", async ({ page, user }, info) => {
    void user;
    const shot = (name) => page.screenshot({ path: `e2e/.results/skill-mall-prep-${info.project.name}-${name}.png`, fullPage: true });
    await page.addInitScript(FAKE_SPEECH);

    await page.goto("/mall");
    const tabs = page.getByTestId("mall-tabs");
    await tabs.getByRole("link", { name: "Job prep" }).click();
    await expect(page).toHaveURL(/\/mall\/prep$/);
    await expect(tabs.getByRole("link", { name: "Job prep" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("prep-empty")).toBeVisible();

    // Too short: a clear message on the box, nothing sent.
    const box = page.getByLabel("Job description and company details");
    await box.fill("Backend job");
    await page.getByRole("button", { name: "Make interview prep" }).click();
    await expect(page.getByTestId("prep-form")).toContainText("Paste the whole job description");

    // Paste the post, then speak what the recruiter said; it goes after the text.
    await box.fill(JD);
    await page.evaluate((t) => window.__speech.push(t), "The recruiter said there is a system design round.");
    await page.getByRole("button", { name: "Speak the details" }).click();
    const voice = page.getByTestId("voice-input").filter({ has: page.getByRole("button", { name: "Stop" }) });
    await expect(voice.getByTestId("voice-live")).toContainText("system design round");
    await voice.getByRole("button", { name: "Stop" }).click();
    await page.getByRole("button", { name: "Add to job details" }).click();
    await expect(box).toHaveValue(`${JD} The recruiter said there is a system design round.`);
    await shot("1-form");

    await page.getByRole("button", { name: "Make interview prep" }).click();
    await expect(page).toHaveURL(/\/mall\/prep\/[a-z0-9]+$/);
    // The worker writes it in the background; the page checks back until it is ready.
    await expect(page.getByTestId("prep-title")).toHaveText("Senior Backend Engineer · Acme", { timeout: 30_000 });
    await expect(page.getByTestId("prep-analysis")).toContainText("What this job wants");
    await expect(page.getByTestId("prep-must")).toContainText("APIs");
    await expect(page.getByTestId("prep-question")).toHaveCount(8);
    await expect(page.getByTestId("prep-question").first()).toContainText("Why they ask:");
    await expect(page.getByTestId("prep-question").first()).toContainText("A strong answer shows:");
    await expect(page.getByTestId("prep-question").first().getByRole("link", { name: "Conflict" })).toBeVisible();

    // Candidates: made-up, three of them, each answers every question with highlighted key phrases.
    await expect(page.getByTestId("prep-fictional")).toContainText("made-up people", { timeout: 30_000 });
    const picks = page.getByRole("group", { name: "Candidates" }).getByRole("button");
    await expect(picks).toHaveCount(3);
    const candidate = page.getByTestId("prep-candidate");
    await expect(candidate.getByRole("heading", { level: 3, name: "Nadia F." })).toBeVisible();
    await expect(candidate.getByTestId("prep-prepared")).toContainText("How they prepared:");
    const answers = candidate.getByTestId("prep-answer");
    await expect(answers).toHaveCount(8);
    await expect(answers.first().getByTestId("key-phrase").first()).toHaveText("so I measured first");
    await shot("2-prep");

    // Pick another candidate, ask for a new answer to question 3.
    await picks.filter({ hasText: "Owen T." }).click();
    await expect(candidate.getByRole("heading", { level: 3, name: "Owen T." })).toBeVisible();
    await candidate.getByRole("button", { name: "New answer to question 3" }).click();
    await expect(answers.nth(2).getByTestId("prep-answer-text")).toContainText("This time I'll tell a different story", { timeout: 30_000 });
    await expect(answers.nth(1).getByTestId("prep-answer-text")).not.toContainText("This time");

    // A new candidate in Owen's place.
    await candidate.getByRole("button", { name: "New candidate instead of Owen T." }).click();
    await expect(picks.filter({ hasText: "Jon P." })).toBeVisible({ timeout: 30_000 });
    await expect(picks).toHaveCount(3);
    await expect(picks.filter({ hasText: "Owen T." })).toHaveCount(0);

    // Saved: still there after a reload, and in the list.
    await page.reload();
    await expect(page.getByTestId("prep-question")).toHaveCount(8);
    await page.getByRole("link", { name: "← All job preps" }).click();
    await expect(page.getByTestId("prep-row")).toHaveCount(1);
    await expect(page.getByTestId("prep-row")).toContainText("8 questions · 3 candidates");

    // Delete it from its page.
    await page.getByTestId("prep-row").getByRole("link").click();
    await page.getByRole("button", { name: "Delete this job prep" }).click();
    await page.getByRole("group", { name: "Delete this job prep?" }).getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/mall\/prep$/);
    await expect(page.getByTestId("prep-empty")).toBeVisible();
  });

  test("a prep that fails says why and offers Try again", async ({ page, user }) => {
    void user;
    await page.goto("/mall/prep");
    await page.getByLabel("Job description and company details").fill(`${JD}\n__noquestions__`);
    await page.getByRole("button", { name: "Make interview prep" }).click();
    const failed = page.getByTestId("prep-failed");
    await expect(failed).toContainText("usable result", { timeout: 30_000 });
    await expect(failed.getByRole("button", { name: /Try again/ })).toBeVisible();
  });
});
