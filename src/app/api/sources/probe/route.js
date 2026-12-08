import { adminBurst, limitsApplyFor } from "#lib/auth/limit-policy.js";
import { createHash } from "node:crypto";
import { badRequest, parseJsonBody, rateLimited, requireString } from "#lib/http.js";
import { enqueue, withUserWorkLock } from "#lib/jobs/queue.js";
import { userRoute } from "#lib/catalog/respond.js";
import { PRIORITY, WORK_TYPES } from "#lib/catalog/index.js";
import { PROBES_PER_DAY, PROBES_PER_HOUR, URL_MAX } from "#lib/limits.js";

const HOUR = 3_600_000;

/**
 * Counted in the DB so the limit survives restarts and holds across instances (Brief v1 change 33);
 * run under the per-user work lock together with the enqueue, so parallel probes can't overshoot (R2-22).
 */
async function probeLimit(tx, userId) {
  if (!(await limitsApplyFor(tx, userId))) {
    const burst = adminBurst(userId); // admins: no probe quota, only the burst rail (limit-policy.js)
    return burst.allowed ? 0 : burst.retryAfter;
  }
  const now = Date.now();
  const count = (ms) => tx.workItem.count({ where: { type: WORK_TYPES.SOURCE_PROBE, requestedById: userId, createdAt: { gte: new Date(now - ms) } } });
  if ((await count(HOUR)) >= PROBES_PER_HOUR) return 15 * 60;
  if ((await count(24 * HOUR)) >= PROBES_PER_DAY) return 6 * 3600;
  return 0;
}

/** POST /api/sources/probe {url} → 202 {workItemId}; poll GET /api/work/:id for the probe object. */
export const POST = userRoute(async (request, { user }) => {
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Paste the link to a hiring page.", "url");
  const url = requireString(body.data.url, { maxLength: URL_MAX });
  if (!url) return badRequest(`Paste a link up to ${URL_MAX} characters.`, "url");
  const key = `probe:${user.id}:${createHash("sha1").update(url).digest("hex")}`;
  const out = await withUserWorkLock(user.id, async (tx) => {
    const wait = await probeLimit(tx, user.id);
    if (wait) return { wait };
    return enqueue(WORK_TYPES.SOURCE_PROBE, { url }, { dedupeKey: key, requestedById: user.id, priority: PRIORITY.PROBE, tx });
  });
  if (out.wait) return rateLimited(out.wait);
  return Response.json({ workItemId: out.id }, { status: 202 });
});
