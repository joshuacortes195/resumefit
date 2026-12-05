import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Briefcase, CalendarClock, Check, Minus, UserSearch, X } from "lucide-react";
import { JOB_STATUSES } from "@resumefit/shared";
import { DashboardHero } from "@/components/dashboard-hero";
import { SkillMap } from "@/components/skill-map";
import { ScanFormLoader } from "@/components/scan/scan-form-loader";
import { RefreshOnFocus } from "@/components/refresh-on-focus";
import { JobScore, ScoreRing } from "@/components/score-ring";
import { CARD, LINK_BUTTON } from "@/components/ui/buttons";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentUser } from "@/lib/auth";
import { FollowUps } from "@/components/follow-ups";
import { listWaiting } from "@/lib/data/applications";
import { summarize } from "@/lib/stats";
import { getCoverLetter, listJobs, nextInterview, statJobs } from "@/lib/data/jobs";
import { featureFlags } from "@/lib/data/settings";
import { listLinkedinReports } from "@/lib/data/practice";
import { LocalTime } from "@/components/local-time";
import { latestScan } from "@/lib/data/scans";

export const metadata = { title: "Dashboard" };

// how each tracker column is named on the dashboard, with its own dot color
const COLUMNS = {
  saved: { label: "Saved", dot: "var(--c-scans)" },
  applied: { label: "Applied", dot: "var(--c-linkedin)" },
  oa: { label: "OA", dot: "var(--c-interview)" },
  interview: { label: "Interview", dot: "var(--c-builder)" },
  offer: { label: "Offer", dot: "var(--c-tracker)" },
  rejected: { label: "Rejected", dot: "var(--c-resumes)" },
} as const;

// how many cards each column shows before it says "and more"
const CARDS_PER_COLUMN = 4;


// home page after sign in
export default function DashboardPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <RefreshOnFocus />
      {/* the greeting, your numbers and your pipeline, drawn on blueprint paper */}
      <Suspense fallback={<Skeleton className="h-72 rounded-2xl" />}>
        <DashboardHero />
      </Suspense>

      {/* applications that are filled in and waiting on one answer */}
      <Suspense fallback={null}>
        <WaitingNote />
      </Suspense>

      {/* applications that have gone two weeks without an answer */}
      <Suspense fallback={null}>
        <FollowUpNote />
      </Suspense>

      {/* the scan form, right on the dashboard */}
      <section className={`${CARD} p-6`}>
        <h2 className="mb-4 text-lg font-semibold">New scan</h2>
        <Suspense fallback={<Skeleton className="h-80" />}>
          <ScanFormLoader />
        </Suspense>
      </section>

      {/* the latest scan's skills as a graded checklist */}
      <Suspense fallback={null}>
        <LatestSkillMap />
      </Suspense>

      {/* the real tracker board, cards and all */}
      <section className={`${CARD} p-6`}>
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-semibold">
            <Briefcase className="size-4 text-muted" aria-hidden />
            Application tracker
          </h2>
          {/* the arrow nudges over on hover */}
          <Link href="/tracker" className={`group inline-flex items-center gap-1 text-sm ${LINK_BUTTON}`}>
            Open tracker
            <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </div>
        <Suspense fallback={<Skeleton className="mt-5 h-48" />}>
          <TrackerSummary />
        </Suspense>
      </section>

      <div className="stagger grid gap-6 md:grid-cols-2">
        <section className={`${CARD} min-w-0 p-6`}>
          <h2 className="font-semibold">Latest resume scan</h2>
          <Suspense fallback={<Skeleton className="mt-4 h-24" />}>
            <LatestScan />
          </Suspense>
        </section>

        {/* linkedin card */}
        <section className={`${CARD} min-w-0 p-6`}>
          <h2 className="font-semibold">LinkedIn report</h2>
          <Suspense fallback={<Skeleton className="mt-4 h-16" />}>
            <LinkedinCard />
          </Suspense>
        </section>

      </div>
    </div>
  );
}

// one chip on the latest scan card: done, needs work, or not started
function Chip({ label, state }: { label: string; state: "good" | "bad" | "none" }) {
  const look = state === "good" ? "text-success" : state === "bad" ? "text-danger" : "text-muted";
  const Icon = state === "good" ? Check : state === "bad" ? X : Minus;
  return (
    <li className="flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs font-medium">
      <Icon className={`size-3.5 ${look}`} aria-hidden />
      {label}
      <span className="sr-only">{state === "good" ? ", looks good" : state === "bad" ? ", needs work" : ", not done yet"}</span>
    </li>
  );
}

// the most recent scan with its score and checklist
async function LatestScan() {
  const user = await getCurrentUser();
  const scan = await latestScan(user.id);
  if (!scan) {
    return (
      <div className="mt-4 flex items-center gap-4">
        <ScoreRing score={0} />
        <p className="text-sm text-muted">No scans yet. Your most recent match rate and checklist will show up here.</p>
      </div>
    );
  }

  const { issuesToFix } = scan.report;
  // the cover letter chip turns green once the job this scan belongs to has one
  const letter = scan.jobId ? await getCoverLetter(user.id, scan.jobId) : null;
  const clean = (issues: number) => (issues === 0 ? "good" : "bad");
  return (
    <Link href={`/scans/${scan.id}`} className="group mt-4 block">
      <div className="flex items-center gap-4">
        <ScoreRing score={scan.matchRate} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium group-hover:text-primary">{scan.jobTitle ?? "Untitled scan"}</p>
          <p className="truncate text-sm text-muted">{scan.company ?? "Company not set"}</p>
        </div>
        <ArrowRight className="size-4 shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
      </div>
      {/* quick checklist of the report's parts */}
      <ul className="mt-4 flex flex-wrap gap-1.5">
        <Chip label="Searchability" state={clean(issuesToFix.searchability)} />
        <Chip label="Formatting" state={clean(issuesToFix.formatting)} />
        <Chip label="Skills match" state={clean(issuesToFix.hardSkills + issuesToFix.softSkills)} />
        <Chip label="Cover letter" state={letter?.content.trim() ? "good" : "none"} />
        <Chip label="Recruiter tips" state={clean(issuesToFix.recruiterTips)} />
      </ul>
    </Link>
  );
}

