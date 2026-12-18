import { randomUUID } from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as dashboardApplyGet, POST as dashboardApplyPost } from "@/app/api/dashboard/apply/route";
import { POST as applicationsPost } from "@/app/api/ext/applications/route";
import { POST as answerPost } from "@/app/api/ext/answer/route";
import { GET as coverLetterGet } from "@/app/api/ext/cover-letter/route";
import { POST as jobsPost } from "@/app/api/ext/jobs/route";
import { POST as linkedinPost } from "@/app/api/ext/linkedin/route";
import { POST as scanPost } from "@/app/api/ext/scan/route";
import { GET as fileGet } from "@/app/api/ext/resumes/[id]/file/route";
import { GET as dashboardResumesGet } from "@/app/api/dashboard/resumes/route";
import { GET as meGet } from "@/app/api/ext/me/route";
import { POST as claimPost } from "@/app/api/runner/claim/route";
import { GET as runnerPendingGet } from "@/app/api/runner/pending/route";
import { POST as finishPost } from "@/app/api/runner/finish/route";
import { getDb, schema } from "@/db";
import { createDashboardToken, userForDashboardToken } from "@/lib/data/dashboard-token";
import { createEmailToken, userForEmailToken } from "@/lib/data/email-token";
import { createExtensionToken, userForToken } from "@/lib/data/extension";
import { claimApplyRequest, queueApplyRequest } from "@/lib/data/apply-requests";
import { recordApplication } from "@/lib/data/applications";
import { createJob } from "@/lib/data/jobs";
import { saveResume } from "@/lib/data/resumes";
import { createRunnerToken, revokeRunnerToken, runnerTokenStatus, userForRunnerToken } from "@/lib/data/runner-token";
import { saveFeatureFlags, featureFlags } from "@/lib/data/settings";
import { SHIPPED_EXTENSION_ID } from "@/lib/extension-client";
import { isUuid } from "@/lib/ids";
import { RATE_LIMITS } from "@/lib/rate-limit";

const BASE = "https://resumefit.test/api";
// a moment that is well past the 15 minute claim window, and one that is inside it
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

const RESUME = `Pat Lee
pat@example.com

Work Experience
Software Engineering Intern, Acme Robotics
Jun 2025 - Aug 2025
• Built ROS nodes in C++ and Python for a robot arm

Skills
C++, Python, ROS, Linux, Git
`;

// a person with a resume and one key of each kind
async function person() {
  const db = await getDb();
  const id = randomUUID();
  await db.insert(schema.users).values({ id, email: `runner-${id}@example.com` });
  const resume = await saveResume(id, { name: "Base", text: RESUME });
  return { id, resume, runner: await createRunnerToken(id), dashboard: await createDashboardToken(id), extension: await createExtensionToken(id) };
}

// a run waiting in the queue for one person, straight into the table
async function queued(userId: string, title = "Robotics Software Intern", applyUrl = `https://boards.greenhouse.io/acme/jobs/${randomUUID()}`) {
  return queueApplyRequest(userId, { jobId: null, applyUrl, resumeId: null, title, company: "Acme" });
}

