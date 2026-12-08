import StoriesList from "@/components/stories/StoriesList.js";

export const metadata = { title: "Stories" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

/** /stories: the Story Bank list with quick capture (TEAM-BRIEF SB-6). */
export default async function StoriesPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const initial = Object.fromEntries(["q", "kind", "tag", "status"].map((k) => [k, one(sp[k]).slice(0, 100)]));
  return <StoriesList initial={initial} />;
}
