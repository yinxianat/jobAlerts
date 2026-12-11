import StoriesList from "@/components/stories/StoriesList.js";

export const metadata = { title: "Stories" };

const one = (v) => (Array.isArray(v) ? v[0] : v) || "";

/** /stories: the Story Bank list with quick capture (TEAM-BRIEF SB-6). */
export default async function StoriesPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const initial = Object.fromEntries(["q", "kind", "tag", "status"].map((k) => [k, one(sp[k]).slice(0, 100)]));
  // "Write it" from the coach's "Other stories to write": shown as plain text above the capture box.
  initial.topic = one(sp.topic).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160);
  return <StoriesList initial={initial} />;
}
