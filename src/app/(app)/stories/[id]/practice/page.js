import EnglishPractice from "@/components/practice/EnglishPractice.js";

export const metadata = { title: "Practice in English" };

/** /stories/[id]/practice: English practice for one story (TEAM-BRIEF "ENGLISH PRACTICE BRIEF"). */
export default async function StoryPracticePage({ params }) {
  const { id } = await params;
  return <EnglishPractice id={id} />;
}
