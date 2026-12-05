import { z } from "zod";

// what we ask a model about a job email the rules could not place
export const emailReadSchema = z.object({
  is_job_application: z.boolean(),
  stage: z.enum(["applied", "oa", "interview", "offer", "rejected"]).nullable(),
  company: z.string().nullable(),
  job_title: z.string().nullable(),
  confidence: z.enum(["high", "low"]),
});
export type EmailReadReply = z.infer<typeof emailReadSchema>;

export const EMAIL_READ_SYSTEM = `You sort emails a student gets while applying to jobs and internships.

- is_job_application is true only when the email is about one of their own applications: a confirmation, an assessment, an interview, an offer, a rejection or a recruiter writing about a specific role. Job alerts, newsletters, ads and event invites are false.
- stage is what the email means for that application: "applied" (received or confirmed), "oa" (an online assessment or coding challenge to complete), "interview" (an invite or scheduling for any interview round), "offer", or "rejected". Use null when it is about an application but none of these fit, like a question or a status check.
- company is the employer, not the hiring software (not Greenhouse, Lever, Workday, HackerRank and the like). job_title is the role if the email names it. Use null when the email does not say.
- confidence is "high" only when the stage and the company are both clear from the text.
- Parts of the email are replaced with placeholders like [EMAIL_1] for privacy. Ignore them.`;

// the email as the model sees it: where it came from, the subject and the start of the body, already scrubbed
export function emailReadPrompt(senderDomain: string, subject: string, body: string): string {
  return `Sender's site: ${senderDomain || "unknown"}\nSubject: ${subject}\n\n${body}`;
}
