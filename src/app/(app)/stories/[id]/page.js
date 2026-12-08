import StoryEditor from "@/components/stories/StoryEditor.js";

export const metadata = { title: "Story" };

/** /stories/[id]: the story editor (TEAM-BRIEF SB-6, SB2-5). `?polish=1` starts an AI draft once loaded. */
export default async function StoryPage({ params, searchParams }) {
  const { id } = await params;
  const sp = (await searchParams) || {};
  return <StoryEditor id={id} autoPolish={sp.polish === "1"} />;
}
