import { redirect } from "next/navigation";
import VerifyClient from "@/components/auth/VerifyClient.js";
import { purposeFromUrl } from "#lib/client/auth.js";

export const metadata = { title: "Verify your email" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

export default async function VerifyPage({ searchParams }) {
  const sp = await searchParams;
  const purpose = purposeFromUrl(one(sp?.purpose));
  const token = one(sp?.token);
  const email = one(sp?.email);
  // A reset link that landed here belongs to /reset (Brief v1 change 8: fixed purposes per route).
  if (purpose === "RESET_PASSWORD") {
    const qs = new URLSearchParams();
    if (token) qs.set("token", token);
    if (email) qs.set("email", email);
    redirect(`/reset?${qs}`);
  }
  return <VerifyClient token={token || undefined} purpose={purpose} email={email} />;
}
