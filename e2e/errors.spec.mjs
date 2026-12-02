// Error paths the UI can show: each has its message and a recovery (UX principle 2, §4.6).
import { test, expect, api } from "./support/fixtures.mjs";
import { BASE } from "./support/db.mjs";

test.describe("error paths @ui", () => {
  test("offline banner appears and goes away", async ({ page, context, user }) => {
    await page.goto("/today");
    await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByText("You're offline. Changes won't save until you reconnect.")).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText("You're offline. Changes won't save until you reconnect.")).toBeHidden();
  });

  test("an unknown page has a way back", async ({ page, user }) => {
    await page.goto("/no-such-page");
    await expect(page.getByRole("link", { name: /Today|Home|Go/ }).first()).toBeVisible();
  });

  test("a company that isn't mine shows 'We couldn't load this company.' with a button", async ({ page, user }) => {
    await page.goto("/companies/not-a-real-id");
    await expect(page.getByText("We couldn't load this company.")).toBeVisible();
    await expect(page.getByRole("button").filter({ hasText: /Try again|Go back/ }).first()).toBeVisible();
  });

  test("Jobs list failure shows the error and Try again", async ({ page, user }) => {
    await page.route("**/api/jobs?*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "server_error", message: "Something went wrong on our side." }) }));
    await page.goto("/jobs");
    await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible({ timeout: 30_000 });
  });
});

test.describe("API error shape", () => {
  test("unknown /api route → 404 {error:'not_found'}; cross-site POST → 403 cross_site_blocked; no session → 401", async () => {
    const anon = api(null);
    const nf = await anon.get("/api/nope");
    expect(nf.status).toBe(404);
    expect(nf.json.error).toBe("not_found");
    expect((await anon.get("/api/today")).status).toBe(401);
    const res = await fetch(`${BASE}/api/auth/logout`, { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("cross_site_blocked");
  });
});
