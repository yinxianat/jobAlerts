// Skill Mall "Daily talk" tab (owner request 2026-12-21): make a room (industry, product, spoken product details, role),
// today's talk starts on its own (AI_MOCK, real worker), read the people's messages with highlighted key phrases, ask
// a question and see them answer you and talk on, edit the room, then delete it. Also: a talk that fails says why and
// offers Try again. Phone + desktop. Screenshots go to e2e/.results/skill-mall-talk-*.png.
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

test.describe("skill mall daily talk @ui", () => {
  test("make a room → today's talk → ask a question → they answer and talk on → edit → delete", async ({ page, user }, info) => {
    void user;
    const shot = (name) => page.screenshot({ path: `e2e/.results/skill-mall-talk-${info.project.name}-${name}.png`, fullPage: true });
    await page.addInitScript(FAKE_SPEECH);

    await page.goto("/mall");
    const tabs = page.getByTestId("mall-tabs");
    await tabs.getByRole("link", { name: "Daily talk" }).click();
    await expect(page).toHaveURL(/\/mall\/talk$/);
    await expect(tabs.getByRole("link", { name: "Daily talk" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Start your first AI chat room" })).toBeVisible();
    await expect(page.getByTestId("talk-no-people")).toContainText("the AI brings guests");

    // Nothing filled in: a clear message, nothing sent.
    const form = page.getByTestId("talk-room-form");
    await form.getByRole("button", { name: "Make room and start today's talk" }).click();
    await expect(form).toContainText("Fill in at least one box");

    await form.getByLabel("Industry").fill("Fintech");
    await form.getByLabel("Product (yours or theirs)").fill("ATM network");
    await page.evaluate((t) => window.__speech.push(t), "Cash withdrawals for a bank's ATMs with Kafka.");
    await form.getByRole("button", { name: "Speak about the product" }).click();
    const voice = page.getByTestId("voice-input").filter({ has: page.getByRole("button", { name: "Stop" }) });
    await expect(voice.getByTestId("voice-live")).toContainText("Cash withdrawals");
    await voice.getByRole("button", { name: "Stop" }).click();
    await form.getByRole("button", { name: "Add to product details" }).click();
    await expect(form.getByLabel("About the product (optional)")).toHaveValue("Cash withdrawals for a bank's ATMs with Kafka.");
    await form.getByLabel("Role").fill("Senior Software Engineer");
    await shot("1-room");
    await form.getByRole("button", { name: "Make room and start today's talk" }).click();

    // The room opens and today's talk starts on its own; the worker writes it.
    await expect(page).toHaveURL(/\/mall\/talk\/[a-z0-9]+$/);
    await expect(page.getByTestId("talk-room-name")).toHaveText("Fintech · ATM network");
    const messages = page.getByTestId("talk-message");
    await expect(messages).toHaveCount(6, { timeout: 30_000 });
    await expect(page.getByTestId("talk-topic")).not.toBeEmpty();
    await expect(page.getByTestId("talk-speakers").getByRole("listitem")).toHaveCount(3);
    await expect(page.getByTestId("talk-speakers")).toContainText("guest");
    await expect(page.getByTestId("talk-fictional")).toContainText("made-up people");
    await expect(messages.first()).toContainText("ATM network");
    await expect(messages.first().getByTestId("key-phrase")).toHaveText("I owned the fix from the alert to the release");
    await expect(messages.first().getByTestId("talk-phrases").getByRole("button", { name: /Save/ }).first()).toBeVisible();

    // Empty message: a clear message on the box.
    const compose = page.getByTestId("talk-compose");
    await compose.getByRole("button", { name: "Send" }).click();
    await expect(compose).toContainText("Type or speak your question or comment first.");

    // Ask: the question shows at once, then they answer you first and talk on.
    await compose.getByLabel("Ask or comment").fill("How do I explain an ATM outage that was my fault?");
    await compose.getByRole("button", { name: "Send" }).click();
    await expect(page.locator('[data-testid="talk-message"][data-by="you"]')).toContainText("ATM outage that was my fault");
    await expect(compose.getByLabel("Ask or comment")).toHaveValue("");
    await expect(messages).toHaveCount(11, { timeout: 30_000 });
    await expect(messages.nth(7)).toContainText("To you");
    await expect(messages.nth(7)).toContainText("How do I explain an ATM outage");
    await shot("2-talk");

    // Edit the room's name and level.
    await page.getByRole("button", { name: "Edit room" }).click();
    const editForm = page.getByTestId("talk-room-edit");
    await editForm.getByLabel("Level (optional)").fill("Staff");
    await editForm.getByLabel("Room name (optional)").fill("ATM team");
    await editForm.getByRole("button", { name: "Save room" }).click();
    await expect(page.getByTestId("talk-room-name")).toHaveText("ATM team");
    await expect(page.getByTestId("talk-room-summary")).toContainText("Staff");

    // Saved: still there after a reload, and in the list.
    await page.reload();
    await expect(messages).toHaveCount(11);
    await page.getByRole("link", { name: "← All chat rooms" }).click();
    await expect(page.getByTestId("talk-room-row")).toHaveCount(1);
    await expect(page.getByTestId("talk-room-row")).toContainText("11 messages");

    // Delete it.
    await page.getByTestId("talk-room-row").getByRole("link").click();
    await page.getByRole("button", { name: "Delete this room" }).click();
    await page.getByRole("group", { name: "Delete this room?" }).getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/mall\/talk$/);
    await expect(page.getByRole("heading", { name: "Start your first AI chat room" })).toBeVisible();
  });

  test("a talk that fails says why and offers Try again", async ({ page, user }) => {
    void user;
    await page.goto("/mall/talk");
    const form = page.getByTestId("talk-room-form");
    await form.getByLabel("Industry").fill("Fintech");
    await form.getByLabel("About the product (optional)").fill("__failtalk__");
    await form.getByRole("button", { name: "Make room and start today's talk" }).click();
    const failed = page.getByTestId("talk-failed");
    await expect(failed).toContainText("usable result", { timeout: 30_000 });
    await expect(failed.getByRole("button", { name: /Try again/ })).toBeVisible();
  });
});
