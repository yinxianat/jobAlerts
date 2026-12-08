import AddCompany from "@/components/companies/AddCompany.js";

export const metadata = { title: "Add a company" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

export default async function AddCompanyPage({ searchParams }) {
  const sp = (await searchParams) || {};
  return <AddCompany initialTab={one(sp.tab) === "search" ? "search" : "link"} />;
}
