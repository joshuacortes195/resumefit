import { z } from "zod";
import { dashboardRoute, readQuery, sinceSchema } from "@/lib/dashboard-auth";
import { jobCounts, stageChangesSince, upcomingDeadlines, upcomingInterviews } from "@/lib/data/jobs";

// the one thing this read takes
const query = z.strictObject({ since: sinceSchema });

// the tracker at a glance for a dashboard: how many cards sit in each column, every card that changed column since a moment,
// and what is coming up: interviews and online assessment due dates
export const GET = dashboardRoute("dashboard", async (request, user) => {
  const { since } = readQuery(request, query);
  const [counts, changes, interviews, due] = await Promise.all([jobCounts(user.id), stageChangesSince(user.id, since), upcomingInterviews(user.id), upcomingDeadlines(user.id)]);
  // interviews and due dates together, soonest first, ten at most
  const deadlines = [
    ...interviews.map(({ jobId, title, company, type, datetime }) => ({ jobId, title, company, kind: "interview", type, dueAt: datetime })),
    ...due.map(({ jobId, title, company, kind, dueAt }) => ({ jobId, title, company, kind, dueAt })),
  ]
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
    .slice(0, 10);
  return {
    counts,
    changes: changes.map((change) => ({ ...change, changedAt: change.changedAt.toISOString() })),
    deadlines: deadlines.map((deadline) => ({ ...deadline, dueAt: deadline.dueAt.toISOString() })),
    since: since.toISOString(),
  };
});
