import ResetClient from "@/components/auth/ResetClient.js";

export const metadata = { title: "Choose a new password" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

export default async function ResetPage({ searchParams }) {
  const sp = await searchParams;
  return <ResetClient token={one(sp?.token) || undefined} email={one(sp?.email)} />;
}
