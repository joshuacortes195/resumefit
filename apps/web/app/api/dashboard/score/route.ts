import { z } from "zod";
import { DashboardError, dashboardRoute } from "@/lib/dashboard-auth";
import { scoreOnly } from "@/lib/data/scans";
import { DAY_MS, RATE_LIMITS, withinLimit } from "@/lib/rate-limit";
import { webUrl } from "@/lib/scan-request";

// what a score only request carries
const scoreSchema = z.strictObject({
  jdText: z.string().min(50).max(60_000),
  title: z.string().trim().max(200).optional(),
  company: z.string().trim().max(200).optional(),
  url: webUrl().optional(),
  resumeId: z.uuid().optional(),
});

// runs the real match score for a posting against one resume or the best of the saved ones. nothing is saved:
// no scan, no tracker card. it has its own count per day, apart from the 50 scans
export const POST = dashboardRoute("dashboard-score", async (request, user) => {
  const parsed = scoreSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new DashboardError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; "));
  // the spot is taken before any work, so a burst of requests at once cannot slip past the daily number
  const cap = RATE_LIMITS["dashboard-score-day"];
  if (!(await withinLimit(user.id, "dashboard-score-day", cap, Date.now(), DAY_MS))) throw new DashboardError(`You have used all ${cap} dashboard scores for today. Try again tomorrow.`, 429);

  const { jdText, title, url, resumeId } = parsed.data;
  const scores = await scoreOnly(user.id, { jdText, jobTitle: title, jobUrl: url, resumeId });
  const [best] = scores;
  if (!best) throw new DashboardError(resumeId ? "That resume was not found." : "You have no saved resume yet. Upload one in ResumeFit first.", 404);
  return {
    best: { resumeId: best.resumeId, name: best.name, matchRate: best.matchRate, missing: best.missing },
    all: scores.map(({ resumeId: id, name, matchRate }) => ({ resumeId: id, name, matchRate })),
  };
});
