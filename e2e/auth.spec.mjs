// Accounts end to end (UX §5, plan §24.1, §25 E1–E5). Desktop only: this file also flips the
// global registration switch, so it runs serially and the mobile project doesn't run it.
import { test, expect, sql, api, createUser, uid } from "./support/fixtures.mjs";
import { PASSWORD } from "./support/db.mjs";

test.describe.configure({ mode: "default" });

const NEW_PASSWORD = "Fresh-Password-2026?";

async function register(page, email) {
  await page.goto("/register");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Send verification email" }).click();
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await expect(page.getByText("They expire in 30 minutes.")).toBeVisible();
  const code = (await page.getByTestId("dev-code").textContent()).trim();
  const link = (await page.getByTestId("dev-link").textContent()).trim();
  return { code, link };
}

/** R2-22: a verify/invite link shows "Confirm my email"; nothing is consumed until it's clicked. */
async function openAndConfirm(page, link) {
  await page.goto(link);
  await page.getByRole("button", { name: "Confirm my email" }).click();
}

async function setupAccount(page, username) {
  await expect(page.getByRole("heading", { name: "Choose your username and password" })).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
}

async function login(page, identifier, password = PASSWORD) {
  // Wait for hydration: text typed before it is wiped (see report "Smaller notes").
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Username or email").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("register → verify by LINK in a fresh browser → setup → onboarding → sign out → sign in", async ({ page, browser }) => {
  const name = uid("reg").toLowerCase();
  const { link } = await register(page, `${name}@example.test`);
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await openAndConfirm(p2, link);
  await expect(p2).toHaveURL(/\/setup-account/);
  await setupAccount(p2, name);
  await expect(p2).toHaveURL(/\/onboarding/);
  await expect(p2.getByText(/What roles are you looking for/)).toBeVisible();
  // The active username is always visible (UX §3) once in the app.
  await p2.goto("/today");
  await expect(p2.getByText(name).first()).toBeVisible();
  await p2.getByRole("button", { name: "Sign out" }).first().click();
  await expect(p2).toHaveURL(/\/login/);
  await p2.waitForLoadState("networkidle");
  await login(p2, name);
  await expect(p2).toHaveURL(/\/(today|onboarding)/);
  await ctx.close();
});

test("R2-22: opening a verify link without clicking 'Confirm my email' consumes nothing", async ({ page, browser }) => {
  const name = uid("nc").toLowerCase();
  const { link } = await register(page, `${name}@example.test`);
  const scanner = await browser.newContext();
  const s1 = await scanner.newPage();
  await s1.goto(link);
  await expect(s1.getByRole("button", { name: "Confirm my email" })).toBeVisible();
  await s1.waitForLoadState("networkidle");
  await s1.waitForTimeout(1500);
  await expect(s1).not.toHaveURL(/setup-account/);
  await scanner.close();
  // A second browser can still use the same link.
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await openAndConfirm(p2, link);
  await expect(p2).toHaveURL(/\/setup-account/);
  await ctx.close();
});

test("register → verify by CODE in a fresh browser → setup", async ({ page, browser }) => {
  const name = uid("rc").toLowerCase();
  const email = `${name}@example.test`;
  const { code } = await register(page, email);
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await p2.goto("/verify?purpose=VERIFY_EMAIL");
  await p2.getByLabel("Email", { exact: true }).fill(email);
  await p2.getByLabel("Enter the 6-digit code from the email").fill(code);
  await p2.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(p2).toHaveURL(/\/setup-account/);
  await setupAccount(p2, name);
  await expect(p2).toHaveURL(/\/onboarding/);
  await ctx.close();
});

test("wrong code shows attempts left; after 5 the right code is refused (locked) with 'Send a new code'", async ({ page }) => {
  const name = uid("wc").toLowerCase();
  const email = `${name}@example.test`;
  const { code } = await register(page, email);
  const wrong = code === "000000" ? "111111" : "000000";
  await page.goto(`/verify?purpose=VERIFY_EMAIL&email=${encodeURIComponent(email)}`);
  const input = page.getByLabel("Enter the 6-digit code from the email");
  await input.fill(wrong);
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByText(/That code isn't right\. 4 attempts left\./)).toBeVisible();
  for (let i = 0; i < 4; i += 1) {
    await input.fill(wrong);
    await page.getByRole("button", { name: "Verify", exact: true }).click();
  }
  await expect(page.getByText(/Too many attempts/)).toBeVisible();
  await input.fill(code);
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByText(/Too many attempts/)).toBeVisible();
  await expect(page).not.toHaveURL(/setup-account/);
  await expect(page.getByRole("button", { name: /Send a new code/ }).first()).toBeVisible();
});

