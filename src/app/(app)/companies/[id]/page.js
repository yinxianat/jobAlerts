import CompanyDetail from "@/components/companies/CompanyDetail.js";

export const metadata = { title: "Company" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

export default async function CompanyPage({ params, searchParams }) {
  const { id } = await params;
  const sp = (await searchParams) || {};
  return <CompanyDetail id={id} initialTab={one(sp.tab) === "openings" ? "openings" : "overview"} replaceSourceId={one(sp.replace) || null} relinkSourceId={one(sp.relink) || null} />;
}
