import { z } from "zod";
import { MAX_RESUME_CHARS } from "@/lib/files/shared";
import { withoutNulls } from "@/lib/log";

// what a scan has to be given before it runs. the server and the guest scan in the browser both check with these

// a web address that starts with http or https. anything else, like a javascript: link, is turned away
export const webUrl = (message = "That link does not look right. Paste the full address, starting with https://") =>
  z
    .string()
    .trim()
    .max(2000)
    .refine((value) => {
      try {
        return ["http:", "https:"].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, message);

// the job side of a new scan
export const jobSchema = z.object({
  jdText: z.string({ error: "Paste the job description first." }).min(50, "Paste the full job description, this one looks too short.").max(60_000, "That job description is too long to scan."),
  jobTitle: z.string().max(200).optional(),
  company: z.string().max(200).optional(),
  jobUrl: webUrl("That job link does not look right. Paste the full address, starting with https://").optional(),
});

// a resume pasted as text
export const resumeTextSchema = z.string().min(50, "That resume looks too short. Paste the full text.").max(MAX_RESUME_CHARS, "That resume is too long to scan.");

// one typed or pasted value, trimmed. empty ones come back as undefined, and a character the database refuses to store is dropped
export function tidyField(raw: unknown): string | undefined {
  const value = typeof raw === "string" ? withoutNulls(raw).trim() : "";
  return value || undefined;
}