// a dashboard request with its key and an optional body
const dashboard = (path: string, token: string, init: { method?: string; body?: unknown } = {}) =>
  new Request(`${BASE}/dashboard${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
const queue = (token: string, body: unknown) => dashboardApplyPost(dashboard("/apply", token, { method: "POST", body }));

// runner calls: claim and finish, with the runner key
const claim = (token: string, headers: Record<string, string> = {}) => claimPost(new Request(`${BASE}/runner/claim`, { method: "POST", headers: { authorization: `Bearer ${token}`, ...headers } }));
// the runner reports a run with the claim stamp it was handed. the stamp is read from the row here, the way the runner would have kept it
const finish = async (token: string, body: { id: string; status: string; message?: string }) => {
  const db = await getDb();
  // an id that is not shaped like one is never in the table, so it is not looked up
  const [row] = isUuid(body.id) ? await db.select({ claimedAt: schema.applyRequests.claimedAt }).from(schema.applyRequests).where(eq(schema.applyRequests.id, body.id)) : [];
  const claimedAt = row?.claimedAt?.toISOString() ?? new Date().toISOString();
  return finishPost(new Request(`${BASE}/runner/finish`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ ...body, claimedAt }) }));
};

// a raw finish with exactly the body given, for checking the stamp itself
const finishRaw = (token: string, body: unknown) => finishPost(new Request(`${BASE}/runner/finish`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }));

// the extension's application report, called with any key
const extApplications = (token: string, body: unknown) => applicationsPost(new Request(`${BASE}/ext/applications`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({}) });

// the extension's read of the connection, called with any key
const extMe = (token: string, headers: Record<string, string> = {}) => meGet(new Request(`${BASE}/ext/me`, { headers: { authorization: `Bearer ${token}`, ...headers } }), { params: Promise.resolve({}) });

// the apply rows a person has, straight from the table
async function rowsFor(userId: string) {
  const db = await getDb();
  return db.select().from(schema.applyRequests).where(eq(schema.applyRequests.userId, userId));
}

beforeEach(async () => {
  const db = await getDb();
  // the per minute and per day counts are kept in settings, so each test starts with none
  await db.delete(schema.appSettings).where(like(schema.appSettings.key, "rate:%"));
  await saveFeatureFlags({ findJobs: true, interviewVoice: true, autoApply: true });
});

describe("runner keys", () => {
  it("makes an rfr_ key, keeps only its hash, and opens the runner for its owner", async () => {
    const pat = await person();
    expect(pat.runner.startsWith("rfr_")).toBe(true);
    const db = await getDb();
    const [row] = await db.select().from(schema.runnerTokens).where(eq(schema.runnerTokens.userId, pat.id));
    expect(row?.tokenHash).not.toBe(pat.runner);
    expect((await userForRunnerToken(pat.runner))?.id).toBe(pat.id);
    expect(await userForRunnerToken("rfr_unknown")).toBeNull();
  });

  it("ends the old key when a new one is made, and leaves the extension key alone", async () => {
    const pat = await person();
    const next = await createRunnerToken(pat.id);
    expect(await userForRunnerToken(pat.runner)).toBeNull();
    expect((await userForRunnerToken(next))?.id).toBe(pat.id);
    expect((await userForToken(pat.extension))?.id).toBe(pat.id);
  });

  it("stops working when revoked, and the settings card says so", async () => {
    const pat = await person();
    expect((await runnerTokenStatus(pat.id)).active).toBe(true);
    await revokeRunnerToken(pat.id);
    expect(await userForRunnerToken(pat.runner)).toBeNull();
    expect((await runnerTokenStatus(pat.id)).active).toBe(false);
  });

  it("stops working after 180 days", async () => {
    const pat = await person();
    const db = await getDb();
    await db
      .update(schema.runnerTokens)
      .set({ expiresAt: minutesAgo(1) })
      .where(eq(schema.runnerTokens.userId, pat.id));
    expect(await userForRunnerToken(pat.runner)).toBeNull();
    const status = await runnerTokenStatus(pat.id);
    expect(status.active).toBe(false);
    expect(status.expiresAt).not.toBeNull();
  });

  it("is only ever the runner's own prefix, and no other key opens the runner", async () => {
    const pat = await person();
    expect(await userForRunnerToken(pat.extension)).toBeNull();
    expect(await userForRunnerToken(pat.dashboard)).toBeNull();
    expect(await userForRunnerToken(await createEmailToken(pat.id))).toBeNull();
    expect(await userForToken(pat.runner)).toBeNull();
    expect(await userForDashboardToken(pat.runner)).toBeNull();
    expect(await userForEmailToken(pat.runner)).toBeNull();
  });
});

describe("which key opens which routes", () => {
  it("refuses a dashboard or extension key on the runner routes", async () => {
    const pat = await person();
    expect((await claim(pat.dashboard)).status).toBe(401);
    expect((await claim(pat.extension)).status).toBe(401);
    expect((await finish(pat.dashboard, { id: randomUUID(), status: "failed" })).status).toBe(401);
    expect((await claim("")).status).toBe(401);
  });

  it("refuses the runner key on the dashboard routes", async () => {
    const pat = await person();
    expect((await dashboardResumesGet(dashboard("/resumes", pat.runner))).status).toBe(401);
    expect((await dashboardApplyGet(dashboard("/apply", pat.runner))).status).toBe(401);
    expect((await queue(pat.runner, { url: "https://boards.greenhouse.io/a/1", title: "Intern", company: "Acme", resumeId: pat.resume.id })).status).toBe(401);
  });

  it("lets the extension's read routes take the runner key, and still refuses the dashboard key there", async () => {
    const pat = await person();
    const ok = await extMe(pat.runner);
    expect(ok.status).toBe(200);
    expect((await ok.json()).user.email).toBe(`runner-${pat.id}@example.com`);
    expect((await extMe(pat.dashboard)).status).toBe(401);
  });

  it("gives the runner routes no cors headers, and keeps them on the extension's routes for its own id", async () => {
    const pat = await person();
    const origin = { origin: `chrome-extension://${SHIPPED_EXTENSION_ID}` };
    const runnerReply = await claim(pat.runner, origin);
    expect(runnerReply.status).toBe(200);
    expect(runnerReply.headers.get("access-control-allow-origin")).toBeNull();
    const extReply = await extMe(pat.runner, origin);
    expect(extReply.headers.get("access-control-allow-origin")).toBe(`chrome-extension://${SHIPPED_EXTENSION_ID}`);
  });
});

