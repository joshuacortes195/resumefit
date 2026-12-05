import { timingSafeEqual } from "node:crypto";
import { purgeOldReviews } from "@/lib/data/email";
import { serverEnv } from "@/lib/env";
import { sweepSearches } from "@/lib/job-search";
import { refreshFeed, savedJobs } from "@/lib/jobs-feed";
import { RATE_LIMITS, sweepRateLimits, withinLimit } from "@/lib/rate-limit";

// how long the address stays shut after a visit when there is no secret
const OPEN_WINDOW_MS = 10 * 60_000;

// this one is allowed to run for a while, it is fetching many companies' openings
export const maxDuration = 60;

// true when the visit carries the secret the host sends with its own scheduled visits
function fromScheduler(request: Request, secret: string): boolean {
  const sent = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return sent.length === wanted.length && timingSafeEqual(sent, wanted);
}

// visited every hour to refresh the saved job openings. it only refetches companies whose openings have gone stale,
// so visiting it more often does no harm and no extra work
export async function GET(request: Request): Promise<Response> {
  try {
    // with a secret set, only the scheduler gets in. without one, the address still cannot be hammered:
    // one visit every ten minutes from everyone put together is all it will answer, and the daily visit needs just one
    const secret = serverEnv().CRON_SECRET;
    if (secret ? !fromScheduler(request, secret) : !(await withinLimit("everyone", "feed-refresh", RATE_LIMITS["feed-refresh"], Date.now(), OPEN_WINDOW_MS))) return Response.json({ ok: false }, { status: secret ? 401 : 429 });
    // the daily visit is also when old rate limit counters get cleared out. a failure here never stops the refresh
    await sweepRateLimits().catch(() => 0);
    // and searches nobody has repeated in a week
    await sweepSearches().catch(() => undefined);
    // and job emails left in review for over a month
    await purgeOldReviews().catch(() => 0);
    const result = await refreshFeed(50_000);
    // how much is saved now, handy when checking that the feed is healthy
    const pool = await savedJobs();
    return Response.json({ ok: true, ...result, boards: pool.boards, jobs: pool.jobs.length });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
