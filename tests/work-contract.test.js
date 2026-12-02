// R2-1 (QA-9) contract test: the real GET /api/work/:id handler's JSON is fed straight into the real
// client poller, with no hand-written response shape in between (AHA rule 14).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const prisma = (await import("#lib/db.js")).default;
const { createSession } = await import("#lib/auth/sessions.js");
const { enqueue, claimNext, complete, fail, cancel } = await import("#lib/jobs/queue.js");
const { pollWork, WORK_FINAL } = await import("#lib/client/poll.js");
const { jsonRequest, snapshotEnv, authEnv, resetDatabase } = await import("./platform-helpers.js");
const workGet = await import("../src/app/api/work/[id]/route.js");

let restore;
beforeEach(async () => {
  restore = snapshotEnv();
  authEnv();
  await resetDatabase();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

async function signedIn() {
  const user = await prisma.user.create({ data: { email: "w@example.com", canonicalEmail: "w@example.com", username: "worker1", passwordHash: "scrypt$x", emailVerifiedAt: new Date() } });
  const { token } = await createSession(user.id, { days: 1 });
  return { user, cookie: `cp_session=${token}` };
}

/** A fetcher with the client's `api()` signature that calls the real route handler. */
function routeFetcher(cookie) {
  return async (path) => {
    const id = decodeURIComponent(path.split("/").pop());
    const res = await workGet.GET(jsonRequest(path, { method: "GET", cookie }), { params: Promise.resolve({ id }) });
    return res.json();
  };
}

describe("GET /api/work/:id ↔ client pollWork (R2-1)", () => {
  it.each([
    ["DONE", async (id) => complete(id, { ok: true }, { workerId: "w-1" })],
    ["FAILED", async (id) => fail(id, { code: "work_failed", message: "x", retryable: false }, { workerId: "w-1" })],
  ])("pollWork resolves when the real route reports %s", async (status, finish) => {
    const { user, cookie } = await signedIn();
    const { id } = await enqueue("source.probe", { url: "https://example.com" }, { requestedById: user.id, maxAttempts: 1 });
    const claimed = await claimNext("w-1");
    expect(claimed.id).toBe(id);
    await finish(id);
    const sleepFn = vi.fn(async () => {});
    const out = await pollWork(id, { fetcher: routeFetcher(cookie), sleepFn });
    expect(out.status).toBe(status);
    expect(WORK_FINAL).toContain(out.status);
    expect(sleepFn).not.toHaveBeenCalled();
  });

  it("pollWork resolves on a cancelled item, and keeps polling while it is QUEUED", async () => {
    const { user, cookie } = await signedIn();
    const { id } = await enqueue("source.probe", { url: "https://example.com/2" }, { requestedById: user.id });
    const fetcher = routeFetcher(cookie);
    expect((await fetcher(`/api/work/${id}`)).status).toBe("QUEUED");
    let calls = 0;
    const sleepFn = vi.fn(async () => {
      calls += 1;
      if (calls === 2) await cancel(id, user.id);
    });
    const out = await pollWork(id, { fetcher, sleepFn });
    expect(out.status).toBe("CANCELLED");
    expect(sleepFn).toHaveBeenCalledTimes(2);
  });
});