// the skills checklist for the most recent scan, left out until there is one
async function LatestSkillMap() {
  const user = await getCurrentUser();
  const scan = await latestScan(user.id);
  if (!scan) return null;
  const skills = scan.report.hardSkills.length > 0 ? scan.report.hardSkills : scan.report.softSkills;
  return <SkillMap skills={skills} score={scan.matchRate} title={[scan.jobTitle, scan.company].filter(Boolean).join(", ") || undefined} kicker="Latest scan / skills inspection" />;
}

// the latest linkedin score, or a nudge to get one
async function LinkedinCard() {
  const user = await getCurrentUser();
  const [latest] = await listLinkedinReports(user.id);
  return (
    <>
      {latest ? (
        <Link href={`/linkedin/${latest.id}`} className="group mt-4 flex items-center gap-4">
          <ScoreRing score={latest.score} label="LinkedIn score" />
          <span className="min-w-0 flex-1 truncate text-sm text-muted group-hover:text-foreground">{latest.headline || "Your latest profile report"}</span>
        </Link>
      ) : (
        <p className="mt-4 text-sm text-muted">Score your profile against the jobs you want and see which keywords are missing.</p>
      )}
      <Link href="/linkedin" className={`mt-4 inline-flex items-center gap-2 text-sm ${LINK_BUTTON}`}>
        <UserSearch className="size-4" aria-hidden />
        Optimize LinkedIn
      </Link>
    </>
  );
}

// the tracker board with its real cards, and the next interview
async function TrackerSummary() {
  const user = await getCurrentUser();
  const [jobs, interview] = await Promise.all([listJobs(user.id), nextInterview(user.id)]);
  return (
    <>
      {/* one column per stage, each a raised tile with the cards that are in it */}
      <div className="stagger mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
        {JOB_STATUSES.map((status) => {
          const cards = jobs.filter((job) => job.status === status);
          return (
            <section key={status} aria-label={`${COLUMNS[status].label} jobs`} className="raised rounded-xl border p-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <span aria-hidden className="size-2 rounded-full" style={{ background: COLUMNS[status].dot }} />
                {COLUMNS[status].label}
                <span className="ml-auto font-normal tabular-nums text-muted">{cards.length}</span>
              </h3>
              {cards.length === 0 ? (
                <p className="mt-3 rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted">Nothing here yet</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {cards.slice(0, CARDS_PER_COLUMN).map((job) => (
                    <li key={job.id}>
                      <Link href={`/tracker/${job.id}/job`} className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-surface p-2.5 transition-colors duration-150 hover:border-primary/60">
                        {/* the match rate sits where a logo would, the same ring as on the tracker */}
                        <JobScore matchRate={job.matchRate} />
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-sm font-medium leading-snug">{job.title}</span>
                          <span className="block truncate text-xs text-muted">{job.company ?? "Company not set"}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {cards.length > CARDS_PER_COLUMN && (
                <Link href="/tracker" className={`mt-2 block text-xs ${LINK_BUTTON}`}>
                  and {cards.length - CARDS_PER_COLUMN} more
                </Link>
              )}
            </section>
          );
        })}
      </div>

      {/* next interview line */}
      <p className="mt-5 flex items-center gap-2 border-t border-border pt-4 text-sm text-muted">
        <CalendarClock className="size-4" aria-hidden />
        {interview ? (
          <span>
            Next interview:{" "}
            <Link href={`/tracker/${interview.jobId}/interviews`} className="font-medium text-foreground hover:text-primary">
              {interview.jobTitle}
              {interview.company ? ` at ${interview.company}` : ""}, <LocalTime value={interview.datetime} style="weekdayTime" />
            </Link>
          </span>
        ) : (
          "Next interview: No upcoming interview"
        )}
      </p>
    </>
  );
}

// a line at the top when filled in applications are waiting on the person, with the way to answer them
async function WaitingNote() {
  const user = await getCurrentUser();
  const [waiting, flags] = await Promise.all([listWaiting(user.id), featureFlags()]);
  if (!flags.autoApply || waiting.length === 0) return null;
  return (
    <Link href="/applications" className={`${CARD} flex items-center justify-between gap-3 p-4 text-sm transition-colors duration-150 hover:border-primary/60`}>
      <span>
        <strong>
          {waiting.length} {waiting.length === 1 ? "application is" : "applications are"} filled in and waiting on you.
        </strong>{" "}
        <span className="text-muted">Answer what is left and we send {waiting.length === 1 ? "it" : "them"}.</span>
      </span>
      <span className="shrink-0 font-semibold text-primary">Answer now</span>
    </Link>
  );
}

// the applications worth a nudge, with a note ready to copy. nothing shows until one has waited two weeks
async function FollowUpNote() {
  const user = await getCurrentUser();
  const { followUps } = summarize(await statJobs(user.id));
  return <FollowUps jobs={followUps} name={user.name} limit={3} />;
}
