"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PencilLine, Trash2 } from "lucide-react";
import { AccountNote } from "@/components/guest/account-note";
import { EMPTY_FORM, GuestForm, type GuestFields } from "@/components/guest/guest-form";
import { ReportView } from "@/components/report/report-view";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { ReportSkeleton } from "@/components/ui/skeleton";
import { startGuestScan, type GuestStep } from "@/lib/guest/client";
import { clearGuestScan, hasGuestScan, loadGuestScan, saveGuestScan } from "@/lib/guest/saved";
import type { GuestInput, GuestResult } from "@/lib/guest/scan";
import { SAMPLE_COMPANY, SAMPLE_JD, SAMPLE_JOB_TITLE, SAMPLE_RESUME } from "@/lib/sample-scan";

// the made up resume and job behind the example button
const EXAMPLE: GuestFields = { ...EMPTY_FORM, jdText: SAMPLE_JD, jobTitle: SAMPLE_JOB_TITLE, company: SAMPLE_COMPANY, source: "paste", resumeText: SAMPLE_RESUME };

// nothing outside this page changes the saved scan, so there is nothing to listen for
const never = () => () => {};

// the words for a problem, whatever was thrown
const wordsOf = (problem: unknown) => (problem instanceof Error ? problem.message : "Something went wrong. Try again.");
const wasStopped = (problem: unknown) => problem instanceof DOMException && problem.name === "AbortError";

// the whole guest scan: the form, then the report. it all stays in this browser tab, nothing in here calls the server
export function GuestScan({ inviteOnly }: { inviteOnly: boolean }) {
  const [fields, setFields] = useState<GuestFields>(EMPTY_FORM);
  const [result, setResult] = useState<GuestResult | null>(null);
  const [showing, setShowing] = useState<"form" | "report">("form");
  const [step, setStep] = useState<GuestStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  // a scan from before a refresh is brought back once. until that is settled the page shows a placeholder and not an empty form
  const saved = useSyncExternalStore(never, hasGuestScan, () => false);
  const [settled, setSettled] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  // the scan that is running, so clearing or leaving stops it
  const running = useRef<AbortController | null>(null);

  // after a refresh, scores the scan this tab was looking at again
  useEffect(() => {
    const before = loadGuestScan();
    const control = new AbortController();
    running.current = control;
    const work = before ? startGuestScan(before, { signal: control.signal }) : Promise.resolve(null);
    work
      .then((again) => {
        if (control.signal.aborted) return;
        if (again) {
          setResult(again);
          setFields(fieldsOf(again.input));
          setShowing("report");
        } else clearGuestScan();
        setSettled(true);
      })
      .catch((problem: unknown) => {
        if (wasStopped(problem)) return;
        setError(wordsOf(problem));
        setSettled(true);
      });
    return () => running.current?.abort();
  }, []);

  // moves the reader to the top of what just appeared, for eyes and screen readers alike
  function goToTop() {
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0 });
      top.current?.focus({ preventScroll: true });
    });
  }

  // runs the scan and shows the report
  async function scan(from: GuestFields) {
    if (step) return;
    const control = new AbortController();
    running.current = control;
    setError(null);
    setStep("loading");
    try {
      const done = await startGuestScan(await inputOf(from), { signal: control.signal, onStep: setStep });
      saveGuestScan(done.input);
      setResult(done);
      setShowing("report");
      goToTop();
    } catch (problem) {
      if (!wasStopped(problem)) setError(wordsOf(problem));
    } finally {
      setStep(null);
    }
  }

  // one tap to a result. someone's own half filled form is left alone, so it is still there when they go back
  function tryExample() {
    if (isEmpty(fields)) setFields(EXAMPLE);
    void scan(EXAMPLE);
  }

  // forgets everything: what was typed, the report, and the copy kept for a refresh
  function clear() {
    running.current?.abort();
    clearGuestScan();
    setFields(EMPTY_FORM);
    setResult(null);
    setError(null);
    setShowing("form");
    goToTop();
  }

  if (saved && !settled) {
    return <ReportSkeleton />;
  }

  return (
    <div ref={top} tabIndex={-1} aria-label={showing === "report" ? "Your match report" : "New scan"} role="region" className="outline-none">
      {showing === "report" && result ? (
        <ReportView
          data={result.data}
          kicker={result.input.example ? "Example scan, made up data" : "Guest scan, not saved to any account"}
          next={{
            title: result.input.example ? "This is an example." : "Only this tab has your scan.",
            text: result.input.example ? "Scan your own resume to get a report like this." : "It survives a refresh and is gone when you close the tab.",
            tour: "Change your resume or the job description and scan again to see the new score.",
            actions: (
              <div className="flex flex-wrap gap-2">
                {result.input.example ? (
                  <button type="button" onClick={clear} className={PRIMARY_BUTTON}>
                    Scan my resume
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowing("form");
                        goToTop();
                      }}
                      className={PRIMARY_BUTTON}
                    >
                      <PencilLine className="size-4" aria-hidden />
                      Edit and rescan
                    </button>
                    <button type="button" onClick={clear} className={SECONDARY_BUTTON}>
                      <Trash2 className="size-4" aria-hidden />
                      Clear
                    </button>
                  </>
                )}
              </div>
            ),
          }}
        >
          <AccountNote inviteOnly={inviteOnly} />
        </ReportView>
      ) : (
        <GuestForm fields={fields} onChange={setFields} step={step} error={error} onScan={() => void scan(fields)} onExample={tryExample} onClear={isEmpty(fields) && !result ? undefined : clear} />
      )}
    </div>
  );
}

// true while nothing has been typed or dropped yet
function isEmpty(fields: GuestFields): boolean {
  return !fields.file && [fields.jdText, fields.jobTitle, fields.company, fields.jobUrl, fields.resumeText].every((value) => value.trim() === "");
}

// the form as the scanner takes it. a file is read into memory here, in the browser
async function inputOf(fields: GuestFields): Promise<GuestInput> {
  const { jdText, jobTitle, company, jobUrl, source, file, resumeText } = fields;
  const upload = source === "upload" && file;
  return {
    jdText,
    jobTitle,
    company,
    jobUrl,
    resume: upload ? { kind: "file", bytes: new Uint8Array(await file.arrayBuffer()), name: file.name } : { kind: "text", text: resumeText, layout: null },
    today: new Date().toISOString(),
    example: !upload && jdText === SAMPLE_JD && resumeText === SAMPLE_RESUME,
  };
}

// the form a saved scan came from. a dropped file is not kept, so its text goes in the paste box
function fieldsOf(input: GuestResult["input"]): GuestFields {
  return { ...EMPTY_FORM, jdText: input.jdText, jobTitle: input.jobTitle, company: input.company, jobUrl: input.jobUrl, source: "paste", resumeText: input.resume.text };
}
