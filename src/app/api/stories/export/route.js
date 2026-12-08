import { localDate } from "#lib/time.js";
import { allStoriesForExport } from "#lib/stories/service.js";
import { PRIVATE_HEADERS, storyRoute } from "#lib/stories/route.js";
import { exportFilename, formatStoriesExport } from "#lib/stories/export.js";

/**
 * GET /api/stories/export → every story as plain text (text/plain; charset=utf-8), downloaded as
 * careerplans-stories-YYYY-MM-DD.txt (the date in the schedule time zone, Pacific by default).
 */
export const GET = storyRoute(async (request, { user }) => {
  const exportedOn = localDate(new Date());
  const text = formatStoriesExport(await allStoriesForExport(user.id), { exportedOn });
  return new Response(text, {
    status: 200,
    headers: {
      ...PRIVATE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFilename(exportedOn)}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
});
