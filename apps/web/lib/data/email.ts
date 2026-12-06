import { JOB_STATUSES, type JobStatus } from "@resumefit/shared";
import { and, desc, eq, lt } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { EMAIL_READ_SYSTEM, emailReadPrompt, emailReadSchema } from "@/lib/ai/prompts/email";
import { redact } from "@/lib/ai/redact";
import { generateJSON, readyProviders, type ReadyProvider } from "@/lib/ai/router";
import { addInterview, createJob, getJob, listInterviews, updateJob } from "@/lib/data/jobs";
import { matchCard, movesForward, readEmail, trustedSender, type EmailStage, type IncomingEmail, type Sender } from "@/lib/email-intake";

// what the intake did with one email
export type IntakeResult = "moved" | "created" | "kept" | "review" | "ignored";
export type IntakeAnswer = { result: IntakeResult; jobId?: string; status?: JobStatus; repeat?: boolean };

// the intake's best guess for an email waiting in review, plus any dates it read, so filing it later can use them
export type ReviewGuess = { status: EmailStage | null; jobId: string | null; title: string | null; company: string | null; confidence: "high" | "low"; dueAt?: string | null; interviewAt?: string | null };

// how much of an email a model is shown, and how much of it is kept for the review list
const AI_BODY_CHARS = 1500;
const SNIPPET_CHARS = 300;
// unhandled review emails are dropped after this long
export const REVIEW_KEEP_DAYS = 30;
// a role name for a card made from an email that never says which role
const UNKNOWN_ROLE = "Role from email";

// what a model made of an email, or null when none could be asked or none answered
async function askModel(userId: string, email: IncomingEmail, sender: Sender, providers?: ReadyProvider[]) {
  try {
    const ready = providers ?? (await readyProviders(userId));
    if (ready.length === 0) return null;
    // only the sender's site, the subject and the start of the body go out, with addresses, numbers and links hidden first
    const subject = redact(email.subject).text;
    const body = redact(email.body.slice(0, AI_BODY_CHARS)).text;
    return await generateJSON("email", { system: EMAIL_READ_SYSTEM, prompt: emailReadPrompt(sender.domain, subject, body) }, emailReadSchema, { userId, fast: true, timeoutMs: 10_000, providers: ready });
  } catch {
    // no model, over the cap or a bad answer: the email waits for the person instead
    return null;
  }
}

// a short scrubbed piece of the body for the review list
function snippetOf(body: string): string {
  return redact(body.replace(/\s+/g, " ").trim().slice(0, SNIPPET_CHARS * 2)).text.slice(0, SNIPPET_CHARS);
}

// the date part of a moment, for the card's applied date
const dayOf = (date: Date) => date.toISOString().slice(0, 10);

// adds an assessment due date or an interview time to a card, skipping one it already has
async function addDates(userId: string, jobId: string, dueAt: Date | null, interviewAt: Date | null): Promise<void> {
  const db = await getDb();
  if (dueAt) await db.insert(schema.jobDeadlines).values({ userId, jobId, kind: "oa", dueAt }).onConflictDoNothing();
  if (interviewAt) {
    // the same interview written twice, or already logged by hand within half an hour of it, is left alone
    const near = (await listInterviews(userId, jobId)).some((interview) => interview.datetime && Math.abs(interview.datetime.getTime() - interviewAt.getTime()) < 30 * 60_000);
    if (!near) await addInterview(userId, jobId, { type: "Interview (from email)", datetime: interviewAt, interviewerName: null, phone: null, email: null, meetingLink: null, description: null });
  }
}

// moves a card to a stage, marks when it was applied if it never was, and writes the move as coming from email
async function moveCard(userId: string, jobId: string, stage: JobStatus, received: Date, hadAppliedDate: boolean): Promise<void> {
  await updateJob(userId, jobId, { status: stage, ...(hadAppliedDate || stage === "saved" ? {} : { dateApplied: dayOf(received) }) }, "email");
}

