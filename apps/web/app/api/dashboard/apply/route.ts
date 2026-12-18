import { after } from "next/server";
import { featureFlags } from "@/lib/data/settings";
import { applySchema, blockedApplyHost } from "@/lib/apply-request";
import { DashboardError, dashboardRoute } from "@/lib/dashboard-auth";
import { trackerCardFor, listApplyRequests, queueApplyRequest } from "@/lib/data/apply-requests";
import { getResume } from "@/lib/data/resumes";
import { dispatchConfig, dispatchRunner } from "@/lib/runner-dispatch";
import { DAY_MS, RATE_LIMITS, withinLimit } from "@/lib/rate-limit";

// the last runs queued from the dashboard, newest first, with where each one got to
export const GET = dashboardRoute("dashboard", async (_request, user) => {
  const requests = await listApplyRequests(user.id, 20);
  return {
    requests: requests.map((run) => ({ ...run, createdAt: run.createdAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null })),
  };
});

// queues one auto apply run for the cloud runner. the posting gets a tracker card (the one already there, or a new one)
export const POST = dashboardRoute("dashboard", async (request, user) => {
  const parsed = applySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new DashboardError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; "));
  const { url, title, company, resumeId } = parsed.data;

  // job sites that forbid automated applications are never queued
  if (blockedApplyHost(url)) throw new DashboardError("That link cannot be queued. Auto Apply needs a public https job link, and never runs on LinkedIn or Indeed. Apply there yourself.");
  // the admin's switch for the whole feature
  if (!(await featureFlags()).autoApply) throw new DashboardError("Auto Apply is switched off for now.", 403);
  // the resume has to be one of the person's own, anything else is not found
  const resume = await getResume(user.id, resumeId);
  if (!resume) throw new DashboardError("We could not find that resume.", 404);
  // a day's worth on its own count, checked before the tracker card is made so a refused run leaves nothing behind
  const cap = RATE_LIMITS["apply-day"];
  if (!(await withinLimit(user.id, "apply-day", cap, Date.now(), DAY_MS))) throw new DashboardError(`You have queued ${cap} applications today. The rest wait until tomorrow.`, 429);

  const jobId = await trackerCardFor(user.id, { title, company, url, resumeId: resume.id });
  const row = await queueApplyRequest(user.id, { jobId, applyUrl: url, resumeId: resume.id, title, company });

  // when the runner's workflow can be started right away, start it after the answer has gone out. nothing is waited for
  const config = dispatchConfig();
  if (config) after(() => dispatchRunner(config));
  return { id: row.id, status: row.status };
});
