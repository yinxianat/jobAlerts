import { badRequest, parseJsonBody } from "#lib/http.js";
import { createRoom, listRooms, validateRoom } from "#lib/mall/talk.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";

/** GET /api/mall/talk → {rooms, max, today, peopleCount, canUseWork?, hasWork?} (Skill Mall daily talk, 2026-12-21). */
export const GET = storyRoute(async (_request, { user }) => privateJson(await listRooms(user)));

/**
 * POST /api/mall/talk {name?, industry?, product?, details?, role?, level?, stack?, useWork?} → 201 {room}: a room
 * whose settings steer what the sample people talk about. 5 rooms per user. `useWork` is for admins only.
 */
export const POST = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the room settings as a JSON object.");
    const v = validateRoom(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    return privateJson(await createRoom(user, v.value), 201);
  },
  { write: true }
);