test("expired link → 'This link has expired' + Send a new one; used link → 'already used' + Sign in", async ({ page, browser }) => {
  const name = uid("ex").toLowerCase();
  const email = `${name}@example.test`;
  const { link } = await register(page, email);
  await sql(`UPDATE "EmailToken" SET "expiresAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE email = $1`, [email]);
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await openAndConfirm(p2, link);
  await expect(p2.getByText(/This link has expired/)).toBeVisible();
  await expect(p2.getByRole("button", { name: /Send a new one/ })).toBeVisible();

  // A fresh link, used once, then opened again.
  const again = await register(page, email);
  const p3 = await ctx.newPage();
  await openAndConfirm(p3, again.link);
  await expect(p3).toHaveURL(/\/setup-account/);
  const ctx2 = await browser.newContext();
  const p4 = await ctx2.newPage();
  await openAndConfirm(p4, again.link);
  await expect(p4.getByText(/This link was already used/)).toBeVisible();
  await expect(p4.getByRole("link", { name: /Sign in/ }).or(p4.getByRole("button", { name: /Sign in/ })).first()).toBeVisible();
  await ctx.close();
  await ctx2.close();
});

test("AHA rule 14: /login?next=/jobs lands on /jobs, and a signed-out deep link comes back after sign-in", async ({ page }) => {
  const u = await createUser();
  await page.goto("/login?next=/jobs");
  await login(page, u.username);
  await expect(page).toHaveURL(/\/jobs(\?|$)/);
  await page.context().clearCookies();
  await page.goto("/companies");
  await expect(page).toHaveURL(/\/login\?.*next=%2Fcompanies/);
  await login(page, u.email);
  await expect(page).toHaveURL(/\/companies(\?|$)/);
});

test("an unsafe next (//evil.example) goes to the home, /mall", async ({ page }) => {
  const u = await createUser();
  await page.goto("/login?next=//evil.example/x");
  await login(page, u.username);
  await expect(page).toHaveURL(/localhost:3100\/mall/);
});

