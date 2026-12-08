import { badRequest, parseJsonBody } from "#lib/http.js";
import { feedRoute, privateJson } from "#lib/feed/route.js";
import { setQuestionStatus } from "#lib/feed/service.js";

/** PATCH /api/feed/questions/:id {status:"DISMISSED"} ("Not for me"), or {status:"NEW"} to undo → {question}. */
export const PATCH = feedRoute(
  async (request, { user, params }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the change as a JSON object.");
    const status = body.data.status;
    if (status !== "DISMISSED" && status !== "NEW") return badRequest("Send status DISMISSED, or NEW to undo.", "status");
    return privateJson(await setQuestionStatus(user.id, params.id, status));
  },
  { limit: "save" }
);
