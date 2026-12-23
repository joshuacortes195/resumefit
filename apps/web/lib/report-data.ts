import { inHouseHost } from "@resumefit/scoring";
import type { SavedScan } from "@/lib/data/scans";
import { resumeRemoved } from "@/lib/data/scans";
import { checkEligibility, type EligibilityProfile } from "@/lib/eligibility";
import { SAMPLE_COMPANY, SAMPLE_JD, SAMPLE_JOB_TITLE, SAMPLE_RESUME } from "@/lib/sample-scan";
import { buildSpans, unsavedReport, type ReportData } from "@/lib/scan-report";

export type { ReportData } from "@/lib/scan-report";

// packs a saved scan up for the report page
export function toReportData(scan: SavedScan, previous: ReportData["previous"], profile: EligibilityProfile = {}, applyUrl: string | null = null): ReportData {
  return {
    id: scan.id,
    resumeGone: resumeRemoved(scan),
    jobTitle: scan.jobTitle,
    company: scan.company,
    jdText: scan.jdText,
    resumeText: scan.resumeTextSnapshot,
    report: scan.report,
    customSkills: scan.customSkills,
    educationOverride: scan.educationOverride,
    targetTitle: scan.jobTitleOverride,
    jobId: scan.jobId,
    inHouse: inHouseHost(scan.jobUrl, scan.jdText),
    apply: scan.jobId && applyUrl && /^https:\/\//.test(applyUrl) ? { jobId: scan.jobId, url: applyUrl, resumeId: scan.resumeId } : null,
    eligibility: checkEligibility(scan.jdText, profile),
    previous,
    createdAt: scan.createdAt.toISOString(),
    spans: buildSpans(scan.report, scan.jdText, scan.resumeTextSnapshot),
    hasLayout: scan.layoutMeta !== null,
  };
}

// the read only example report, built from made up data
export function sampleReportData(): ReportData {
  // a fixed date so the example never changes
  return unsavedReport({ resumeText: SAMPLE_RESUME, jdText: SAMPLE_JD, jobTitle: SAMPLE_JOB_TITLE, company: SAMPLE_COMPANY, today: new Date(2026, 0, 15) }, "sample");
}
