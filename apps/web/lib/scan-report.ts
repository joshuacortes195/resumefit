import { blankInstructions, findSkillSpans, inHouseHost, type LayoutMeta, type ScanResult, type SkillSpan } from "@resumefit/scoring";
import { HARD_SKILLS, SOFT_SKILLS } from "@resumefit/skills-data";
import { tidyCompany } from "@/lib/company";
import { checkEligibility, type EligibilityItem } from "@/lib/eligibility";
import { runScan, type CustomSkill } from "@/lib/run-scan";

// the report's shape and how one is made with no account behind it. nothing here touches the database, so it runs in the browser too

// everything the report page needs, in a shape that can be handed to the browser
export type ReportData = {
  id: string;
  // true when the resume behind the scan was deleted, so its text is gone and the score cannot be worked out again
  resumeGone: boolean;
  jobTitle: string | null;
  company: string | null;
  jdText: string;
  resumeText: string;
  report: ScanResult;
  customSkills: CustomSkill[];
  educationOverride: string | null;
  // the job title the report looks for, when it differs from the one in the heading
  targetTitle: string | null;
  jobId: string | null;
  // the posting's own site, when it is not one of the applicant systems we know and so is most likely the company's own
  inHouse: string | null;
  // set when this scan's job is on the tracker with a link, so the report can offer to apply to it with the resume that was scanned
  apply: { jobId: string; url: string; resumeId: string | null } | null;
  // the rules the posting sets about who can apply, each compared with the person's application profile
  eligibility: EligibilityItem[];
  // the scan of the same posting before this one, for the score change
  previous: { id: string; matchRate: number } | null;
  createdAt: string;
  // where each skill sits in the two texts, for the highlights
  spans: { jd: SkillSpan[]; resume: SkillSpan[] };
  // false for pasted text, where layout and fonts cannot be checked
  hasLayout: boolean;
};

// finds where the report's skills sit in the resume and the job description
export function buildSpans(report: ScanResult, jdText: string, resumeText: string): ReportData["spans"] {
  const names = new Set([...report.hardSkills, ...report.softSkills].map((skill) => skill.name));
  // use the full entries so other spellings get highlighted too
  const known = [...HARD_SKILLS, ...SOFT_SKILLS].filter((skill) => names.has(skill.name));
  const knownNames = new Set(known.map((skill) => skill.name));
  const terms = [...known, ...[...names].filter((name) => !knownNames.has(name)).map((name) => ({ name }))];
  // lines written for an ai model were not scored, so nothing in them is highlighted either. blanking keeps the length, so the marks still line up
  return { jd: findSkillSpans(blankInstructions(jdText), terms), resume: findSkillSpans(resumeText, terms) };
}

// what an unsaved scan starts from
export type UnsavedScan = {
  resumeText: string;
  jdText: string;
  jobTitle?: string | null;
  company?: string | null;
  jobUrl?: string | null;
  layout?: LayoutMeta | null;
  today: Date;
};

// scores a resume and packs the report up without saving anything. the sample and the guest scan are both made here.
// titles and companies are filled in the same way a saved scan does it
export function unsavedReport(scan: UnsavedScan, kind: "sample" | "guest"): ReportData {
  const { resumeText, jdText, jobUrl = null, layout = null, today } = scan;
  const report = runScan({ resumeText, jdText, jobTitle: scan.jobTitle, jobUrl, layout, today });
  return {
    id: kind,
    resumeGone: false,
    jobTitle: scan.jobTitle?.trim() || report.jobTitle,
    company: tidyCompany(scan.company, jobUrl) || report.jd.company,
    jdText,
    resumeText,
    report,
    customSkills: [],
    educationOverride: null,
    targetTitle: null,
    jobId: null,
    inHouse: inHouseHost(jobUrl, jdText),
    apply: null,
    eligibility: checkEligibility(jdText),
    previous: null,
    createdAt: today.toISOString(),
    spans: buildSpans(report, jdText, resumeText),
    hasLayout: layout !== null,
  };
}
