import JobsList from "@/components/jobs/JobsList.js";

export const metadata = { title: "Jobs" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";
const KEYS = ["tab", "company", "sector", "pension", "workplace", "family", "posted", "sort", "hidden"];

export default async function JobsPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const initial = Object.fromEntries(KEYS.map((k) => [k, one(sp[k]).slice(0, 100)]));
  return <JobsList initial={initial} />;
}
