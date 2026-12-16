import { badRequest, parseJsonBody } from "#lib/http.js";
import { cancelAvatarJob, editAvatarSet, getAvatarSet, parseTrack, startAvatarSet, validateAvatarEdit, validateAvatarsRequest } from "#lib/mall/avatars.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/**
 * GET /api/mall/samples?track=me|ai → {set|null, profileFilled, aiTrack:{allowed}} (Skill Mall sample stories,
 * 2026-12-16). The "ai" collection is for admins and users whose profile or goal is about AI (403 otherwise).
 */
export const GET = storyRoute(async (request, { user }) => {
  const track = parseTrack(new URL(request.url).searchParams.get("track") || undefined);
  if (!track) return badRequest("Choose which sample stories: people like you, or AI engineering.", "track");
  return privateJson(await getAvatarSet(user, track));
});

/**
 * POST /api/mall/samples {goal?} → 202 {set} (status "generating"): starts AI-written fictional people like the user, with their stories and
 * highlighted cards. The worker replaces the saved set (poll GET). 5 a day per user, admins exempt.
 */
export const POST = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send your goal as a JSON object.");
    const v = validateAvatarsRequest(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await startAvatarSet(user, v.value), 202);
  },
  { write: true }
);

/** DELETE /api/mall/samples?track= → stops the job in the works and keeps the saved people (same body as GET). */
export const DELETE = storyRoute(
  async (request, { user }) => {
    const track = parseTrack(new URL(request.url).searchParams.get("track") || undefined);
    if (!track) return badRequest("Choose which sample stories: people like you, or AI engineering.", "track");
    return privateJson(await cancelAvatarJob(user, track));
  },
  { write: true }
);

/**
 * PATCH /api/mall/samples {track?, personId, storyId?, rating?: 1|0|-1, remove?: true} → same body as GET: like,
 * dislike or delete a person or a story (no AI). 409 avatars_busy while a job is writing that collection.
 */
export const PATCH = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the change as a JSON object.");
    const v = validateAvatarEdit(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await editAvatarSet(user, v.value));
  },
  { write: true }
);
