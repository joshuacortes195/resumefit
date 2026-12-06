import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { POST as reviewPost } from "@/app/api/dashboard/review/[id]/route";
import { GET as reviewGet } from "@/app/api/dashboard/review/route";
import { GET as trackerGet } from "@/app/api/dashboard/tracker/route";
import { POST as ingestPost } from "@/app/api/email/ingest/route";
import { getDb, schema } from "@/db";
import type { ProviderRequest } from "@/lib/ai/providers";
import { clearBreakers, type ReadyProvider } from "@/lib/ai/router";
import { createDashboardToken } from "@/lib/data/dashboard-token";
import { ingestEmail, purgeOldReviews } from "@/lib/data/email";
import { createEmailToken, revokeEmailToken } from "@/lib/data/email-token";
import { createExtensionToken, userForToken } from "@/lib/data/extension";
import { createJob, getJob, listInterviews } from "@/lib/data/jobs";

const BASE = "https://resumefit.test/api";
// a moment a few hours ago, when each test email "arrived"
const received = () => new Date(Date.now() - 3 * 3_600_000);

// an email as the mail script posts it, sent with a given key
const send = (token: string, email: Partial<{ messageId: string; from: string; subject: string; body: string; receivedAt: string; verified: boolean }>, headers: Record<string, string> = {}) =>
  ingestPost(
    new Request(`${BASE}/email/ingest`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({ messageId: randomUUID(), from: "Acme Recruiting <jobs@acme.com>", subject: "Hello", body: "Hi", receivedAt: received().toISOString(), ...email }),
    }),
  );

