import { badRequest, parseJsonBody } from "#lib/http.js";
import { listPreps, startPrep, validatePrepCreate } from "#lib/mall/prep.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/mall/prep → {preps:[{id, title, company, status, createdAt, questions, candidates}], max} (Skill Mall job prep, 2026-12-18). */
export const GET = storyRoute(async (_request, { user }) => privateJson(await listPreps(user)));

/**
 * POST /api/mall/prep {text} → 202 {prep} (status "generating"): the job description and company details in one
 * box. The worker writes the questions, then fictional successful candidates and their answers (poll GET
 * /api/mall/prep/[id]). 20 asks a day per user (admins exempt), 20 saved preps.
 */
export const POST = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the job details as a JSON object.");
    const v = validatePrepCreate(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await startPrep(user, v.value), 202);
  },
  { write: true }
);
