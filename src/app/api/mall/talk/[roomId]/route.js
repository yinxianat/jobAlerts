import { badRequest, parseJsonBody } from "#lib/http.js";
import { askTalk, cancelTalkJob, deleteRoom, getRoom, updateRoom, validateRoom, validateTalkAsk } from "#lib/mall/talk.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/mall/talk/[roomId]?date=YYYY-MM-DD → {room, talk|null, days, today, worker?} (owner only). */
export const GET = storyRoute(async (request, { user, params }) => privateJson(await getRoom(user, params.roomId, new URL(request.url).searchParams.get("date"))));

/**
 * POST /api/mall/talk/[roomId] {mode:"today"} | {mode:"reply", talkId, text} | {mode:"retry", talkId} → 202 {talk}:
 * makes today's talk, adds the user's message and starts a new round, or tries a failed round again.
 */
export const POST = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send your message as a JSON object.");
    const v = validateTalkAsk(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await askTalk(user, params.roomId, v.value), 202);
  },
  { write: true }
);

/** PATCH /api/mall/talk/[roomId] {room settings} → {room}. */
export const PATCH = storyRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the room settings as a JSON object.");
    const v = validateRoom(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await updateRoom(user, params.roomId, v.value));
  },
  { write: true }
);

/** DELETE /api/mall/talk/[roomId] → {deleted:true}; with ?talk=<talkId> → {talk}: only stops that talk's round. */
export const DELETE = storyRoute(
  async (request, { user, params }) => {
    const talkId = new URL(request.url).searchParams.get("talk");
    if (talkId) return privateJson(await cancelTalkJob(user, params.roomId, talkId));
    return privateJson(await deleteRoom(user, params.roomId));
  },
  { write: true }
);
