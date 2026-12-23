"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Briefcase, Check, Compass, Cpu, Pencil, Printer, ShieldAlert } from "lucide-react";
import { hasInstructions } from "@resumefit/scoring";
import type { ScoreCategory } from "@resumefit/shared";
import { AtsView } from "@/components/report/ats-view";
import { SECTIONS } from "@/components/report/copy";
import { Findings } from "@/components/report/findings";
import { HighlightedText, HighlightLegend } from "@/components/report/highlighted-text";
import { SkillsSection } from "@/components/report/skills-section";
import { Tour, type TourStep } from "@/components/report/tour";
import { WhyScore } from "@/components/report/why-score";
import { ScoreRing } from "@/components/score-ring";
import { SkillMap } from "@/components/skill-map";
import { CARD, LINK_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import type { ReportData } from "@/lib/scan-report";

// what the owner of a saved scan can do from the report. the sample and a guest scan have no owner, so none of it shows
export type ReportOwner = {
  // true while a change is being saved
  pending: boolean;
  onRename: () => void;
  onTrack: () => void;
  onTargetTitle: () => void;
  onEducation: () => void;
  onEditJd: () => void;
  onAddSkill: (category: "hard" | "soft") => void;
  onRemoveSkill: (name: string) => void;
  // the comparison with the other saved resumes
  bestResume: React.ReactNode;
};

type ReportViewProps = {
  data: ReportData;
  // the small line over the title that says what kind of scan this is
  kicker: string;
  // the bar at the bottom: what to do next, and what the last stop of the tour says about it
  next: { title: string; text: string; actions: React.ReactNode; tour?: string };
  owner?: ReportOwner;
  // anything that goes under the report, above the bar
  children?: React.ReactNode;
};

// stops for the guided tour
const TOUR: TourStep[] = [
  { target: "score", title: "Match rate", text: "Your overall score for this job, out of 100. Aim for 75 or more. The bars under it show which part is holding you back." },
  ...SECTIONS.map((section) => ({ target: section.key, title: section.label, text: section.tour })),
];
const LAST_STOP = "Update your resume, then upload it again here. We will show how much the score moved.";

// the full match report, just the showing of it. nothing in here talks to the server, so the sample and the guest scan use it too
export function ReportView({ data, kicker, next, owner, children }: ReportViewProps) {
  const { report, resumeGone } = data;
  // with nobody to save for, or with the resume deleted, nothing can be scored again, so the edits that rescore are hidden
  const fixed = !owner || resumeGone;
  const [tab, setTab] = useState<"report" | "ats" | "jd">("report");
  const [touring, setTouring] = useState(false);
  const [showAts, setShowAts] = useState(false);
  const tour = useMemo(() => [...TOUR, { target: "next-steps", title: "Rescan when you have made changes", text: next.tour ?? LAST_STOP }], [next.tour]);

  const title = [data.company, data.jobTitle].filter(Boolean).join(" - ") || "Untitled scan";
  const change = data.previous ? report.matchRate - data.previous.matchRate : null;
  const allSkills = [...report.hardSkills, ...report.softSkills];
  const customNames = data.customSkills.map((skill) => skill.name);
  const checksFor = (category: ScoreCategory) => report.checks.filter((check) => check.category === category);

  return (
    <div className="mx-auto max-w-6xl">
      {/* heading with the editable title and the track and print buttons */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-muted">{kicker}</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold sm:text-3xl">
            <span className="min-w-0 break-words sm:truncate">{title}</span>
            {owner && (
              <button type="button" onClick={owner.onRename} aria-label="Edit company and job title" className="rounded-lg p-1.5 text-muted hover:bg-primary-soft hover:text-foreground print:hidden">
                <Pencil className="size-4" aria-hidden />
              </button>
            )}
          </h1>
        </div>
        <div className="flex gap-2 print:hidden">
          {owner && (
            <button type="button" onClick={owner.onTrack} disabled={owner.pending} className={SECONDARY_BUTTON}>
              {data.jobId ? <Check className="size-4 text-success" aria-hidden /> : <Briefcase className="size-4" aria-hidden />}
              {data.jobId ? "Tracked" : "Track"}
            </button>
          )}
          <button type="button" onClick={() => window.print()} className={SECONDARY_BUTTON}>
            <Printer className="size-4" aria-hidden />
            Print
          </button>
        </div>
      </header>

      {/* says so when the resume behind this scan was deleted */}
      {resumeGone && (
        <p role="note" className="mt-5 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          The resume used for this scan was deleted, so its text is no longer kept here. The score and findings are the ones from when you scanned. To change them, run a new scan with another resume.
        </p>
      )}

      {/* the rules about who can apply, checked against the application profile, before any time goes into the rest */}
      {data.eligibility.length > 0 && (
        <section aria-label="Can you apply?" className="mt-5 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <h2 className="font-semibold">Can you apply?</h2>
          <ul className="mt-2 space-y-2">
            {data.eligibility.map((item) => (
              <li key={item.rule} className="flex items-start gap-2.5">
                <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${item.verdict === "ok" ? "bg-success/10 text-success" : item.verdict === "problem" ? "bg-danger/10 text-danger" : "bg-warning/10 text-warning"}`}>
                  {item.verdict === "ok" ? "Fine" : item.verdict === "problem" ? "Problem" : "Check"}
                </span>
                <span>
                  {item.text}{" "}
                  {/* we could tell for sure with one more answer on the profile */}
                  {item.missing && owner && (
                    <Link href="/settings/application" className={LINK_BUTTON}>
                      Add yours to check.
                    </Link>
                  )}{" "}
                  <span className="text-muted">&quot;{item.quote}&quot;</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* a company's own careers site: say so, the way a known system gets named */}
      {!report.jd.ats && data.inHouse && (
        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <Cpu className="size-4 shrink-0 text-muted" aria-hidden />
          <p className="flex-1">
            This job is on <strong>{data.inHouse}</strong>, which looks like the company&apos;s own in-house application system. We have no tips made for it, so the report sticks to what every system looks for.
          </p>
        </div>
      )}

      {/* a posting with lines aimed at an ai model: say that they were skipped, so missing skills from them are no surprise */}
      {hasInstructions(data.jdText) && (
        <div className="mt-5 flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <ShieldAlert className="size-4 shrink-0 text-muted" aria-hidden />
          <p>Part of this posting reads like instructions to an AI, not a description of the job. That part was left out of your score.</p>
        </div>
      )}

      {/* which applicant system the posting uses, when we can tell */}
      {report.jd.ats && (
        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-primary/25 bg-primary-soft px-4 py-3 text-sm">
          <Cpu className="size-4 shrink-0 text-primary" aria-hidden />
          <p className="flex-1">
            This job uses <strong>{report.jd.ats.name}</strong>. Your report takes into account how it reads resumes.
          </p>
          <button type="button" onClick={() => setShowAts(true)} className={`print:hidden ${LINK_BUTTON}`}>
            {report.jd.ats.name} tips
          </button>
        </div>
      )}

      {/* the job's skills as a graded checklist, ticked off one by one */}
      <div className="mt-6">
        <SkillMap skills={report.hardSkills.length > 0 ? report.hardSkills : allSkills} score={report.matchRate} title={title} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[17rem_1fr]">
        {/* left column that stays put while you scroll: score, bars and the tour link */}
        <aside className="self-start lg:sticky lg:top-20">
          <div id="score" className={`${CARD} scroll-mt-20 p-5`}>
            <h2 className="font-semibold">Match rate</h2>
            <div className="mt-4 flex flex-col items-center gap-2">
              <ScoreRing score={report.matchRate} size="lg" />
              {/* how the score moved since the last scan of this job */}
              {change !== null && change !== 0 && (
                <p className={`flex items-center gap-1 text-sm font-semibold ${change > 0 ? "text-success" : "text-danger"}`}>
                  {change > 0 ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}
                  {change > 0 ? "+" : ""}
                  {change}% from last scan
                </p>
              )}
              {change === 0 && <p className="text-sm text-muted">Same as your last scan</p>}
              <p className="text-sm text-muted">Aim for 75% or more</p>
            </div>

            {/* says so when the score was held down, and why */}
            {report.cap && (
              <p role="note" className="mt-4 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                {report.cap.reason === "noHardSkills"
                  ? `We could not read any hard skills from this job description, so the score is based on the rest of the report and held at ${report.cap.limit}% or less. Check that the whole posting was pasted${fixed ? "" : ", or add the skills it asks for under Hard skills"}.`
                  : `This role asks for about ${report.cap.wanted} years of experience and your resume shows about ${report.cap.have}, so the score is held at ${report.cap.limit}% however well the skills match.`}
              </p>
            )}

            {/* one bar per part, the link jumps to that part */}
            <ul className="mt-5 space-y-3.5">
              {SECTIONS.map(({ key, label }) => {
                const issues = report.issuesToFix[key];
                // nothing was read from the posting for this part, which is not the same as nothing to fix
                const unread = (key === "hardSkills" || key === "softSkills") && (report.unread?.includes(key) ?? false);
                return (
                  <li key={key}>
                    <div className="flex justify-between gap-2 text-sm">
                      <span className="font-medium">{label}</span>
                      <a href={`#${key}`} onClick={() => setTab("report")} className={issues === 0 ? "text-muted" : LINK_BUTTON}>
                        {unread ? "None found in the job" : issues === 0 ? "No issues" : `${issues} ${issues === 1 ? "issue" : "issues"} to fix`}
                      </a>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border">
                      <div className="h-full origin-left animate-bar rounded-full bg-primary" style={{ width: `${Math.round(report.categoryScores[key] * 100)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>

            <WhyScore report={report} onJump={() => setTab("report")} />
            {/* which saved resume to send for this job. only there for someone with an account behind them */}
            {owner?.bestResume}

            <button type="button" onClick={() => setTouring(true)} className={`mt-5 inline-flex items-center gap-1.5 text-sm print:hidden ${LINK_BUTTON}`}>
              <Compass className="size-4" aria-hidden />
              Guide me
            </button>
          </div>
        </aside>

        <div className="min-w-0">
          {/* switch between the findings and the marked up job description */}
          <Tabs
            label="Report views"
            className="print:hidden"
            value={tab}
            onChange={setTab}
            tabs={[
              { key: "report", label: "Resume report" },
              { key: "ats", label: "What the ATS sees" },
              { key: "jd", label: "Job description" },
            ]}
          />

          {/* the five parts of the report */}
          <div className={`animate-swap space-y-6 pt-6 ${tab === "report" ? "" : "hidden print:block"}`}>
            {SECTIONS.map((section) => (
              <section key={section.key} id={section.key} className={`${CARD} scroll-mt-20 p-5 sm:p-6`}>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-xl font-semibold">{section.label}</h2>
                  <span className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-semibold text-primary">{section.impact}</span>
                </div>
                <p className="mt-2 max-w-prose text-sm text-muted">{section.explainer}</p>
                <p className="mt-2 max-w-prose text-sm">
                  <strong>Tip:</strong> {section.tip}
                </p>

                <div className="mt-5">
                  {section.key === "hardSkills" || section.key === "softSkills" ? (
                    <SkillsSection
                      kind={section.key === "hardSkills" ? "hard" : "soft"}
                      skills={section.key === "hardSkills" ? report.hardSkills : report.softSkills}
                      resumeText={data.resumeText}
                      spans={data.spans.resume}
                      customNames={customNames}
                      readOnly={fixed}
                      onAdd={() => owner?.onAddSkill(section.key === "hardSkills" ? "hard" : "soft")}
                      onRemove={(name) => owner?.onRemoveSkill(name)}
                    />
                  ) : (
                    <Findings
                      checks={checksFor(section.key)}
                      actions={
                        fixed || !owner
                          ? {}
                          : {
                              "job-title": { label: "Update scan information", onClick: owner.onTargetTitle },
                              education: { label: "Update required education level", onClick: owner.onEducation },
                            }
                      }
                    />
                  )}
                  {/* pasted text cannot be checked for layout */}
                  {section.key === "formatting" && !data.hasLayout && (
                    <p className="mt-3 text-sm text-muted">Layout, fonts and page setup can only be checked on a file. Upload your resume as a PDF or DOCX to get those checks.</p>
                  )}
                </div>
              </section>
            ))}
          </div>

          {/* the resume as an applicant system reads it into its form */}
          <div className={`animate-swap pt-6 ${tab === "ats" ? "" : "hidden"} print:hidden`}>
            {resumeGone ? (
              <section className={`${CARD} p-5 sm:p-6`}>
                <h2 className="text-xl font-semibold">What the applicant system sees</h2>
                <p className="mt-2 max-w-prose text-sm text-muted">The resume used for this scan was deleted, so there is nothing left to show here.</p>
              </section>
            ) : (
              <AtsView resume={report.resume} />
            )}
          </div>

          {/* the job description with every skill marked */}
          <div className={`animate-swap pt-6 ${tab === "jd" ? "" : "hidden"} print:hidden`}>
            <section className={`${CARD} p-5 sm:p-6`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-semibold">{data.jobTitle ?? "Job description"}</h2>
                {!fixed && (
                  <button type="button" onClick={owner?.onEditJd} className={`${SECONDARY_BUTTON} px-3 py-1.5`}>
                    <Pencil className="size-3.5" aria-hidden />
                    Edit job description
                  </button>
                )}
              </div>
              <div className="mt-3">
                <HighlightLegend />
              </div>
              <div className="mt-4">
                <HighlightedText text={data.jdText} spans={data.spans.jd} skills={allSkills} />
              </div>
            </section>
          </div>
        </div>
      </div>

      {children}

      {/* bar that stays at the bottom with what to do next. solid so the tab labels never show through it */}
      <div id="next-steps" className="sticky bottom-0 z-20 -mx-4 mt-8 border-t border-border bg-surface px-4 py-3 md:-mx-8 md:px-8 print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <strong>{next.title}</strong> <span className="text-muted">{next.text}</span>
          </p>
          {next.actions}
        </div>
      </div>

      {touring && <Tour steps={tour} onClose={() => setTouring(false)} />}

      <Modal open={showAts} onClose={() => setShowAts(false)} title={`Tips for ${report.jd.ats?.name ?? "this system"}`}>
        <ul className="list-disc space-y-2 pl-5 text-sm">
          {report.jd.ats?.tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
