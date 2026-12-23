"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RefreshCw, Sparkles } from "lucide-react";
import { DEGREE_LEVELS } from "@resumefit/scoring";
import { addSkill, removeSkill, renameScan, setRequiredEducation, setTargetTitle, trackScan, updateJobDescription, type ActionResult } from "@/app/actions/scans";
import { ReportView } from "@/components/report/report-view";
import { ScanForm, type ResumeOption } from "@/components/scan-form";
import { AutoApplyButton } from "@/components/auto-apply-button";
import { BestResume } from "@/components/report/best-resume";
import { INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { ProgressButton } from "@/components/ui";
import { Modal } from "@/components/ui/modal";
import type { ReportData } from "@/lib/scan-report";

// which pop up is open, if any
type Dialog = "rename" | "target-title" | "education" | "rescan" | "edit-jd" | "add-hard" | "add-soft" | null;

// the full match report for one saved scan, with everything its owner can change
export function Report({ data, resumes }: { data: ReportData; resumes: ResumeOption[] }) {
  const router = useRouter();
  const { report, resumeGone } = data;
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // runs a save, closes the pop up when it works and shows the message when it does not
  function run(action: () => Promise<ActionResult>, onDone?: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        setDialog(null);
        onDone?.();
      } else setError(result.error);
    });
  }

  // opens a pop up with a clean slate
  function open(next: Dialog) {
    setError(null);
    setDialog(next);
  }

  // puts the job on the tracker, or opens it when it is already there
  function handleTrack() {
    if (data.jobId) {
      router.push(`/tracker/${data.jobId}/job`);
      return;
    }
    run(() => trackScan(data.id));
  }

  return (
    <>
      <ReportView
        data={data}
        kicker="Resume scan results"
        owner={{
          pending,
          onRename: () => open("rename"),
          onTrack: handleTrack,
          onTargetTitle: () => open("target-title"),
          onEducation: () => open("education"),
          onEditJd: () => open("edit-jd"),
          onAddSkill: (category) => open(category === "hard" ? "add-hard" : "add-soft"),
          onRemoveSkill: (name) => run(() => removeSkill(data.id, name)),
          bestResume: <BestResume scanId={data.id} jdText={data.jdText} matchRate={report.matchRate} />,
        }}
        next={{
          title: "Ready to improve your match?",
          text: "Get rewrite suggestions, or upload an updated version to see the new score.",
          actions: (
            <div className="flex flex-wrap gap-2">
              {/* the optimizer rewrites the scanned resume, so it needs that resume to still be here */}
              {!resumeGone && (
                <Link href={`/optimize/${data.id}`} className={PRIMARY_BUTTON}>
                  <Sparkles className="size-4" aria-hidden />
                  AI Optimize
                </Link>
              )}
              <button type="button" onClick={() => open("rescan")} className={SECONDARY_BUTTON}>
                <RefreshCw className="size-4" aria-hidden />
                Upload and rescan
              </button>
              {/* happy with the match: apply to this job with the resume that was scanned */}
              {data.apply && <AutoApplyButton jobId={data.apply.jobId} url={data.apply.url} resumeId={data.apply.resumeId} />}
            </div>
          ),
        }}
      />

      {/* pop ups */}
      <Modal open={dialog === "rename"} onClose={() => setDialog(null)} title="Edit scan title">
        <form
          action={(form) => run(() => renameScan(data.id, { company: String(form.get("company") ?? ""), jobTitle: String(form.get("jobTitle") ?? "") }))}
          className="space-y-4"
        >
          <label className="block text-sm font-medium">
            Company
            <input name="company" defaultValue={data.company ?? ""} className={`${INPUT} mt-1 font-normal`} />
          </label>
          <label className="block text-sm font-medium">
            Job title
            <input name="jobTitle" defaultValue={data.jobTitle ?? ""} className={`${INPUT} mt-1 font-normal`} />
          </label>
          <DialogFooter error={error} pending={pending} onCancel={() => setDialog(null)} />
        </form>
      </Modal>

      <Modal open={dialog === "target-title"} onClose={() => setDialog(null)} title="Update scan information">
        <form action={(form) => run(() => setTargetTitle(data.id, String(form.get("title") ?? "")))} className="space-y-4">
          <p className="text-sm text-muted">This is the job title we look for in your resume. Change it if we read the wrong one from the posting.</p>
          <label className="block text-sm font-medium">
            Job title to look for
            <input name="title" defaultValue={data.targetTitle ?? report.jobTitle ?? ""} className={`${INPUT} mt-1 font-normal`} />
          </label>
          <DialogFooter error={error} pending={pending} onCancel={() => setDialog(null)} />
        </form>
      </Modal>

      <Modal open={dialog === "education"} onClose={() => setDialog(null)} title="Update required education level">
        <form action={(form) => run(() => setRequiredEducation(data.id, String(form.get("level") ?? "auto")))} className="space-y-4">
          <p className="text-sm text-muted">Pick the degree this job really asks for. We compare it with the highest degree on your resume.</p>
          <label className="block text-sm font-medium">
            Required degree
            <select name="level" defaultValue={data.educationOverride ?? "auto"} className={`${INPUT} mt-1 font-normal`}>
              <option value="auto">Use what the posting says{report.jd.educationRequired ? ` (${report.jd.educationRequired})` : ""}</option>
              <option value="none">No degree required</option>
              {DEGREE_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </label>
          <DialogFooter error={error} pending={pending} onCancel={() => setDialog(null)} />
        </form>
      </Modal>

      <Modal open={dialog === "add-hard" || dialog === "add-soft"} onClose={() => setDialog(null)} title="Add skill">
        <form
          action={(form) =>
            run(() => addSkill(data.id, { name: String(form.get("name") ?? ""), category: dialog === "add-soft" ? "soft" : "hard", remember: form.get("remember") === "on" }))
          }
          className="space-y-4"
        >
          <p className="text-sm text-muted">Add a {dialog === "add-soft" ? "soft" : "hard"} skill the job asks for that we did not pick up. We will check your resume for it and update the score.</p>
          <label className="block text-sm font-medium">
            Skill
            <input name="name" required minLength={2} maxLength={60} className={`${INPUT} mt-1 font-normal`} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="remember" className="size-4 accent-(--primary)" />
            Look for this skill in all my future scans too
          </label>
          <DialogFooter error={error} pending={pending} onCancel={() => setDialog(null)} label="Add skill" />
        </form>
      </Modal>

      <Modal open={dialog === "edit-jd"} onClose={() => setDialog(null)} title="Edit job description" size="wide">
        <form action={(form) => run(() => updateJobDescription(data.id, String(form.get("jdText") ?? "")))} className="space-y-4">
          <textarea name="jdText" aria-label="Job description" defaultValue={data.jdText} className={`${INPUT} h-80 resize-y p-3`} />
          <DialogFooter error={error} pending={pending} onCancel={() => setDialog(null)} label="Save and rescan" />
        </form>
      </Modal>

      <Modal open={dialog === "rescan"} onClose={() => setDialog(null)} title="Upload and rescan">
        <ScanForm resumes={resumes} rescan={{ scanId: data.id, jdText: data.jdText }} />
      </Modal>
    </>
  );
}

// the error line and the cancel and save buttons at the bottom of a pop up form
function DialogFooter({ error, pending, onCancel, label = "Save" }: { error: string | null; pending: boolean; onCancel: () => void; label?: string }) {
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={SECONDARY_BUTTON}>
          Cancel
        </button>
        <ProgressButton type="submit" disabled={pending} pending={pending} workingLabel="Saving..." className={PRIMARY_BUTTON}>
          {label}
        </ProgressButton>
      </div>
    </>
  );
}
