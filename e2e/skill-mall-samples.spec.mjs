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
    await expect(page.getByLabel("Your work (optional)")).toHaveCount(0); // admins only
    await expect(page.getByTestId("samples-tracks")).toHaveCount(0); // no AI role or goal: no AI engineering collection
    await page.getByRole("button", { name: "Make sample stories" }).click();
    // The worker writes the set in the background; the page checks back until it is ready.
    await expect(page.getByTestId("samples-fictional")).toContainText("made-up people", { timeout: 30_000 });
    const person = page.getByTestId("sample-person");
    await expect(person.getByRole("heading", { level: 2, name: "Maya R." })).toBeVisible();
    await expect(person).toContainText("Software Engineer");
    await expect(person.getByTestId("sample-highlights").getByRole("link").first()).toBeVisible();
    // About them, how they practiced, and interview stories; key phrases highlighted and listed with Save.
    await expect(person.getByRole("heading", { level: 3, name: "About Maya" })).toBeVisible();
    await expect(person.getByRole("heading", { level: 3, name: "How Maya practiced" })).toBeVisible();
    await expect(person.getByTestId("sample-story")).toHaveCount(5);
    const practice = person.getByTestId("sample-practice").getByTestId("sample-story").first();
    await expect(practice.getByTestId("key-phrase").first()).toHaveText("I practiced one answer out loud");
    await practice.getByRole("button", { name: "Save so I used a timer to My phrases" }).click();
    await expect(practice.getByTestId("card-phrase").filter({ hasText: "so I used a timer" }).getByText("Saved")).toBeVisible();
    await shot("1-person");

    // More stories from this person: 3 more (another practice story, two interview answers).
    await person.getByRole("button", { name: "More stories from Maya" }).click();
    await expect(person.getByTestId("sample-story")).toHaveCount(8, { timeout: 30_000 });
    await expect(person.getByTestId("sample-practice").getByTestId("sample-story")).toHaveCount(2);

    // More people: two new people join, and the first new one opens.
    await page.getByRole("button", { name: "More people" }).click();
    await expect(person.getByRole("heading", { level: 2, name: "Kenji W." })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("group", { name: "Choose a person" }).getByRole("button")).toHaveCount(5);

    // A step ahead on my goal.
    await page.getByRole("group", { name: "Choose a person" }).getByRole("button", { name: /Priya S\./ }).click();
    await expect(person.getByRole("heading", { level: 2, name: "Priya S." })).toBeVisible();
    await expect(person).toContainText("Senior Software Engineer");
    await expect(person).toContainText("Goal: Become a tech lead");

    // The set is saved: it's still there after a reload, with the goal.
    await page.reload();
    await expect(page.getByLabel("Your career goal (optional)")).toHaveValue("Become a tech lead");
    await expect(page.getByRole("button", { name: "Make a new set" })).toBeVisible();

    // Tell my version: the story's main card opens with its question chosen.
    const first = page.getByTestId("sample-interview").getByTestId("sample-story").first();
    const mainCard = (await first.getByRole("link").first().innerText()).split("·")[0].trim();
    await first.getByRole("link", { name: "Tell my version" }).click();
    await expect(page.getByRole("heading", { level: 1, name: mainCard })).toBeVisible();
    await expect(page.getByTestId("card-recorder").getByLabel("Question")).toHaveValue("Tell me about a time you made a hard call.");
    await shot("2-tell-mine");
  });
});

test.describe("skill mall sample stories: rank, delete, regenerate @ui", () => {
  test("like a person to the top, 'not for me' to the bottom, delete and regenerate stories and people", async ({ page, user }, info) => {
    void user;
    await page.goto("/mall/samples");
    await page.getByRole("button", { name: "Make sample stories" }).click();
    const picker = page.getByRole("group", { name: "Choose a person" });
    await expect(picker.getByRole("button")).toHaveCount(3, { timeout: 30_000 });
    const person = page.getByTestId("sample-person");

    // Like Priya: she moves to the top. Maya: not for me, she moves to the bottom.
    await picker.getByRole("button", { name: /Priya S\./ }).click();
    await person.getByTestId("person-controls").getByRole("button", { name: "Like Priya S." }).click();
    await expect(picker.getByRole("button").first()).toContainText("Priya S.");
    await picker.getByRole("button", { name: /Maya R\./ }).click();
    await person.getByTestId("person-controls").getByRole("button", { name: "Maya R.: not for me" }).click();
    await expect(picker.getByRole("button").last()).toContainText("Maya R.");

    // Stories: not for me moves it to the bottom of its group; delete asks first.
    const interview = person.getByTestId("sample-interview");
    const firstTitle = await interview.getByTestId("sample-story").first().getByRole("heading").innerText();
    await interview.getByTestId("sample-story").first().getByRole("button", { name: `"${firstTitle}": not for me` }).click();
    await expect(interview.getByTestId("sample-story").last().getByRole("heading")).toHaveText(firstTitle);
    await interview.getByTestId("sample-story").last().getByRole("button", { name: `Delete "${firstTitle}"` }).click();
    await interview.getByRole("group", { name: `Delete "${firstTitle}"?` }).getByRole("button", { name: "Delete" }).click();
    await expect(interview.getByTestId("sample-story")).toHaveCount(2);

    // New version of a story, then of a person.
    const practice = person.getByTestId("sample-practice");
    const old = await practice.getByTestId("sample-story").first().getByRole("heading").innerText();
    await practice.getByRole("button", { name: `New version of "${old}"` }).click();
    await expect(practice.getByRole("heading", { name: "Maya R.'s new practice story" })).toBeVisible({ timeout: 30_000 });
    await person.getByTestId("person-controls").getByRole("button", { name: "New version of Maya R." }).click();
    await expect(person.getByRole("heading", { level: 2, name: "Lena K." })).toBeVisible({ timeout: 30_000 });
    await expect(picker.getByRole("button")).toHaveCount(3);
    await page.screenshot({ path: `e2e/.results/skill-mall-samples-${info.project.name}-4-rank.png`, fullPage: true });
  });
});

test.describe("skill mall AI engineering stories @ui", () => {
  test.use({ userOptions: { role: "ADMIN" } });
  test("an admin switches to AI engineering, makes people from hard AI questions, and the other collection is kept", async ({ page, user }, info) => {
    void user;
    await page.goto("/mall/samples");
    await expect(page.getByLabel("Your work (optional)")).toBeVisible();
    const tracks = page.getByTestId("samples-tracks");
    await tracks.getByRole("radio", { name: "AI engineering" }).click();
    await expect(page.getByTestId("samples-ai-intro")).toBeVisible();
    await page.getByRole("button", { name: "Make sample stories" }).click();
    const person = page.getByTestId("sample-person");
    await expect(person).toContainText("AI Engineer", { timeout: 30_000 });
    await expect(person.getByTestId("sample-interview").getByTestId("sample-story").first()).toContainText("How would you stop prompt injection in an LLM feature that can call tools?");
    await page.screenshot({ path: `e2e/.results/skill-mall-samples-${info.project.name}-3-ai.png`, fullPage: true });

    // People like me is its own collection: still empty.
    await tracks.getByRole("radio", { name: "People like me" }).click();
    await expect(page.getByTestId("samples-empty")).toBeVisible();
  });
});