describe("which extension routes the runner key opens", () => {
  it("refuses the runner key on the job save, linkedin and scan routes", async () => {
    const pat = await person();
    const params = { params: Promise.resolve({}) };
    const post = (path: string) => new Request(`${BASE}/ext/${path}`, { method: "POST", headers: { authorization: `Bearer ${pat.runner}`, "content-type": "application/json" }, body: "{}" });
    expect((await jobsPost(post("jobs"), params)).status).toBe(401);
    expect((await linkedinPost(post("linkedin"), params)).status).toBe(401);
    expect((await scanPost(post("scan"), params)).status).toBe(401);
  });

  it("lets the routes the runner needs take the runner key past the sign in check", async () => {
    const pat = await person();
    const params = { params: Promise.resolve({ id: randomUUID() }) };
    // answer: a saved-only question with nothing saved answers with nothing, not a refusal
    const answer = await answerPost(new Request(`${BASE}/ext/answer`, { method: "POST", headers: { authorization: `Bearer ${pat.runner}`, "content-type": "application/json" }, body: JSON.stringify({ question: "Do you need visa sponsorship?", savedOnly: true }) }), { params: Promise.resolve({}) });
    expect(answer.status).toBe(200);
    // cover letter and resume file: an id that is not theirs is not found, which means the key got past the check
    const letter = await coverLetterGet(new Request(`${BASE}/ext/cover-letter?jobId=${randomUUID()}`, { headers: { authorization: `Bearer ${pat.runner}` } }), { params: Promise.resolve({}) });
    expect(letter.status).toBe(404);
    const file = await fileGet(new Request(`${BASE}/ext/resumes/x`, { headers: { authorization: `Bearer ${pat.runner}` } }), params);
    expect(file.status).toBe(404);
  });
});

