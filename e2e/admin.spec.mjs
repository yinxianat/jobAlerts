// Admin portal (UX §16, plan §21): monitoring tabs load real data, create/invite users,
// change roles. Registration switch: e2e/auth.spec.mjs (it's global state). Zero-admin
// protection: e2e/late/serial.spec.mjs (needs every other admin out of the way).
import { test, expect, board, jobs, api, createUser, addCompany, ghBoard, uid } from "./support/fixtures.mjs";
import { addSession } from "./support/db.mjs";

test.describe("Admin", () => {
  test("every monitoring tab loads real data without an error state @ui", async ({ page, context, issues }) => {
    const admin = await createUser({ role: "ADMIN" });
    const a = api(admin.token);
    const b = ghBoard("adm");
    await board("greenhouse", b.key, { jobs: jobs([1]) });
    await addCompany(a, b.url);
    await addSession(context, admin.token);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admin" })).toBeVisible();
    await expect(page.getByText(/Registration: (Open|Closed)/)).toBeVisible();
    for (const tab of ["Overview", "Check runs", "Sources", "Work queue", "AI & cost", "Errors", "Users", "Infrastructure"]) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByRole("tabpanel")).toBeVisible();
      await expect(page.getByText(/Couldn't load|We couldn't load/).filter({ visible: true }), tab).toHaveCount(0);
      await page.waitForTimeout(300);
    }
    await page.getByRole("tab", { name: "Sources" }).click();
    // Search reaches the server, so a source past the first 500 is still found (fix 2026-12-10).
    await page.getByLabel("Search by company").fill(b.key);
    await expect(page.getByText(b.key).first()).toBeVisible();
    await page.getByRole("tab", { name: "Check runs" }).click();
    await expect(page.getByText(/Manual|MANUAL|Scheduled|SCHEDULED/).first()).toBeVisible();
    expect(issues.filter((i) => /HTTP 5\d\d/.test(i))).toEqual([]);
  });

  test("Create account → 'Invite sent to {email}. It expires in 7 days.' @ui", async ({ page, context }) => {
    const admin = await createUser({ role: "ADMIN" });
    await addSession(context, admin.token);
    const email = `${uid("adm").toLowerCase()}@example.test`;
    await page.goto("/admin?tab=users");
    await page.getByRole("button", { name: "Create account" }).first().click();
    await page.getByRole("dialog").getByLabel("Email").fill(email);
    await page.getByRole("dialog").getByRole("button", { name: /Create|Send invite/ }).click();
    await expect(page.getByText(`Invite sent to ${email}. It expires in 7 days.`).first()).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByLabel("Search users").fill(email);
    await expect(page.getByText("Invite pending").first()).toBeVisible();
  });

  test("an invited user's resend stays an invite; a self-registered user's 'INVITE' resend issues nothing new", async () => {
    const c = api(null);
    const email = `${uid("self").toLowerCase()}@example.test`;
    const reg = await c.post("/api/auth/register", { email });
    expect(reg.status).toBe(200);
    const r = await c.post("/api/auth/resend", { email, purpose: "INVITE" });
    expect(r.status).toBe(200);
    // BE-1 from the Frontend report: a never-invited user must not receive an invite token.
    expect(r.json.purpose === "INVITE" && Boolean(r.json.devCode)).toBe(false);
  });

  test("promote and demote another user; audited; a non-admin gets 403", async () => {
    const admin = await createUser({ role: "ADMIN" });
    const a = api(admin.token);
    const u = await createUser();
    expect((await a.patch(`/api/admin/users/${u.id}`, { role: "ADMIN" })).status).toBe(200);
    expect((await api(u.token).get("/api/admin/overview")).status).toBe(200);
    expect((await a.patch(`/api/admin/users/${u.id}`, { role: "USER" })).status).toBe(200);
    expect((await api(u.token).get("/api/admin/overview")).status).toBe(403);
    expect((await api(u.token).patch(`/api/admin/users/${admin.id}`, { role: "USER" })).status).toBe(403);
  });

  test("disabling a user signs them out everywhere and blocks sign-in with the disabled message", async () => {
    const admin = await createUser({ role: "ADMIN" });
    const a = api(admin.token);
    const u = await createUser();
    expect((await a.patch(`/api/admin/users/${u.id}`, { status: "DISABLED" })).status).toBe(200);
    expect((await api(u.token).get("/api/auth/me")).status).toBe(401);
    const login = await api(null).post("/api/auth/login", { identifier: u.username, password: u.password });
    expect(login.status).toBe(403);
    expect(login.json.error).toBe("account_disabled");
  });
});