// reads one job email and acts on it: moves a card, makes one, or leaves it for review. the same message id never acts twice
export async function ingestEmail(userId: string, messageId: string, email: IncomingEmail, options: { providers?: ReadyProvider[] } = {}): Promise<IntakeAnswer> {
  const db = await getDb();
  // the message is claimed first, so a repeat or a second request at the same moment finds it taken and does nothing
  const [claimed] = await db.insert(schema.emailMessages).values({ userId, messageId, result: "pending" }).onConflictDoNothing().returning({ id: schema.emailMessages.id });
  if (!claimed) {
    const [seen] = await db.select({ result: schema.emailMessages.result, jobId: schema.emailMessages.jobId }).from(schema.emailMessages).where(and(eq(schema.emailMessages.userId, userId), eq(schema.emailMessages.messageId, messageId))).limit(1);
    return { result: (seen?.result as IntakeResult) ?? "ignored", jobId: seen?.jobId ?? undefined, repeat: true };
  }

  // saves what happened against the message
  const finish = async (answer: IntakeAnswer): Promise<IntakeAnswer> => {
    await db.update(schema.emailMessages).set({ result: answer.result, jobId: answer.jobId ?? null }).where(eq(schema.emailMessages.id, claimed.id));
    return answer;
  };

  try {
    const read = readEmail(email);
    if (!read.isJob) return await finish({ result: "ignored" });

    let { stage, company, title } = read;
    let confidence: "high" | "low" = stage ? "high" : "low";
    // the rules could not tell the stage, so a model gets a scrubbed look
    if (!stage) {
      const reply = await askModel(userId, email, read.sender, options.providers);
      if (reply && !reply.is_job_application) return await finish({ result: "ignored" });
      if (reply) {
        stage = reply.stage;
        company = company ?? reply.company;
        title = title ?? reply.job_title;
        // a model's read is only ever a guess for the person, it never moves or makes a card on its own
        confidence = "low";
      }
    }

    const cards = (await db
      .select({ id: schema.jobs.id, title: schema.jobs.title, company: schema.jobs.company, url: schema.jobs.url, status: schema.jobs.status, updatedAt: schema.jobs.updatedAt, dateApplied: schema.jobs.dateApplied })
      .from(schema.jobs)
      .where(and(eq(schema.jobs.userId, userId), eq(schema.jobs.archived, false))));
    const match = matchCard({ company, title }, cards);
    const sure = stage !== null && confidence === "high";
    // the mail script said the sender failed its checks, so nothing happens without the person
    const mayAct = email.verified !== false;

    // one card clearly fits: it moves forward, or stays put when the email is about an earlier step.
    // only when the sender is a job system or the card's own company, otherwise it goes to review below
    const fitted = match.card && match.sure ? cards.find((entry) => entry.id === match.card?.id) : undefined;
    if (sure && mayAct && fitted && trustedSender(read.sender.domain, fitted, company)) {
      const card = fitted;
      if (movesForward(card.status, stage as EmailStage)) {
        await moveCard(userId, card.id, stage as EmailStage, email.receivedAt, Boolean(card.dateApplied));
        await addDates(userId, card.id, read.dueAt, read.interviewAt);
        return await finish({ result: "moved", jobId: card.id, status: stage as EmailStage });
      }
      await addDates(userId, card.id, read.dueAt, read.interviewAt);
      return await finish({ result: "kept", jobId: card.id, status: card.status });
    }

    // no card at that company: a new one is made in that stage, and its arrival counts as a move so the dashboard hears about it.
    // only from a job system or the company's own site, so a made up email can't put a fake offer on the board
    if (sure && mayAct && company && match.candidates === 0 && trustedSender(read.sender.domain, null, company)) {
      const job = await createJob(userId, { title: title ?? UNKNOWN_ROLE, company, status: stage as EmailStage });
      await updateJob(userId, job.id, { dateApplied: dayOf(email.receivedAt) });
      await db.insert(schema.jobStageChanges).values({ userId, jobId: job.id, fromStatus: "saved", toStatus: stage as EmailStage, source: "email" });
      await addDates(userId, job.id, read.dueAt, read.interviewAt);
      return await finish({ result: "created", jobId: job.id, status: stage as EmailStage });
    }

    // anything else waits for the person, with the likeliest card and stage already picked
    const guess: ReviewGuess = { status: stage, jobId: match.card?.id ?? null, title: match.card?.title ?? title, company: match.card?.company ?? company, confidence: "low", dueAt: read.dueAt?.toISOString() ?? null, interviewAt: read.interviewAt?.toISOString() ?? null };
    const sender = [read.sender.name, read.sender.domain && `(${read.sender.domain})`].filter(Boolean).join(" ").slice(0, 200) || null;
    await db.insert(schema.emailReviews).values({ userId, emailMessageId: claimed.id, sender, subject: email.subject.slice(0, 300), snippet: snippetOf(email.body), receivedAt: email.receivedAt, guess });
    return await finish({ result: "review", jobId: match.card?.id });
  } catch (error) {
    // the claim is let go so the mail script's next try can read it again
    await db.delete(schema.emailMessages).where(eq(schema.emailMessages.id, claimed.id));
    throw error;
  }
}

