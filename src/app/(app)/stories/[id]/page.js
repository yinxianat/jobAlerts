import StoryEditor from "@/components/stories/StoryEditor.js";

export const metadata = { title: "Story" };

/**
 * /stories/[id]: the story editor (TEAM-BRIEF SB-6, SB2-5). From quick capture, `?polish=1` starts a STAR draft
 * (Full view) and `?rephrase=1` starts the simple coach (Simple view), once loaded.
 */
export default async function StoryPage({ params, searchParams }) {
  const { id } = await params;
  const sp = (await searchParams) || {};
  const card = typeof sp.card === "string" ? sp.card : null; // Skill Mall: the card the coach checks against
  return <StoryEditor id={id} autoPolish={sp.polish === "1"} autoRephrase={sp.rephrase === "1"} card={card} />;
}
