import { badRequest, parseJsonBody } from "#lib/http.js";
import { QUESTION_KINDS, isStoryTag } from "#lib/catalog/stories.js";
import { createStory, listStories } from "#lib/stories/service.js";
import { privateJson, storyRoute } from "#lib/stories/route.js";
import { STORY_LIMITS, validateStoryCreate } from "#lib/stories/validate.js";

/**
 * GET /api/stories?q=&tag=&kind=&status=&cursor= → {stories, counts, nextCursor} (SB-4).
 * Unknown filter values are ignored, not errors.
 */
export const GET = storyRoute(async (request, { user }) => {
  const sp = new URL(request.url).searchParams;
  const tag = sp.get("tag");
  const kind = sp.get("kind");
  const status = sp.get("status");
  const cursor = Number.parseInt(sp.get("cursor") ?? "", 10);
  const q = (sp.get("q") ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, STORY_LIMITS.search);
  return privateJson(
    await listStories(user.id, {
      q: q || undefined,
      tag: isStoryTag(tag) ? tag : undefined,
      kind: QUESTION_KINDS.includes(kind) ? kind : undefined,
      status: status === "DRAFT" || status === "READY" ? status : undefined,
      cursor: Number.isInteger(cursor) && cursor > 0 ? cursor : undefined,
    })
  );
});

/** POST /api/stories {originalText, title?, tags?, questionKinds?, promptKey?, questionText?} → 201 {story} (quick capture). */
export const POST = storyRoute(
  async (request, { user }) => {
    const body = await parseJsonBody(request);
    if (!body.ok) return badRequest("Send the story as a JSON object.");
    const v = validateStoryCreate(body.data);
    if (!v.ok) return badRequest(v.message, v.field);
    const { story } = await createStory(user, v.data);
    return privateJson({ story }, 201);
  },
  { write: true }
);
