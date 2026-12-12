import { withErrorHandling } from "#lib/http.js";
import { requireUser, publicUser } from "#lib/auth/guards.js";
import { getAiUsage } from "#lib/ai/budget.js";
import { aiBackend } from "#lib/ai/client.js";

export const dynamic = "force-dynamic";

/** GET -> {user:{id,email,username,displayName,role,sessionDays,staleDays,showLanguageFeedback,isAdmin}, aiUsage:{usedCents,budgetCents,remainingCents,resetsInSeconds,configured}|null}. `configured` is false when the server has no AI key. 401 + cleared cookie without a session. */
export const GET = withErrorHandling(async (request) => {
  const auth = await requireUser(request);
  if (auth.response) return auth.response;
  const usage = await getAiUsage(auth.user).catch(() => null);
  const aiUsage = usage ? { ...usage, configured: aiBackend() !== "none" } : null;
  return Response.json({ user: publicUser(auth.user), aiUsage }, { headers: { "Cache-Control": "no-store" } });
}, { source: "auth" });
