import AdminPortal from "@/components/admin/AdminPortal.js";

export const metadata = { title: "Admin" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

export default async function AdminPage({ searchParams }) {
  const sp = (await searchParams) || {};
  return <AdminPortal initialTab={one(sp.tab)} initialParams={{ run: one(sp.run), source: one(sp.source), q: one(sp.q) }} />;
}