// a read or a choice from the dashboard with its key
const dashRead = (path: string, token: string) => new Request(`${BASE}/dashboard${path}`, { headers: { authorization: `Bearer ${token}` } });
const decide = (id: string, token: string, body: unknown) =>
  reviewPost(new Request(`${BASE}/dashboard/review/${id}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

// a person with all three keys
async function person() {
  const db = await getDb();
  const id = randomUUID();
  await db.insert(schema.users).values({ id, email: `mail-${id}@example.com` });
  return { id, email: await createEmailToken(id), dashboard: await createDashboardToken(id), extension: await createExtensionToken(id) };
}

// the stage changes written for a card
async function changesFor(jobId: string) {
  const db = await getDb();
  return db.select({ from: schema.jobStageChanges.fromStatus, to: schema.jobStageChanges.toStatus, source: schema.jobStageChanges.source }).from(schema.jobStageChanges).where(eq(schema.jobStageChanges.jobId, jobId));
}

// a fake model that plays back one reply and remembers what it was shown
function fakeModel(reply: string): ReadyProvider & { requests: ProviderRequest[] } {
  const requests: ProviderRequest[] = [];
  return { name: "gemini", model: "g", fastModel: "g-fast", requests, call: async (request) => (requests.push(request), { text: reply, tokensIn: 1, tokensOut: 1 }) };
}

beforeEach(async () => {
  await clearBreakers();
  const db = await getDb();
  await db.delete(schema.appSettings).where(like(schema.appSettings.key, "rate:%"));
});

describe("the email key", () => {
  it("works only on the intake, and no other key works there", async () => {
    const pat = await person();
    expect((await send(pat.email, {})).status).toBe(200);
    expect((await send(pat.dashboard, {})).status).toBe(401);
    expect((await send(pat.extension, {})).status).toBe(401);
    expect((await send("rfe_made-up", {})).status).toBe(401);
    // and the email key reads nothing from the dashboard or the extension routes
    expect((await reviewGet(dashRead("/review", pat.email))).status).toBe(401);
    expect(await userForToken(pat.email)).toBeNull();
    // no browser is ever told it may call it
    const answer = await send(pat.email, {}, { origin: "https://evil.example" });
    expect(answer.headers.get("access-control-allow-origin")).toBeNull();
    // turned off, it stops working
    await revokeEmailToken(pat.id);
    expect((await send(pat.email, {})).status).toBe(401);
  });

  it("turns away a malformed email", async () => {
    const pat = await person();
    for (const bad of [{ messageId: "" }, { receivedAt: "yesterday" }, { body: "x".repeat(20_001) }, { extra: 1 }]) expect((await send(pat.email, bad as never)).status, JSON.stringify(bad).slice(0, 40)).toBe(400);
  });
});

describe("what the intake does with an email", () => {
  it("moves a matching card forward, records it as from email, and never acts on the same message twice", async () => {
    const pat = await person();
    const job = await createJob(pat.id, { title: "Embedded Software Intern", company: "Rivian", status: "applied" });
    const email = { messageId: "msg-1", from: "Rivian Recruiting <recruiting@rivian.com>", subject: "Interview invitation - Embedded Software Intern", body: "We would like to invite you to a technical interview. Your interview is scheduled for 12/20/2099 at 2:00 PM PT." };
    expect(await (await send(pat.email, email)).json()).toMatchObject({ result: "moved", jobId: job.id, status: "interview" });
    expect((await getJob(pat.id, job.id))?.status).toBe("interview");
    expect(await changesFor(job.id)).toEqual([{ from: "applied", to: "interview", source: "email" }]);
    // the stated time became an interview on the card
    expect((await listInterviews(pat.id, job.id)).map((interview) => interview.datetime?.toISOString())).toEqual(["2099-12-20T22:00:00.000Z"]);

    // the same message again changes nothing
    expect(await (await send(pat.email, email)).json()).toMatchObject({ result: "moved", repeat: true });
    expect(await changesFor(job.id)).toHaveLength(1);
    expect(await listInterviews(pat.id, job.id)).toHaveLength(1);
  });

  it("only moves forward, but a rejection lands from any stage", async () => {
    const pat = await person();
    const job = await createJob(pat.id, { title: "Software Engineer Intern", company: "Anduril", status: "interview" });
    // a late confirmation leaves it in interview
    expect(await (await send(pat.email, { from: "Anduril <no-reply@greenhouse-mail.io>", subject: "Thank you for applying to Anduril", body: "We have received your application." })).json()).toMatchObject({ result: "kept", status: "interview" });
    expect((await getJob(pat.id, job.id))?.status).toBe("interview");
    expect(await (await send(pat.email, { from: "Anduril <no-reply@greenhouse-mail.io>", subject: "Update on your application to Anduril", body: "Unfortunately, we have decided to move forward with other candidates." })).json()).toMatchObject({ result: "moved", status: "rejected" });
  });

  it("makes a card for a company with no card, and keeps an assessment's due date", async () => {
    const pat = await person();
    const answer = await (await send(pat.email, { from: "Shield AI <noreply@hackerrank.com>", subject: "Shield AI invites you to a coding challenge", body: "Please complete the online assessment for the Autonomy Software Intern role. You have 7 days to complete it." })).json();
    expect(answer).toMatchObject({ result: "created", status: "oa" });
    const card = await getJob(pat.id, answer.jobId);
    expect(card).toMatchObject({ company: "Shield AI", status: "oa" });
    expect(card?.dateApplied).not.toBeNull();
    // the dashboard hears about the new card as a move, and sees the due date
    const tracker = await (await trackerGet(dashRead(`/tracker?since=${encodeURIComponent(new Date(Date.now() - 60_000).toISOString())}`, pat.dashboard))).json();
    expect(tracker.counts.oa).toBe(1);
    expect(tracker.changes).toEqual([expect.objectContaining({ jobId: answer.jobId, from: "saved", to: "oa", source: "email" })]);
    expect(tracker.deadlines).toEqual([expect.objectContaining({ jobId: answer.jobId, kind: "oa" })]);
    // 7 days after the email came in, give or take the moments the test took
    expect(Math.abs(Date.parse(tracker.deadlines[0].dueAt) - (received().getTime() + 7 * 86_400_000))).toBeLessThan(60_000);
  });

  it("ignores mail that is not about an application and saves nothing of it", async () => {
    const pat = await person();
    expect(await (await send(pat.email, { from: "LinkedIn <jobalerts-noreply@linkedin.com>", subject: "New jobs for you", body: "Apply now" })).json()).toMatchObject({ result: "ignored" });
    expect(await (await send(pat.email, { from: "Mom <mom@gmail.com>", subject: "Dinner", body: "Sunday?" })).json()).toMatchObject({ result: "ignored" });
    const db = await getDb();
    expect(await db.select().from(schema.emailReviews).where(eq(schema.emailReviews.userId, pat.id))).toEqual([]);
  });
});

describe("who an email has to come from to act on its own", () => {
  it("sends a rejection from a stranger's site to review instead of moving the card", async () => {
    const pat = await person();
    const job = await createJob(pat.id, { title: "Software Engineer Intern", company: "Stripe", status: "interview" });
    const answer = await (await send(pat.email, { from: "Stripe Recruiting <recruiting@stripe-careers.net>", subject: "Your application to Stripe", body: "Unfortunately we are not moving forward with your application." })).json();
    expect(answer).toMatchObject({ result: "review", jobId: job.id });
    expect((await getJob(pat.id, job.id))?.status).toBe("interview");
    expect(await changesFor(job.id)).toEqual([]);
  });

  it("never makes a card from a stranger's site, even an offer", async () => {
    const pat = await person();
    const answer = await (await send(pat.email, { from: "Careers <careers@totally-real.example>", subject: "Your offer from Initrode", body: "We are pleased to extend an offer for the Software Intern role." })).json();
    expect(answer.result).toBe("review");
    const db = await getDb();
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.userId, pat.id))).toEqual([]);
  });

  it("trusts the site of the card's own posting link", async () => {
    const pat = await person();
    const job = await createJob(pat.id, { title: "Robotics Intern", company: "Initech", url: "https://jobs.initech-careers.com/42", status: "applied" });
    const answer = await (await send(pat.email, { from: "Initech <hr@initech-careers.com>", subject: "Interview invitation from Initech", body: "We'd like to schedule an interview with you." })).json();
    expect(answer).toMatchObject({ result: "moved", jobId: job.id, status: "interview" });
  });

  it("sends an email the mail script marked unverified to review, even from a job system", async () => {
    const pat = await person();
    const job = await createJob(pat.id, { title: "Software Engineer Intern", company: "Anduril", status: "applied" });
    const rejection = { from: "Anduril <no-reply@greenhouse-mail.io>", subject: "Update on your application to Anduril", body: "Unfortunately, we have decided to move forward with other candidates." };
    expect(await (await send(pat.email, { ...rejection, verified: false })).json()).toMatchObject({ result: "review" });
    expect((await getJob(pat.id, job.id))?.status).toBe("applied");
    // marked verified, or left out like older scripts do, it acts as before
    expect(await (await send(pat.email, { ...rejection, verified: true })).json()).toMatchObject({ result: "moved", status: "rejected" });
    expect((await send(pat.email, { verified: "yes" } as never)).status).toBe(400);
  });
});

describe("the review list", () => {
  it("holds an email it cannot tie to one card, with a guess, until the person files or dismisses it", async () => {
    const pat = await person();
    const older = await createJob(pat.id, { title: "Software Engineer Intern", company: "Anduril", status: "applied" });
    const newer = await createJob(pat.id, { title: "Embedded Software Intern", company: "Anduril", status: "applied" });
    // the email says interview but not which of the two roles
    const answer = await (await send(pat.email, { from: "Anduril Talent <talent@anduril.com>", subject: "Interview invitation from Anduril", body: "We'd like to schedule an interview with you. Reach me at jane@anduril.com or 555-123-4567." })).json();
    expect(answer.result).toBe("review");
    expect((await getJob(pat.id, older.id))?.status).toBe("applied");

    const { items } = await (await reviewGet(dashRead("/review", pat.dashboard))).json();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ subject: "Interview invitation from Anduril", from: "Anduril Talent (anduril.com)", guess: { status: "interview", jobId: newer.id, company: "Anduril" } });
    // the kept piece of the body has the address and the number scrubbed out
    expect(items[0].snippet).not.toContain("jane@anduril.com");
    expect(items[0].snippet).not.toContain("555-123-4567");

    // filing it onto the older card moves that one
    expect((await decide(items[0].id, pat.dashboard, { action: "assign", jobId: older.id, status: "interview" })).status).toBe(200);
    expect((await getJob(pat.id, older.id))?.status).toBe("interview");
    expect(await changesFor(older.id)).toEqual([{ from: "applied", to: "interview", source: "email" }]);
    expect((await (await reviewGet(dashRead("/review", pat.dashboard))).json()).items).toEqual([]);
    // it's gone, so a second choice finds nothing
    expect((await decide(items[0].id, pat.dashboard, { action: "dismiss" })).status).toBe(404);
  });

  it("dismisses, refuses someone else's card or email, and checks what it is sent", async () => {
    const pat = await person();
    const stranger = await person();
    await createJob(pat.id, { title: "A Intern", company: "Globex", status: "applied" });
    await createJob(pat.id, { title: "B Intern", company: "Globex", status: "applied" });
    await send(pat.email, { from: "Globex <jobs@globex.com>", subject: "Your interview with Globex", body: "Let's schedule an interview." });
    const [item] = (await (await reviewGet(dashRead("/review", pat.dashboard))).json()).items;
    const theirs = await createJob(stranger.id, { title: "C Intern", company: "Initech" });

    expect((await decide(item.id, stranger.dashboard, { action: "dismiss" })).status).toBe(404);
    expect((await decide(item.id, pat.dashboard, { action: "assign", jobId: theirs.id, status: "interview" })).status).toBe(404);
    expect((await decide(item.id, pat.dashboard, { action: "assign", jobId: theirs.id, status: "hired" })).status).toBe(400);
    expect((await decide("not-an-id", pat.dashboard, { action: "dismiss" })).status).toBe(404);
    expect((await decide(item.id, pat.dashboard, { action: "dismiss" })).status).toBe(200);
    expect((await (await reviewGet(dashRead("/review", pat.dashboard))).json()).items).toEqual([]);
  });

  it("drops review emails nobody handled within a month", async () => {
    const pat = await person();
    await send(pat.email, { from: "Talent <talent@varda.com>", subject: "About your candidacy", body: "Could you confirm your graduation date?" });
    const db = await getDb();
    await db.update(schema.emailReviews).set({ createdAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(schema.emailReviews.userId, pat.id));
    expect(await purgeOldReviews()).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(schema.emailReviews).where(eq(schema.emailReviews.userId, pat.id))).toEqual([]);
  });
});

describe("asking a model about an unclear email", () => {
  const unclear = { from: "Talent <talent@vast.com>", subject: "Following up on your application", body: "Hi Joshua, write to me at jane@vast.com. We have news about the Flight Software Intern role, see https://vast.com/x. ".repeat(40), receivedAt: received() };

  it("sends only a scrubbed, trimmed piece of it, and even a sure answer only becomes a guess in review", async () => {
    const pat = await person();
    const model = fakeModel(JSON.stringify({ is_job_application: true, stage: "interview", company: "Vast", job_title: "Flight Software Intern", confidence: "high" }));
    const answer = await ingestEmail(pat.id, "m-ai-1", unclear, { providers: [model] });
    expect(answer).toMatchObject({ result: "review" });
    // no card was made, the model's read waits as a low confidence guess
    const { items } = await (await reviewGet(dashRead("/review", pat.dashboard))).json();
    expect(items[0].guess).toMatchObject({ status: "interview", company: "Vast", confidence: "low" });
    const db = await getDb();
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.userId, pat.id))).toEqual([]);
    const seen = model.requests[0]?.prompt ?? "";
    expect(seen).not.toContain("jane@vast.com");
    expect(seen).not.toContain("https://vast.com/x");
    expect(seen.length).toBeLessThan(1700);
  });

  it("sends an unsure answer to review, and with no model at all it waits for the person", async () => {
    const pat = await person();
    const unsure = fakeModel(JSON.stringify({ is_job_application: true, stage: "interview", company: "Vast", job_title: null, confidence: "low" }));
    expect(await ingestEmail(pat.id, "m-ai-2", unclear, { providers: [unsure] })).toMatchObject({ result: "review" });
    expect(await ingestEmail(pat.id, "m-ai-3", unclear, { providers: [] })).toMatchObject({ result: "review" });
    const notJob = fakeModel(JSON.stringify({ is_job_application: false, stage: null, company: null, job_title: null, confidence: "high" }));
    expect(await ingestEmail(pat.id, "m-ai-4", unclear, { providers: [notJob] })).toMatchObject({ result: "ignored" });
  });
});

describe("the daily cap", () => {
  it("stops at 400 emails a day, on its own count", async () => {
    const pat = await person();
    const db = await getDb();
    // the day's count already at the cap
    await db.insert(schema.appSettings).values({ key: `rate:${pat.id}:email-day`, value: { start: Date.now(), count: 400 } });
    const answer = await send(pat.email, {});
    expect(answer.status).toBe(429);
    expect((await answer.json()).error).toContain("400 emails today");
  });
});