test("lockout: 5 wrong passwords → 'Too many attempts. Try again in {m} minutes'", async ({ page }) => {
  const u = await createUser();
  await page.goto("/login");
  for (let i = 0; i < 5; i += 1) {
    await login(page, u.username, "wrong-password-123");
    await expect(page.getByText(/That username and password don't match/)).toBeVisible();
  }
  // The 6th attempt, even with the right password, is refused while locked (unknown network).
  await login(page, u.username);
  await expect(page.getByText(/Too many attempts\. Try again in \d+ minutes?, or reset your password/)).toBeVisible();
  await expect(page.getByRole("link", { name: /reset your password|Forgot password/i }).first()).toBeVisible();
});

test("forgot → reset by code: password changed, other sessions signed out", async ({ page }) => {
  const u = await createUser();
  const other = api(u.token);
  expect((await other.get("/api/auth/me")).status).toBe(200);
  await page.goto("/forgot");
  await page.getByLabel("Email", { exact: true }).fill(u.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If that email has an account, a link is on its way\. It expires in 30 minutes\./)).toBeVisible();
  const code = (await page.getByTestId("dev-code").textContent()).trim();
  await page.getByRole("link", { name: "Enter the code instead" }).or(page.getByRole("button", { name: "Enter the code instead" })).click();
  await expect(page).toHaveURL(/\/reset/);
  await page.getByLabel("Enter the 6-digit code from the email").fill(code);
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("New password again").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed. You've been signed out of other devices.")).toBeVisible();
  expect((await other.get("/api/auth/me")).status).toBe(401);
  // The new password works; the old one doesn't.
  const fresh = api(null);
  expect((await fresh.post("/api/auth/login", { identifier: u.username, password: PASSWORD })).status).toBe(401);
  expect((await fresh.post("/api/auth/login", { identifier: u.username, password: NEW_PASSWORD })).status).toBe(200);
});

test("enumeration-safe: register, forgot and resend answer the same for unknown and known emails", async () => {
  const u = await createUser();
  const c = api(null);
  const known = await c.post("/api/auth/forgot", { email: u.email });
  const unknown = await c.post("/api/auth/forgot", { email: `${uid("nobody")}@example.test` });
  expect(known.status).toBe(unknown.status);
  expect(Object.keys(known.json).filter((k) => !k.startsWith("dev")).sort()).toEqual(Object.keys(unknown.json).filter((k) => !k.startsWith("dev")).sort());
});

test("expired session → 'Your session ended' → sign in again returns to the page", async ({ page, context }) => {
  const u = await createUser();
  await context.addCookies([{ name: "cp_session", value: u.token, url: "http://localhost:3100", httpOnly: true, sameSite: "Lax" }]);
  await page.goto("/jobs");
  await expect(page.getByRole("heading", { name: "Jobs" })).toBeVisible();
  await sql(`UPDATE "Session" SET "revokedAt" = (now() AT TIME ZONE 'UTC') WHERE "userId" = $1`, [u.id]);
  // Client-side navigation (the API answers 401 mid-session). The app may already have noticed.
  const link = page.getByRole("link", { name: "Companies" }).first();
  if (await link.isVisible().catch(() => false)) await link.click().catch(() => {});
  await expect(page).toHaveURL(/\/login\?.*next=%2F(companies|jobs)/);
  await expect(page.getByText("Your session ended. Sign in again.")).toBeVisible();
  const target = /next=%2Fcompanies/.test(page.url()) ? /\/companies/ : /\/jobs/;
  await login(page, u.username);
  await expect(page).toHaveURL(target);
});

test("admin invite → accept by link in a fresh browser → setup → signed in", async ({ browser }) => {
  const admin = await createUser({ role: "ADMIN" });
  const a = api(admin.token);
  const email = `${uid("inv").toLowerCase()}@example.test`;
  const r = await a.post("/api/admin/users", { email, role: "USER" });
  expect([200, 201], r.text).toContain(r.status);
  const link = r.json.devLink || r.json.invite?.devLink;
  expect(link, `admin create response should carry a dev link: ${r.text}`).toBeTruthy();
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await openAndConfirm(p, link);
  await expect(p).toHaveURL(/\/setup-account/);
  await setupAccount(p, email.split("@")[0]);
  await expect(p).toHaveURL(/\/(onboarding|today)/);
  await ctx.close();
});

test("registration closed (via the admin switch): /register explains and links to sign in; invited emails still register", async ({ page, browser }) => {
  const admin = await createUser({ role: "ADMIN" });
  const a = api(admin.token);
  const adminCtx = await browser.newContext();
  await adminCtx.addCookies([{ name: "cp_session", value: admin.token, url: "http://localhost:3100", httpOnly: true, sameSite: "Lax" }]);
  const ap = await adminCtx.newPage();
  await ap.goto("/admin");
  await ap.waitForLoadState("networkidle");
  await expect(ap.getByText(/Registration: Open/)).toBeVisible();
  await ap.getByRole("button", { name: "Close registration" }).click();
  await ap.getByRole("dialog").getByRole("button", { name: "Close registration" }).click();
  await expect(ap.getByText(/Registration: Closed/)).toBeVisible();
  try {
    await page.goto("/register");
    await expect(page.getByText(/Registration is closed right now\. If you were invited, use the link in your invite email\./)).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
    await page.goto("/login");
    await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);
    const c = api(null);
    // R2-18: a closed registration answers the same generic 200 to everyone and issues nothing
    // to a non-invited address (the UI learns "closed" from /api/auth/config only).
    const strangerEmail = `${uid("cl").toLowerCase()}@example.test`;
    const denied = await c.post("/api/auth/register", { email: strangerEmail });
    expect(denied.status).toBe(200);
    expect(denied.json.devCode ?? null).toBeNull();
    const [{ n }] = await sql(`SELECT count(*)::int AS n FROM "EmailToken" WHERE email = $1`, [strangerEmail]);
    expect(n).toBe(0);
    expect((await c.get("/api/auth/config")).json.registrationOpen).toBe(false);
    const invited = `${uid("ci").toLowerCase()}@example.test`;
    expect((await a.post("/api/admin/users", { email: invited, role: "USER" })).status).toBeLessThan(300);
    expect((await c.post("/api/auth/register", { email: invited })).status).toBe(200);
  } finally {
    await a.patch("/api/admin/settings", { registrationOpen: true });
    await adminCtx.close();
  }
});