// one email waiting in review, as the dashboard shows it
export type ReviewItem = { id: string; from: string | null; subject: string; snippet: string | null; receivedAt: string | null; guess: ReviewGuess | null };

// the emails waiting for the person, newest first
export async function listReviews(userId: string, limit = 50): Promise<ReviewItem[]> {
  const db = await getDb();
  const rows = await db.select().from(schema.emailReviews).where(eq(schema.emailReviews.userId, userId)).orderBy(desc(schema.emailReviews.createdAt)).limit(limit);
  // the dates read from the email stay on our side, the dashboard only needs the card and stage guess
  return rows.map((row) => {
    const guess = row.guess as ReviewGuess | null;
    return { id: row.id, from: row.sender, subject: row.subject, snippet: row.snippet, receivedAt: row.receivedAt?.toISOString() ?? null, guess: guess && { status: guess.status, jobId: guess.jobId, title: guess.title, company: guess.company, confidence: guess.confidence } };
  });
}

// what the person decided about an email in review
export type ReviewAction = { action: "assign"; jobId: string; status: JobStatus } | { action: "dismiss" };

// files an email onto a card in the stage the person picked, or dismisses it. either way it leaves the list. false when not found
export async function handleReview(userId: string, reviewId: string, decision: ReviewAction): Promise<boolean> {
  const db = await getDb();
  const [review] = await db.select().from(schema.emailReviews).where(and(eq(schema.emailReviews.id, reviewId), eq(schema.emailReviews.userId, userId))).limit(1);
  if (!review) return false;

  if (decision.action === "assign") {
    if (!JOB_STATUSES.includes(decision.status)) return false;
    const card = await getJob(userId, decision.jobId);
    if (!card) return false;
    // the person decided, so it moves where they said, even backwards
    if (card.status !== decision.status) await moveCard(userId, card.id, decision.status, review.receivedAt ?? new Date(), Boolean(card.dateApplied));
    const guess = review.guess as ReviewGuess | null;
    await addDates(userId, card.id, decision.status === "oa" && guess?.dueAt ? new Date(guess.dueAt) : null, decision.status === "interview" && guess?.interviewAt ? new Date(guess.interviewAt) : null);
    await db.update(schema.emailMessages).set({ result: "moved", jobId: card.id }).where(eq(schema.emailMessages.id, review.emailMessageId));
  } else {
    await db.update(schema.emailMessages).set({ result: "ignored" }).where(eq(schema.emailMessages.id, review.emailMessageId));
  }
  await db.delete(schema.emailReviews).where(eq(schema.emailReviews.id, review.id));
  return true;
}

// drops review emails nobody handled within a month, so none of their text lingers
export async function purgeOldReviews(now = new Date()): Promise<number> {
  const db = await getDb();
  const gone = await db.delete(schema.emailReviews).where(lt(schema.emailReviews.createdAt, new Date(now.getTime() - REVIEW_KEEP_DAYS * 86_400_000))).returning({ id: schema.emailReviews.id });
  return gone.length;
}
