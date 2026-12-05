import { JOB_STATUSES } from "@resumefit/shared";
import { z } from "zod";
import { DashboardError, dashboardRoute } from "@/lib/dashboard-auth";
import { handleReview } from "@/lib/data/email";

// file it onto a card in a stage, or dismiss it
const decisionSchema = z.discriminatedUnion("action", [z.strictObject({ action: z.literal("assign"), jobId: z.uuid(), status: z.enum(JOB_STATUSES) }), z.strictObject({ action: z.literal("dismiss") })]);

// the person's choice for one email in review, sent from their dashboard. either way the email leaves the list
export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  return dashboardRoute("dashboard", async (req, user) => {
    if (!z.uuid().safeParse(id).success) throw new DashboardError("That email was not found.", 404);
    const parsed = decisionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new DashboardError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; "));
    if (!(await handleReview(user.id, id, parsed.data))) throw new DashboardError("That email or card was not found.", 404);
    return { ok: true };
  })(request);
}
