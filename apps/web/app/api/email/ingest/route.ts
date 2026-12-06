import { z } from "zod";
import { DashboardError, emailRoute } from "@/lib/dashboard-auth";
import { ingestEmail } from "@/lib/data/email";
import { DAY_MS, RATE_LIMITS, withinLimit } from "@/lib/rate-limit";

// one email as the mail script sends it
const emailSchema = z.strictObject({
  messageId: z.string().trim().min(1).max(200),
  // an overlong sender or subject is trimmed rather than refused, so a mail script never retries the same email forever
  from: z.string().max(5000).transform((text) => text.slice(0, 500)),
  subject: z.string().max(20_000).transform((text) => text.slice(0, 1000)),
  body: z.string().max(20_000),
  receivedAt: z.iso.datetime({ offset: true }),
  // whether the mail script checked the sender (like dkim passing). false sends the email to review, older scripts leave it out
  verified: z.boolean().optional(),
});

// takes in one job email from the person's own mail script and moves, makes or flags a tracker card from it.
// only the email key works here, and a message id already seen is answered with what was done the first time
export const POST = emailRoute("email", async (request, user) => {
  const parsed = emailSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new DashboardError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; "));
  // a day's worth on its own count, held before any work so a burst cannot slip past it
  const cap = RATE_LIMITS["email-day"];
  if (!(await withinLimit(user.id, "email-day", cap, Date.now(), DAY_MS))) throw new DashboardError(`You have sent in ${cap} emails today. The rest wait until tomorrow.`, 429);

  const { messageId, from, subject, body, receivedAt, verified } = parsed.data;
  return ingestEmail(user.id, messageId, { from, subject, body, receivedAt: new Date(receivedAt), verified });
});
