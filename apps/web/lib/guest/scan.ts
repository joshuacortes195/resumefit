import type { LayoutMeta } from "@resumefit/scoring";
import { DAMAGED, FileError, tidyFileText, type ExtractedFile } from "@/lib/files/shared";
import { jobSchema, resumeTextSchema, tidyField } from "@/lib/scan-input";
import { unsavedReport, type ReportData } from "@/lib/scan-report";

// the resume a guest brings: pasted text, or a file they dropped.
// text that came out of a file before keeps the file's layout, so opening it again after a refresh scores the same
export type GuestResume = { kind: "text"; text: string; layout: LayoutMeta | null } | { kind: "file"; bytes: Uint8Array; name: string };

// everything one guest scan needs
export type GuestInput = {
  jdText: string;
  jobTitle: string;
  company: string;
  jobUrl: string;
  resume: GuestResume;
  // the moment it was first run, so "Present" always means the same month
  today: string;
  // the made up example, so the report can say so
  example: boolean;
};

// a finished scan: the report, and the input with any file swapped for the text read out of it
export type GuestResult = { data: ReportData; input: GuestInput & { resume: Extract<GuestResume, { kind: "text" }> } };

// something the person can fix, in words meant for them
export class GuestError extends Error {}

// opens a file. handed in, so the big readers are only loaded when there is a file to read
export type GuestReader = (bytes: Uint8Array, name: string) => Promise<ExtractedFile>;

// checks the input with the same rules the server uses, reads the file when there is one, and scores it with the same engine
export async function runGuestScan(input: GuestInput, read: GuestReader, onScoring: () => void = () => {}): Promise<GuestResult> {
  const job = jobSchema.safeParse({ jdText: tidyField(input.jdText), jobTitle: tidyField(input.jobTitle), company: tidyField(input.company), jobUrl: tidyField(input.jobUrl) });
  if (!job.success) throw new GuestError(job.error.issues[0]?.message ?? "Check the job description.");

  const { text, layout } = await resumeOf(input.resume, read);
  onScoring();
  return {
    data: unsavedReport({ ...job.data, resumeText: text, layout, today: new Date(input.today) }, "guest"),
    input: { ...input, resume: { kind: "text", text, layout } },
  };
}

// the resume as text, plus its layout when it came from a file
async function resumeOf(resume: GuestResume, read: GuestReader): Promise<{ text: string; layout: LayoutMeta | null }> {
  if (resume.kind === "file") {
    try {
      const file = await read(resume.bytes, resume.name);
      return { text: tidyFileText(file.text), layout: file.layout };
    } catch (error) {
      // our own messages go through, anything odd from inside a reader becomes a plain one
      throw new GuestError(error instanceof FileError ? error.message : DAMAGED);
    }
  }
  // text that was already read out of a file has passed the file checks
  if (resume.layout) return { text: resume.text, layout: resume.layout };
  const text = resumeTextSchema.safeParse(tidyField(resume.text) ?? "");
  if (!text.success) throw new GuestError(text.error.issues[0]?.message ?? "Check your resume text.");
  return { text: text.data, layout: null };
}
