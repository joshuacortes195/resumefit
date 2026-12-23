"use client";

import { useState } from "react";
import { ChevronDown, Lock, ScanSearch, Trash2, Wand2 } from "lucide-react";
import { Dropzone } from "@/components/scan/dropzone";
import { ProgressButton } from "@/components/ui";
import { CARD, INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { Tabs } from "@/components/ui/tabs";
import type { GuestStep } from "@/lib/guest/client";

// what the form holds
export type GuestFields = { jdText: string; jobTitle: string; company: string; jobUrl: string; source: "upload" | "paste"; file: File | null; resumeText: string };
export const EMPTY_FORM: GuestFields = { jdText: "", jobTitle: "", company: "", jobUrl: "", source: "upload", file: null, resumeText: "" };

// what the button says while the scan runs
const WORKING: Record<GuestStep, string> = { loading: "Getting ready", reading: "Reading your resume", scoring: "Scoring" };

// the two ways to bring a resume
const SOURCES = [
  { key: "upload", label: "Upload" },
  { key: "paste", label: "Paste text" },
] as const;

// shared look for the big text boxes
const TEXTAREA = `${INPUT} h-64 resize-y p-3`;

type GuestFormProps = {
  fields: GuestFields;
  onChange: (fields: GuestFields) => void;
  // set while a scan is running
  step: GuestStep | null;
  error: string | null;
  onScan: () => void;
  onExample: () => void;
  // missing while there is nothing to clear
  onClear?: () => void;
};

// the job description and the resume, side by side, with the scan button under them
export function GuestForm({ fields, onChange, step, error, onScan, onExample, onClear }: GuestFormProps) {
  const [showDetails, setShowDetails] = useState(Boolean(fields.jobTitle || fields.company || fields.jobUrl));
  const set = (changes: Partial<GuestFields>) => onChange({ ...fields, ...changes });
  const pending = step !== null;

  // the scan button stays off until there is a job description and a resume
  const hasJob = fields.jdText.trim().length >= 50;
  const hasResume = fields.source === "upload" ? fields.file !== null : fields.resumeText.trim().length >= 50;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* the title, the promise about the resume and the example. kept short so the form is on the first screen */}
      <section className="blueprint blueprint-grid flex flex-wrap items-end justify-between gap-x-8 gap-y-5 rounded-2xl p-5 sm:p-7">
        <div>
          <h1 className="text-3xl font-semibold sm:text-4xl">Scan your resume</h1>
          <p className="mt-2 text-[var(--bp-muted)]">Paste a job description and add your resume to see your match rate and what to fix.</p>
          <p className="mt-3 flex items-start gap-2 text-sm font-medium text-[var(--bp-text)]">
            <Lock className="mt-0.5 size-4 shrink-0 text-[var(--bp-good)]" aria-hidden />
            Your resume never leaves this browser. It is not uploaded, saved on a server or sent to an AI model.
          </p>
        </div>
        {/* one tap to a finished report on made up data */}
        <button type="button" onClick={onExample} disabled={pending} className={SECONDARY_BUTTON}>
          <Wand2 className="size-4" aria-hidden />
          Try an example
        </button>
      </section>

      <form
        className={`${CARD} p-5 sm:p-6`}
        onSubmit={(event) => {
          event.preventDefault();
          if (hasJob && hasResume && !pending) onScan();
        }}
      >
        <div className="grid gap-6 md:grid-cols-2">
          {/* step one, the job description */}
          <div className="min-w-0">
            <label htmlFor="jdText" className="flex min-h-13 items-center font-semibold">
              1. Paste the job description
            </label>
            <textarea
              id="jdText"
              value={fields.jdText}
              onChange={(event) => set({ jdText: event.target.value })}
              placeholder="Copy and paste the job description here. Try to leave out benefits, perks and legal disclaimers."
              className={`${TEXTAREA} mt-2`}
            />
          </div>

          {/* step two, the resume */}
          <fieldset className="min-w-0">
            <div className="flex min-h-13 flex-wrap items-center justify-between gap-2">
              <legend className="float-left font-semibold">2. Add your resume</legend>
              <Tabs label="How to add your resume" look="pill" tabs={SOURCES} value={fields.source} onChange={(source) => set({ source })} />
            </div>
            {/* the key replays the little fade when you switch */}
            <div key={fields.source} className="relative mt-2 animate-swap">
              {/* a line of light runs down the resume while it is being scanned */}
              {pending && (
                <span aria-hidden className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-lg">
                  <span className="scan-sweep" />
                </span>
              )}
              {fields.source === "upload" ? (
                <Dropzone file={fields.file} onFile={(file) => set({ file })} />
              ) : (
                <textarea aria-label="Resume text" value={fields.resumeText} onChange={(event) => set({ resumeText: event.target.value })} placeholder="Paste the full text of your resume here." className={TEXTAREA} />
              )}
            </div>
          </fieldset>
        </div>

        {/* optional details, we work them out from the posting when left blank */}
        <div className="mt-4">
          <button type="button" aria-expanded={showDetails} onClick={() => setShowDetails((open) => !open)} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted hover:text-foreground">
            <ChevronDown className={`size-4 transition-transform duration-200 ${showDetails ? "rotate-180" : ""}`} aria-hidden />
            Job title, company and link (optional)
          </button>
          <div className={`grid gap-3 sm:grid-cols-3 ${showDetails ? "mt-2 animate-rise" : "hidden"}`}>
            <label className="text-sm font-medium">
              Job title
              <input value={fields.jobTitle} maxLength={200} onChange={(event) => set({ jobTitle: event.target.value })} className={`${INPUT} mt-1 font-normal`} />
            </label>
            <label className="text-sm font-medium">
              Company
              <input value={fields.company} maxLength={200} onChange={(event) => set({ company: event.target.value })} className={`${INPUT} mt-1 font-normal`} />
            </label>
            <label className="text-sm font-medium">
              Job posting link
              <input type="url" value={fields.jobUrl} placeholder="https://" onChange={(event) => set({ jobUrl: event.target.value })} className={`${INPUT} mt-1 font-normal`} />
            </label>
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        {/* scan, or start over */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <ProgressButton type="submit" disabled={!hasJob || !hasResume || pending} pending={pending} workingLabel={`${WORKING[step ?? "loading"]}...`} className={PRIMARY_BUTTON}>
            <ScanSearch className="size-4" aria-hidden />
            <span aria-live="polite">Scan</span>
          </ProgressButton>
          {onClear && (
            <button type="button" onClick={onClear} className={SECONDARY_BUTTON}>
              <Trash2 className="size-4" aria-hidden />
              Clear
            </button>
          )}
        </div>
        {/* a greyed out button with no reason is a dead end, so say what is still missing */}
        {!pending && (!hasJob || !hasResume) && <p className="mt-2 text-xs text-muted">{!hasJob ? "Paste the job description to start, at least a few sentences of it." : "Add your resume to start."}</p>}
      </form>
    </div>
  );
}
