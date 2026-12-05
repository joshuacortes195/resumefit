import { z } from "zod";
import { dashboardRoute, readQuery, sinceSchema } from "@/lib/dashboard-auth";
import { jobCounts, stageChangesSince, upcomingInterviews } from "@/lib/data/jobs";

// the one thing this read takes
const query = z.strictObject({ since: sinceSchema });

// the tracker at a glance for a dashboard: how many cards sit in each column, every card that changed column since a moment,
// and the interviews still to come
export const GET = dashboardRoute("dashboard", async (request, user) => {
  const { since } = readQuery(request, query);
  const [counts, changes, interviews] = await Promise.all([jobCounts(user.id), stageChangesSince(user.id, since), upcomingInterviews(user.id)]);
  return {
    counts,
    changes: changes.map((change) => ({ ...change, changedAt: change.changedAt.toISOString() })),
    // each upcoming interview as a countdown, the kind leaves room for other deadlines later
    deadlines: interviews.map(({ jobId, title, company, type, datetime }) => ({ jobId, title, company, kind: "interview", type, dueAt: datetime.toISOString() })),
    since: since.toISOString(),
  };
});