describe("claiming runs", () => {
  it("answers null when nothing is waiting", async () => {
    const pat = await person();
    const reply = await claim(pat.runner);
    expect(await reply.json()).toEqual({ request: null });
  });

  it("never hands two runners the same run, even when they ask at the same moment", async () => {
    const pat = await person();
    await queued(pat.id);
    await queued(pat.id);
    const [a, b] = await Promise.all([claimApplyRequest(pat.id), claimApplyRequest(pat.id)]);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a?.id).not.toBe(b?.id);
    expect(await claimApplyRequest(pat.id)).toBeNull();
    const rows = await rowsFor(pat.id);
    expect(rows.every((row) => row.status === "running" && row.attempts === 1)).toBe(true);
  });

  it("takes the oldest waiting run first", async () => {
    const pat = await person();
    const first = await queued(pat.id, "First");
    await queued(pat.id, "Second");
    const reply = await (await claim(pat.runner)).json();
    expect(reply.request.id).toBe(first.id);
    expect(reply.request.attempts).toBe(1);
  });

  it("only ever hands over the key owner's runs", async () => {
    const pat = await person();
    const other = await person();
    const theirs = await queued(other.id);
    expect(await claimApplyRequest(pat.id)).toBeNull();
    expect((await claimApplyRequest(other.id))?.id).toBe(theirs.id);
  });

  it("never hands out a run whose runner went quiet, and closes it out as needs review", async () => {
    const pat = await person();
    const db = await getDb();
    const [stuck] = await db
      .insert(schema.applyRequests)
      .values({ userId: pat.id, applyUrl: "https://boards.greenhouse.io/acme/jobs/9", title: "Stuck", status: "running", claimedAt: minutesAgo(16), attempts: 1 })
      .returning();
    expect(await claimApplyRequest(pat.id)).toBeNull();
    const [row] = await rowsFor(pat.id);
    expect(row).toMatchObject({ id: stuck?.id, status: "needs_review", message: "the last try stopped partway, check whether it was sent" });
    expect(row?.finishedAt).not.toBeNull();
  });

  it("closes out a quiet run that already had two tries the same way, never handing it out again", async () => {
    const pat = await person();
    const db = await getDb();
    await db.insert(schema.applyRequests).values({ userId: pat.id, applyUrl: "https://boards.greenhouse.io/acme/jobs/11", title: "Tried", status: "running", claimedAt: minutesAgo(30), attempts: 2 });
    expect(await claimApplyRequest(pat.id)).toBeNull();
    const [row] = await rowsFor(pat.id);
    expect(row).toMatchObject({ status: "needs_review", message: "the last try stopped partway, check whether it was sent" });
    expect(await claimApplyRequest(pat.id)).toBeNull();
  });

  it("still hands out the next waiting run after closing out a quiet one", async () => {
    const pat = await person();
    const db = await getDb();
    await db.insert(schema.applyRequests).values({ userId: pat.id, applyUrl: "https://boards.greenhouse.io/acme/jobs/12", title: "Quiet", status: "running", claimedAt: minutesAgo(16), attempts: 1 });
    const next = await queued(pat.id, "Waiting");
    expect((await claimApplyRequest(pat.id))?.id).toBe(next.id);
  });

  it("closes out a quiet run as applied when an auto apply send for the same job is on record, but not for a manual one", async () => {
    const pat = await person();
    const db = await getDb();
    const job = await createJob(pat.id, { title: "Intern", company: "Acme", url: "https://boards.greenhouse.io/acme/jobs/400" });
    // a send by auto apply on the same card, at another address
    await recordApplication(pat.id, { jobId: job.id, ats: "Greenhouse", applyUrl: "https://boards.greenhouse.io/acme/jobs/401", status: "applied", fieldsFilled: 1, fieldsNeedingAttention: 0, details: { answers: [], resumeId: null, resumeName: null, coverLetter: false, appliedAt: null, sentBy: "auto" } });
    const [autoRun] = await db.insert(schema.applyRequests).values({ userId: pat.id, jobId: job.id, applyUrl: "https://boards.greenhouse.io/acme/jobs/402", title: "Intern", status: "running", claimedAt: minutesAgo(16), attempts: 1 }).returning();
    // a send the person made by hand on the same card, at another address
    const manualJob = await createJob(pat.id, { title: "Analyst", company: "Acme", url: "https://boards.greenhouse.io/acme/jobs/410" });
    await recordApplication(pat.id, { jobId: manualJob.id, ats: "Greenhouse", applyUrl: "https://boards.greenhouse.io/acme/jobs/411", status: "applied", fieldsFilled: 0, fieldsNeedingAttention: 0, details: { answers: [], resumeId: null, resumeName: null, coverLetter: false, appliedAt: null, sentBy: "me" } });
    const [manualRun] = await db.insert(schema.applyRequests).values({ userId: pat.id, jobId: manualJob.id, applyUrl: "https://boards.greenhouse.io/acme/jobs/412", title: "Analyst", status: "running", claimedAt: minutesAgo(16), attempts: 1 }).returning();
    expect(await claimApplyRequest(pat.id)).toBeNull();
    const rows = await rowsFor(pat.id);
    expect(rows.find((row) => row.id === autoRun?.id)).toMatchObject({ status: "applied", message: "already sent on an earlier try" });
    expect(rows.find((row) => row.id === manualRun?.id)).toMatchObject({ status: "needs_review" });
  });

  it("leaves a run alone while its claim is still inside 15 minutes", async () => {
    const pat = await person();
    const db = await getDb();
    await db.insert(schema.applyRequests).values({ userId: pat.id, applyUrl: "https://boards.greenhouse.io/acme/jobs/10", title: "Busy", status: "running", claimedAt: minutesAgo(14), attempts: 1 });
    expect(await claimApplyRequest(pat.id)).toBeNull();
  });

  it("does not hand out a stale run whose send already went through, and finishes it as applied instead", async () => {
    const pat = await person();
    const db = await getDb();
    const sentUrl = "https://boards.greenhouse.io/acme/jobs/300";
    // the first runner's send landed, but it went quiet before reporting
    const [stale] = await db.insert(schema.applyRequests).values({ userId: pat.id, applyUrl: sentUrl, title: "Sent", status: "running", claimedAt: minutesAgo(16), attempts: 1 }).returning();
    await db.insert(schema.applications).values({ userId: pat.id, applyUrl: sentUrl, status: "applied" });
    const next = await queued(pat.id, "Next one");
    const handed = await claimApplyRequest(pat.id);
    expect(handed?.id).toBe(next.id);
    const [row] = (await rowsFor(pat.id)).filter((run) => run.id === stale?.id);
    expect(row).toMatchObject({ status: "applied", message: "already sent on an earlier try" });
  });

  it("lets the runner that owned a quiet run report its send late, and refuses any other stamp", async () => {
    const pat = await person();
    const db = await getDb();
    const run = await queued(pat.id);
    await claimApplyRequest(pat.id);
    // the runner goes quiet, so its claim is 16 minutes old and the next claim closes the run out as needs review
    const ownStamp = minutesAgo(16);
    await db.update(schema.applyRequests).set({ claimedAt: ownStamp }).where(eq(schema.applyRequests.id, run.id));
    expect(await claimApplyRequest(pat.id)).toBeNull();
    const [closed] = (await rowsFor(pat.id)).filter((row) => row.id === run.id);
    expect(closed?.status).toBe("needs_review");
    // a report with a stamp that was never this claim's is refused
    expect((await finishRaw(pat.runner, { id: run.id, status: "applied", claimedAt: new Date().toISOString() })).status).toBe(409);
    // the runner's own stamp moves the needs review run on to applied
    expect((await finishRaw(pat.runner, { id: run.id, status: "applied", claimedAt: ownStamp.toISOString() })).status).toBe(200);
    expect((await rowsFor(pat.id)).find((row) => row.id === run.id)?.status).toBe("applied");
  });

  it("answers the runner's pending count without claiming anything, 0 while auto apply is off", async () => {
    const pat = await person();
    const none = await runnerPendingGet(new Request(`${BASE}/runner/pending`, { headers: { authorization: `Bearer ${pat.runner}` } }));
    expect(await none.json()).toEqual({ queued: 0 });
    const run = await queued(pat.id);
    await queued(pat.id, "Another");
    const reply = await runnerPendingGet(new Request(`${BASE}/runner/pending`, { headers: { authorization: `Bearer ${pat.runner}` } }));
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual({ queued: 2 });
    // nothing was claimed by asking
    expect((await rowsFor(pat.id)).every((row) => row.status === "queued")).toBe(true);
    await saveFeatureFlags({ findJobs: true, interviewVoice: true, autoApply: false });
    expect(await (await runnerPendingGet(new Request(`${BASE}/runner/pending`, { headers: { authorization: `Bearer ${pat.runner}` } }))).json()).toEqual({ queued: 0 });
    await saveFeatureFlags({ findJobs: true, interviewVoice: true, autoApply: true });
    expect(run.id).toBeTruthy();
  });

  it("refuses the dashboard and extension keys on the pending count", async () => {
    const pat = await person();
    expect((await runnerPendingGet(new Request(`${BASE}/runner/pending`, { headers: { authorization: `Bearer ${pat.dashboard}` } }))).status).toBe(401);
    expect((await runnerPendingGet(new Request(`${BASE}/runner/pending`, { headers: { authorization: `Bearer ${pat.extension}` } }))).status).toBe(401);
  });

  it("hands the claim stamp to the runner as claimedAt", async () => {
    const pat = await person();
    await queued(pat.id);
    const reply = await (await claim(pat.runner)).json();
    expect(typeof reply.request.claimedAt).toBe("string");
    expect(Number.isNaN(Date.parse(reply.request.claimedAt))).toBe(false);
  });
});

