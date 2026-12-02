import { parseJsonBody, badRequest } from "#lib/http.js";
import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { listUsers } from "#lib/admin/users.js";
import { createInvitedUser } from "#lib/auth/accounts.js";
import { validateEmail } from "#lib/email-check.js";
import { failure } from "#lib/auth/route-helpers.js";

export const dynamic = "force-dynamic";

/** GET ?q=&limit= -> {total, users:[…]}. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const p = new URL(request.url).searchParams;
  return Response.json(await listUsers({ q: p.get("q")?.trim().slice(0, 100) || undefined, limit: p.get("limit") }), { headers: { "Cache-Control": "no-store" } });
}, { source: "admin" });

/** POST {email, username?, role?:"USER"|"ADMIN"} -> 201 {ok, user:{id,email,role}, devLink?, devCode?}: creates the account and sends a 7-day invite. 409 email_taken. */
export const POST = withErrorHandling(async (request) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send the new account as JSON.", "email");
  const email = validateEmail(body.data.email);
  if (!email.ok) return badRequest(email.message, "email");
  const role = body.data.role ?? "USER";
  if (role !== "USER" && role !== "ADMIN") return badRequest("Choose USER or ADMIN.", "role");
  if (body.data.username != null && typeof body.data.username !== "string") return badRequest("Use letters, numbers, dots, dashes or underscores.", "username");
  const result = await createInvitedUser({ email: email.email, username: body.data.username || null, role, actorId: auth.user.id });
  if (!result.ok) return failure(result);
  const { user, ok: _ok, ...dev } = result;
  return Response.json({ ok: true, user: { id: user.id, email: user.email, role: user.role }, ...dev }, { status: 201 });
}, { source: "admin" });
