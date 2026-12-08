import StoryEditor from "@/components/stories/StoryEditor.js";

export const metadata = { title: "Story" };

/** /stories/[id]: the story editor (TEAM-BRIEF SB-6). */
export default async function StoryPage({ params }) {
  const { id } = await params;
  return <StoryEditor id={id} />;
}
