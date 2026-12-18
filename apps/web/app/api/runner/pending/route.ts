import { runnerRoute } from "@/lib/dashboard-auth";
import { countQueuedApplyRequests } from "@/lib/data/apply-requests";
import { featureFlags } from "@/lib/data/settings";

// how many runs are waiting for this person's runner. the workflow asks first and stops early when the answer is 0.
// only a count, nothing is claimed or changed, and it is 0 while auto apply is switched off
export const GET = runnerRoute("runner", async (_request, user) => {
  if (!(await featureFlags()).autoApply) return { queued: 0 };
  return { queued: await countQueuedApplyRequests(user.id) };
});
