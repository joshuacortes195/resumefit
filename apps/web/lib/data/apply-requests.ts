import { and, count, desc, eq, or, sql } from "drizzle-orm";
import { detectAts } from "@resumefit/scoring";
import { getDb, schema } from "@/db";
import { openDetails } from "@/lib/data/applications";
import { createJob, findCard } from "@/lib/data/jobs";
import { STALE_CLAIM_MS } from "@/lib/apply-request";

export type ApplyRequestRow = typeof schema.applyRequests.$inferSelect;

// what the runner is handed when it claims a run. claimedAt is the claim's own stamp, the runner sends it back on finish
export type ClaimedRun = { id: string; jobId: string | null; applyUrl: string; resumeId: string | null; title: string; company: string | null; attempts: number; claimedAt: Date };

// a run claimed longer ago than the window, which counts as its runner having gone quiet
const staleBefore = sql`${schema.applyRequests.claimedAt} < now() - cast(${STALE_CLAIM_MS} as integer) * interval '1 millisecond'`;

// the tracker card for a posting, the one already saved when there is one, otherwise a new card in the saved column.
// this is the same find-or-create the extension's job save uses
export async function trackerCardFor(userId: string, posting: { title: string; company: string | null; url: string; resumeId: string }): Promise<string> {
  const existing = await findCard(userId, posting);
  if (existing) return existing;
  const job = await createJob(userId, { title: posting.title, company: posting.company, url: posting.url, detectedAts: detectAts(posting.url, "")?.name ?? null, resumeId: posting.resumeId });
  return job.id;
}

// puts a run in the queue for the cloud runner to pick up
export async function queueApplyRequest(userId: string, run: { jobId: string | null; applyUrl: string; resumeId: string | null; title: string; company: string | null }): Promise<ApplyRequestRow> {
  const db = await getDb();
  const [row] = await db.insert(schema.applyRequests).values({ userId, ...run, status: "queued" }).returning();
  if (!row) throw new Error("Could not queue the application.");
  return row;
}

// the newest runs of one person, with where each one got to
export async function listApplyRequests(userId: string, limit = 20) {
  const db = await getDb();
  return db
    .select({
      id: schema.applyRequests.id,
      // the posting link, so josh.hq can match a duplicate by its link
      url: schema.applyRequests.applyUrl,
      title: schema.applyRequests.title,
      company: schema.applyRequests.company,
      status: schema.applyRequests.status,
      message: schema.applyRequests.message,
      createdAt: schema.applyRequests.createdAt,
      finishedAt: schema.applyRequests.finishedAt,
    })
    .from(schema.applyRequests)
    .where(eq(schema.applyRequests.userId, userId))
    .orderBy(desc(schema.applyRequests.createdAt))
    .limit(limit);
}

// how many runs are waiting for this person's runner. only counts, nothing is claimed or changed
export async function countQueuedApplyRequests(userId: string): Promise<number> {
  const db = await getDb();
  const [row] = await db
    .select({ queued: count() })
    .from(schema.applyRequests)
    .where(and(eq(schema.applyRequests.userId, userId), eq(schema.applyRequests.status, "queued")));
  return row?.queued ?? 0;
}

// hands out the oldest waiting run, in a single statement. two runners asking at once get two different runs, because a row
// already being taken is skipped rather than waited on. null when nothing is waiting.
// a run whose runner went quiet is never handed out again, since its send may already have happened. it is closed out first
export async function claimApplyRequest(userId: string): Promise<ClaimedRun | null> {
  const db = await getDb();
  // every quiet run is closed out: applied when its send is on record, otherwise needs_review so the person checks it themselves
  const quiet = await db
    .select({ id: schema.applyRequests.id, jobId: schema.applyRequests.jobId, applyUrl: schema.applyRequests.applyUrl })
    .from(schema.applyRequests)
    .where(and(eq(schema.applyRequests.userId, userId), eq(schema.applyRequests.status, "running"), staleBefore));
  for (const run of quiet) {
    const sent = await alreadySent(userId, run.jobId, run.applyUrl);
    await db
      .update(schema.applyRequests)
      .set(sent ? { status: "applied", message: "already sent on an earlier try", finishedAt: sql`now()` } : { status: "needs_review", message: "the last try stopped partway, check whether it was sent", finishedAt: sql`now()` })
      .where(and(eq(schema.applyRequests.id, run.id), eq(schema.applyRequests.status, "running"), staleBefore));
  }

  // the claim stamp is set from the app's clock so the runner can send back the exact same moment on finish
  const claimedAt = new Date();
  const [claimed] = await db
    .update(schema.applyRequests)
    .set({ status: "running", claimedAt, attempts: sql`${schema.applyRequests.attempts} + 1` })
    .where(
      eq(
        schema.applyRequests.id,
        sql`(select ${schema.applyRequests.id} from ${schema.applyRequests} where ${schema.applyRequests.userId} = ${userId} and ${schema.applyRequests.status} = 'queued' order by ${schema.applyRequests.createdAt} for update skip locked limit 1)`,
      ),
    )
    .returning({
      id: schema.applyRequests.id,
      jobId: schema.applyRequests.jobId,
      applyUrl: schema.applyRequests.applyUrl,
      resumeId: schema.applyRequests.resumeId,
      title: schema.applyRequests.title,
      company: schema.applyRequests.company,
      attempts: schema.applyRequests.attempts,
      claimedAt: schema.applyRequests.claimedAt,
    });
  return claimed ? { ...claimed, claimedAt: claimed.claimedAt ?? claimedAt } : null;
}

// true when an application for the same apply address was already sent, or for the same job when that application was sent by auto apply.
// a job applied to by hand does not stop an auto run for the same card
async function alreadySent(userId: string, jobId: string | null, applyUrl: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .select({ applyUrl: schema.applications.applyUrl, jobId: schema.applications.jobId, aiAnswers: schema.applications.aiAnswers })
    .from(schema.applications)
    .where(and(eq(schema.applications.userId, userId), eq(schema.applications.status, "applied"), or(eq(schema.applications.applyUrl, applyUrl), jobId ? eq(schema.applications.jobId, jobId) : undefined)));
  return rows.some((row) => row.applyUrl === applyUrl || (jobId !== null && row.jobId === jobId && openDetails(row.aiAnswers)?.sentBy === "auto"));
}

// records how a claimed run ended. only the claim that started the run can finish it, matched on its claim stamp, so an old runner
// whose run was taken over cannot finish it. a run still running can finish with any outcome, and a needs_review run can move on to applied
export async function finishApplyRequest(userId: string, id: string, claimedAt: Date, status: "applied" | "needs_review" | "failed", message: string | null): Promise<boolean> {
  const db = await getDb();
  const [row] = await db
    .update(schema.applyRequests)
    .set({ status, message, finishedAt: sql`now()` })
    .where(
      and(
        eq(schema.applyRequests.id, id),
        eq(schema.applyRequests.userId, userId),
        eq(schema.applyRequests.claimedAt, claimedAt),
        or(eq(schema.applyRequests.status, "running"), and(eq(schema.applyRequests.status, "needs_review"), sql`${status} = 'applied'`)),
      ),
    )
    .returning({ id: schema.applyRequests.id });
  return row !== undefined;
}
