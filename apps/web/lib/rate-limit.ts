import { createHash } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";

// how often one person may do each of the expensive things, per minute. these sit on top of the daily caps,
// and stop a script or a stuck button from firing dozens of requests at once
export const RATE_LIMITS = {
  scan: 20,
  // changes on a report that score it again, like a new title, a skill added by hand or an edited posting
  rescore: 30,
  // scoring every saved resume against one posting, which is many scans in one go
  compare: 5,
  upload: 20,
  ai: 20,
  "find-jobs": 30,
  "job-import": 15,
  "save-job": 30,
  // looking up skills for the builder, which reads through thousands of them each time
  "skill-lookup": 30,
  export: 30,
  // resumes drawn as a pdf inside the app. the manager shows a page of them at a time
  preview: 120,
  // resume and cover letter files handed to the extension to attach to an application
  "ext-file": 20,
  // the zip of everything someone has stored is the heaviest download there is
  "account-export": 3,
  // shared by everyone, for the job refresh address when it has no secret. this one is per ten minutes
  "feed-refresh": 1,
  // sign in emails one address can ask for, per hour, so nobody can flood someone's inbox with links
  "sign-in-email": 3,
  // sign in tries from one connection, per quarter of an hour
  "sign-in-ip": 20,
  // tries at the code from a sign in email, per address, so nobody can try every number
  "sign-in-code": 10,
  // reads from a personal dashboard with its key: the tracker summary and new postings
  dashboard: 30,
  // match scores a dashboard asks for, per minute, and per day on its own count, apart from the 50 scans a day
  "dashboard-score": 20,
  "dashboard-score-day": 100,
  // job emails a mail script sends in, per minute and per day
  email: 60,
  "email-day": 400,
  // auto apply runs a person may queue from the dashboard, per day on its own count
  "apply-day": 25,
  // calls from the cloud runner with its key, claims and reports, per minute
  runner: 120,
  // wrong or unknown keys sent to the dashboard, email and extension addresses from one connection, per quarter of an hour
  "bad-key": 30,
} as const;

// the per day count above is kept over a whole day, not a minute
export const DAY_MS = 86_400_000;
export type RateBucket = keyof typeof RATE_LIMITS;

// shown when someone goes over, with the status code that means "slow down"
export class RateLimitError extends Error {
  status = 429;
  constructor() {
    super("That is a lot of requests in a short time. Wait a minute and try again.");
  }
}

const WINDOW_MS = 60_000;

// where a request really came from, for limits on people who are not signed in yet. vercel writes x-real-ip and
// x-vercel-forwarded-for itself, so those come first. x-forwarded-for is only a fallback, its first entry can be typed by the visitor
export function clientAddress(headers: Pick<Headers, "get">): string {
  const first = (value: string | null) => (value ?? "").split(",")[0]?.trim() ?? "";
  return first(headers.get("x-real-ip")) || first(headers.get("x-vercel-forwarded-for")) || first(headers.get("x-forwarded-for")) || "unknown";
}

// counts one more use and says whether it is still within the limit. the count lives in the database,
// so it holds across the many short lived copies of the app that a host runs, not just inside one of them
export async function withinLimit(userId: string, bucket: RateBucket, limit: number = RATE_LIMITS[bucket], now = Date.now(), windowMs = WINDOW_MS): Promise<boolean> {
  const db = await getDb();
  const key = `rate:${userId}:${bucket}`;
  const fresh = JSON.stringify({ start: now, count: 1 });
  // one statement, so two requests landing together cannot both read the old count
  const rows = await db
    .insert(schema.appSettings)
    .values({ key, value: { start: now, count: 1 } })
    .onConflictDoUpdate({
      target: schema.appSettings.key,
      set: {
        // a window that has run out starts again from one, otherwise the count goes up
        value: sql`case when (${schema.appSettings.value}->>'start')::bigint <= ${now - windowMs} then ${fresh}::jsonb else jsonb_set(${schema.appSettings.value}, '{count}', to_jsonb((${schema.appSettings.value}->>'count')::int + 1)) end`,
      },
    })
    .returning({ value: schema.appSettings.value });
  const count = (rows[0]?.value as { count?: number } | undefined)?.count ?? 1;
  return count <= limit;
}

// the same check for places that would rather throw than branch
export async function rateLimit(userId: string, bucket: RateBucket): Promise<void> {
  if (!(await withinLimit(userId, bucket))) throw new RateLimitError();
}

// the bad key count is kept over a quarter of an hour
export const BAD_KEY_WINDOW_MS = 15 * 60_000;

// the short name a connection's bad key tries are counted under, so its address is never written down
function badKeyCounter(headers: Pick<Headers, "get">): string {
  return createHash("sha256").update(`key:${clientAddress(headers)}`).digest("hex").slice(0, 32);
}

// true when this connection has already sent too many wrong keys. it only looks, it doesn't count,
// so a blocked connection is turned away before any key is checked, even a right one
export async function tooManyBadKeys(headers: Pick<Headers, "get">, now = Date.now()): Promise<boolean> {
  const db = await getDb();
  const [row] = await db
    .select({ value: schema.appSettings.value })
    .from(schema.appSettings)
    .where(eq(schema.appSettings.key, `rate:${badKeyCounter(headers)}:bad-key`))
    .limit(1);
  const counter = row?.value as { start?: number; count?: number } | undefined;
  if (!counter?.start || counter.start <= now - BAD_KEY_WINDOW_MS) return false;
  return (counter.count ?? 0) >= RATE_LIMITS["bad-key"];
}

// counts one wrong key from this connection
export async function countBadKey(headers: Pick<Headers, "get">, now = Date.now()): Promise<void> {
  await withinLimit(badKeyCounter(headers), "bad-key", RATE_LIMITS["bad-key"], now, BAD_KEY_WINDOW_MS);
}

// the message a connection gets once it has sent too many wrong keys
export const BAD_KEY_MESSAGE = "Too many wrong keys from this connection. Wait 15 minutes and try again.";

// forgets a person's counters, used when their account is deleted
export async function clearRateLimits(userId: string): Promise<void> {
  const db = await getDb();
  await db.delete(schema.appSettings).where(like(schema.appSettings.key, `rate:${userId}:%`));
}

// the short name sign in counts an email's tries under, the same hash the sign in action uses, so the email is never written down
export function signInCountKey(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 32);
}

// forgets the sign in tries counted for an email, used when that person's account is deleted
export async function clearSignInLimits(email: string): Promise<void> {
  const db = await getDb();
  await db.delete(schema.appSettings).where(like(schema.appSettings.key, `rate:${signInCountKey(email)}:%`));
}

// counters nobody has touched in this long are finished, the longest window is a day
const STALE_MS = 24 * 60 * 60_000;

// clears out counters that ran out long ago and says how many went. without this the table grows by one row
// for every address that ever asked for a sign in email
export async function sweepRateLimits(now = Date.now()): Promise<number> {
  const db = await getDb();
  const gone = await db
    .delete(schema.appSettings)
    .where(and(like(schema.appSettings.key, "rate:%"), sql`(${schema.appSettings.value}->>'start')::bigint <= ${now - STALE_MS}`))
    .returning({ key: schema.appSettings.key });
  return gone.length;
}
