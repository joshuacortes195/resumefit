import { z } from "zod";
import { dashboardRoute, readQuery, sinceSchema } from "@/lib/dashboard-auth";
import { jobCounts, stageChangesSince } from "@/lib/data/jobs";

// the one thing this read takes
const query = z.strictObject({ since: sinceSchema });

// the tracker at a glance for a dashboard: how many cards sit in each column, and every card that changed column since a moment
export const GET = dashboardRoute("dashboard", async (request, user) => {
  const { since } = readQuery(request, query);
  const [counts, changes] = await Promise.all([jobCounts(user.id), stageChangesSince(user.id, since)]);
  return { counts, changes: changes.map((change) => ({ ...change, changedAt: change.changedAt.toISOString() })), since: since.toISOString() };
});
