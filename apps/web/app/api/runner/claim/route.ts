import { runnerRoute } from "@/lib/dashboard-auth";
import { claimApplyRequest } from "@/lib/data/apply-requests";
import { featureFlags } from "@/lib/data/settings";

// hands the cloud runner the next run waiting for this person, or null when there is none.
// the runner key only ever sees its owner's runs, and a run is handed to one runner at a time
export const POST = runnerRoute("runner", async (_request, user) => {
  // while auto apply is switched off the runner gets nothing, so it never works while it is turned off
  if (!(await featureFlags()).autoApply) return { request: null };
  return { request: await claimApplyRequest(user.id) };
});