describe("reporting a finished run", () => {
  it("records applied with a message, and the run shows on the dashboard list", async () => {
    const pat = await person();
    const run = await queued(pat.id);
    await claimApplyRequest(pat.id);
    const reply = await finish(pat.runner, { id: run.id, status: "applied", message: "Sent on Greenhouse" });
    expect(reply.status).toBe(200);
    const [row] = await rowsFor(pat.id);
    expect(row?.status).toBe("applied");
    expect(row?.message).toBe("Sent on Greenhouse");
    expect(row?.finishedAt).not.toBeNull();
    const list = await (await dashboardApplyGet(dashboard("/apply", pat.dashboard))).json();
    expect(list.requests[0]).toMatchObject({ id: run.id, status: "applied", message: "Sent on Greenhouse", url: run.applyUrl });
  });

  it("refuses a report for a run that is not running, is not theirs or is already finished", async () => {
    const pat = await person();
    const other = await person();
    // the oldest run is the one claimed, so it goes in first and the waiting one after it
    const claimed = await queued(pat.id);
    await claimApplyRequest(pat.id);
    const waiting = await queued(pat.id);
    expect((await finish(pat.runner, { id: waiting.id, status: "failed" })).status).toBe(409);
    const theirs = await queued(other.id);
    await claimApplyRequest(other.id);
    expect((await finish(pat.runner, { id: theirs.id, status: "failed" })).status).toBe(409);
    expect((await finish(pat.runner, { id: claimed.id, status: "needs_review", message: "Needs an answer" })).status).toBe(200);
    // a needs review note can be upgraded to applied when the send goes through after it
    expect((await finish(pat.runner, { id: claimed.id, status: "applied", message: "Sent" })).status).toBe(200);
    const [row] = (await rowsFor(pat.id)).filter((run) => run.id === claimed.id);
    expect(row?.status).toBe("applied");
    // but a finished run never moves again
    expect((await finish(pat.runner, { id: claimed.id, status: "needs_review" })).status).toBe(409);
    expect((await finish(pat.runner, { id: claimed.id, status: "failed" })).status).toBe(409);
  });

  it("does not let a failed run move to applied", async () => {
    const pat = await person();
    const run = await queued(pat.id);
    await claimApplyRequest(pat.id);
    expect((await finish(pat.runner, { id: run.id, status: "failed" })).status).toBe(200);
    expect((await finish(pat.runner, { id: run.id, status: "applied" })).status).toBe(409);
  });

  it("takes the applications report from the runner key, and a later applied report overwrites the needs review one", async () => {
    const pat = await person();
    const report = (status: string) =>
      extApplications(pat.runner, { applyUrl: "https://boards.greenhouse.io/acme/jobs/300", ats: "Greenhouse", status, fieldsFilled: 3, fieldsNeedingAttention: 0, resumeId: pat.resume.id, coverLetter: false, sentBy: "auto" });
    expect((await report("needs_review")).status).toBe(200);
    expect((await report("applied")).status).toBe(200);
    const db = await getDb();
    const rows = await db.select().from(schema.applications).where(eq(schema.applications.userId, pat.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("applied");
  });

  it("claims nothing while auto apply is switched off", async () => {
    const pat = await person();
    const run = await queued(pat.id);
    await saveFeatureFlags({ findJobs: true, interviewVoice: true, autoApply: false });
    expect(await (await claim(pat.runner)).json()).toEqual({ request: null });
    expect((await rowsFor(pat.id)).find((row) => row.id === run.id)?.status).toBe("queued");
    await saveFeatureFlags({ findJobs: true, interviewVoice: true, autoApply: true });
    expect((await (await claim(pat.runner)).json()).request?.id).toBe(run.id);
  });

  it("only takes applied, needs_review or failed, and a message is shortened, not refused", async () => {
    const pat = await person();
    const run = await queued(pat.id);
    await claimApplyRequest(pat.id);
    expect((await finish(pat.runner, { id: run.id, status: "canceled" })).status).toBe(400);
    expect((await finish(pat.runner, { id: "not-an-id", status: "failed" })).status).toBe(400);
    expect((await finish(pat.runner, { id: run.id, status: "failed", message: "m".repeat(900) })).status).toBe(200);
    const [row] = await rowsFor(pat.id);
    expect(row?.message?.length).toBe(500);
  });
});

describe("queueing a run from the dashboard", () => {
  it("queues the run, makes the tracker card, and reuses that card for the same posting", async () => {
    const pat = await person();
    const body = { url: "https://boards.greenhouse.io/acme/jobs/77", title: "Robotics Software Intern", company: "Acme", resumeId: pat.resume.id };
    const first = await queue(pat.dashboard, body);
    expect(first.status).toBe(200);
    const made = await first.json();
    expect(made.status).toBe("queued");
    const again = await (await queue(pat.dashboard, body)).json();
    expect(again.id).not.toBe(made.id);

    const db = await getDb();
    const cards = await db.select().from(schema.jobs).where(eq(schema.jobs.userId, pat.id));
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ status: "saved", url: body.url, resumeId: pat.resume.id, detectedAts: "Greenhouse" });
    const runs = await rowsFor(pat.id);
    expect(runs.every((run) => run.jobId === cards[0]?.id)).toBe(true);
  });

  it("refuses a bad link, a job site that forbids it, a bad title or company, and a resume that is not theirs", async () => {
    const pat = await person();
    const other = await person();
    const good = { url: "https://boards.greenhouse.io/acme/jobs/5", title: "Intern", company: "Acme", resumeId: pat.resume.id };
    for (const url of ["ftp://example.com/job", "javascript:alert(1)", "example.com/job"]) expect((await queue(pat.dashboard, { ...good, url })).status).toBe(400);
    const linkedin = await queue(pat.dashboard, { ...good, url: "https://www.linkedin.com/jobs/view/1" });
    expect(linkedin.status).toBe(400);
    expect((await linkedin.json()).error).toMatch(/LinkedIn or Indeed/);
    expect((await queue(pat.dashboard, { ...good, url: "https://uk.indeed.com/viewjob?jk=1" })).status).toBe(400);
    expect((await queue(pat.dashboard, { ...good, title: "" })).status).toBe(400);
    expect((await queue(pat.dashboard, { ...good, title: "x".repeat(201) })).status).toBe(400);
    expect((await queue(pat.dashboard, { ...good, company: "x".repeat(201) })).status).toBe(400);
    expect((await queue(pat.dashboard, { ...good, resumeId: "not-a-uuid" })).status).toBe(400);
    expect((await queue(pat.dashboard, { ...good, extra: true })).status).toBe(400);
    expect((await queue(pat.dashboard, { ...good, resumeId: randomUUID() })).status).toBe(404);
    expect((await queue(pat.dashboard, { ...good, resumeId: other.resume.id })).status).toBe(404);
    expect(await rowsFor(pat.id)).toHaveLength(0);
  });

  it("is refused while the admin has auto apply switched off", async () => {
    const pat = await person();
    await saveFeatureFlags({ findJobs: true, interviewVoice: true, autoApply: false });
    expect((await featureFlags()).autoApply).toBe(false);
    const reply = await queue(pat.dashboard, { url: "https://boards.greenhouse.io/acme/jobs/6", title: "Intern", company: "Acme", resumeId: pat.resume.id });
    expect(reply.status).toBe(403);
    expect(await rowsFor(pat.id)).toHaveLength(0);
  });

  it("allows 25 a day and turns the 26th away, without making its tracker card", async () => {
    const pat = await person();
    expect(RATE_LIMITS["apply-day"]).toBe(25);
    for (let i = 0; i < 25; i += 1) {
      expect((await queue(pat.dashboard, { url: `https://boards.greenhouse.io/acme/jobs/${i}`, title: `Intern ${i}`, company: "Acme", resumeId: pat.resume.id })).status).toBe(200);
    }
    const over = await queue(pat.dashboard, { url: "https://boards.greenhouse.io/acme/jobs/99", title: "Intern 99", company: "Acme", resumeId: pat.resume.id });
    expect(over.status).toBe(429);
    const db = await getDb();
    const cards = await db.select().from(schema.jobs).where(and(eq(schema.jobs.userId, pat.id), eq(schema.jobs.title, "Intern 99")));
    expect(cards).toHaveLength(0);
    expect(await rowsFor(pat.id)).toHaveLength(25);
  });

  it("lists the resumes a dashboard can pick from, only the person's own", async () => {
    const pat = await person();
    await person();
    const reply = await (await dashboardResumesGet(dashboard("/resumes", pat.dashboard))).json();
    expect(reply.resumes.map((resume: { id: string }) => resume.id)).toEqual([pat.resume.id]);
    expect(typeof reply.resumes[0].updatedAt).toBe("string");
  });

  it("reuses a tracker card that was already saved for the same posting", async () => {
    const pat = await person();
    const card = await createJob(pat.id, { title: "Intern", company: "Acme", url: "https://boards.greenhouse.io/acme/jobs/8", status: "interview" });
    const reply = await (await queue(pat.dashboard, { url: "https://boards.greenhouse.io/acme/jobs/8", title: "Intern", company: "Acme", resumeId: pat.resume.id })).json();
    expect(reply.status).toBe("queued");
    const [row] = await rowsFor(pat.id);
    expect(row?.jobId).toBe(card.id);
  });
});
