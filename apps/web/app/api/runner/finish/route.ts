import { finishSchema } from "@/lib/apply-request";
import { finishApplyRequest } from "@/lib/data/apply-requests";
import { DashboardError, runnerRoute } from "@/lib/dashboard-auth";

// the runner reports how a claimed run ended: applied, needs_review or failed, with a short message.
// the tracker updates for applied and needs_review come from the extension's applications report, this only sets the run
export const POST = runnerRoute("runner", async (request, user) => {
  const parsed = finishSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new DashboardError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; "));
  const { id, claimedAt, status, message } = parsed.data;
  // only the claim that started the run can finish it, matched on the claimedAt the claim handed out. a late or repeated report is turned away
  if (!(await finishApplyRequest(user.id, id, claimedAt, status, message))) throw new DashboardError("That run was not found or is already finished.", 409);
  return { ok: true };
});
