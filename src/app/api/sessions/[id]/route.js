import prisma from "#lib/db.js";
import { withErrorHandling } from "#lib/http.js";
import { requireUser } from "#lib/auth/guards.js";
import { clearSessionCookie } from "#lib/auth/sessions.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/** DELETE -> 200 {ok:true}: signs out one of the caller's devices (404 for anyone else's, filtered in the same query). */
export const DELETE = withErrorHandling(async (request, { params }) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const { count } = await prisma.session.updateMany({ where: { id: String(id), userId: auth.user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count === 0) return codeResponse("not_found", { message: "That device is already signed out. Refresh the list." });
  const response = Response.json({ ok: true });
  return id === auth.session.id ? clearSessionCookie(response) : response;
}, { source: "auth" });
