import { parseJsonBody, badRequest } from "#lib/http.js";
import { withErrorHandling } from "#lib/http.js";
import { requireAdmin } from "#lib/auth/guards.js";
import { updateUserAsAdmin } from "#lib/admin/users.js";
import { codeResponse } from "#lib/errors/platform-codes.js";

/**
 * PATCH {status?:"ACTIVE"|"DISABLED", role?:"USER"|"ADMIN", aiDailyBudgetCents?:integer>=0|null} -> {user}.
 * Disabling revokes every session. 409 last_admin (zero-admin protection) · 404.
 */
export const PATCH = withErrorHandling(async (request, { params }) => {
  const auth = await requireAdmin(request);
  if (auth.response) return auth.response;
  const { id } = await params;
  const body = await parseJsonBody(request);
  if (!body.ok) return badRequest("Send the changes as JSON.");
  const { status, role, aiDailyBudgetCents } = body.data;
  if (status !== undefined && status !== "ACTIVE" && status !== "DISABLED") return badRequest("Choose ACTIVE or DISABLED.", "status");
  if (role !== undefined && role !== "USER" && role !== "ADMIN") return badRequest("Choose USER or ADMIN.", "role");
  if (aiDailyBudgetCents !== undefined && aiDailyBudgetCents !== null && !(Number.isInteger(aiDailyBudgetCents) && aiDailyBudgetCents >= 0 && aiDailyBudgetCents <= 1_000_000)) {
    return badRequest("Enter a whole number of cents from 0 to 1,000,000, or clear it to use the default.", "aiDailyBudgetCents");
  }
  const result = await updateUserAsAdmin({ targetId: String(id), actorId: auth.user.id, status, role, aiDailyBudgetCents });
  if (!result.ok) return codeResponse(result.code);
  const u = result.user;
  return Response.json({ user: { id: u.id, email: u.email, username: u.username, role: u.role, status: u.status, aiDailyBudgetCents: u.aiDailyBudgetCents } });
}, { source: "admin" });
