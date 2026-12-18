import PrepPage from "@/components/mall/PrepPage.js";

export const metadata = { title: "Job prep · Skill Mall" };

/** /mall/prep/[id]: one job prep: what the job wants, the questions, and sample candidates' answers (2026-12-18). */
export default async function Page({ params }) {
  const { id } = await params;
  return <PrepPage id={id} />;
}
