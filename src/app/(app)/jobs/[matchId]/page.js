import JobDetail from "@/components/jobs/JobDetail.js";

export const metadata = { title: "Job" };

export default async function JobPage({ params }) {
  const { matchId } = await params;
  return <JobDetail id={matchId} />;
}
