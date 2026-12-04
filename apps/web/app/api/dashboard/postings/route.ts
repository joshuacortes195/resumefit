import { z } from "zod";
import { dashboardRoute, readQuery, sinceSchema } from "@/lib/dashboard-auth";
import { getResume, listResumes } from "@/lib/data/resumes";
import { BOARDS, bestResumeFor, fitBasis, profileResume, savedJobs, type ResumeForFit } from "@/lib/jobs-feed";
import { SCORE_ONLY_RESUMES } from "@/lib/data/scans";

// what this read takes: since when, and how many at most
const query = z.strictObject({
  since: sinceSchema,
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

// which system a company board runs on, by the start of a job's id
const BOARD_SOURCES = new Set(BOARDS.map((board) => board.source));

// internships posted since a moment, newest posting first, each with its fit estimate, the saved resume that suits it best and where it came from
export const GET = dashboardRoute("dashboard", async (request, user) => {
  const { since, limit } = readQuery(request, query);
  const after = since.toISOString();

  // the person's resumes, each read once for fit, newest first
  const summaries = (await listResumes(user.id)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, SCORE_ONLY_RESUMES);
  const resumes: ResumeForFit[] = [];
  for (const summary of summaries) {
    const text = (await getResume(user.id, summary.id))?.rawText;
    if (text?.trim()) resumes.push({ id: summary.id, name: summary.name, isBase: summary.isBase, profile: profileResume(text) });
  }

  const { jobs } = await savedJobs();
  const fresh = jobs
    // by the date the posting went up, a job with no date is left out since it cannot be placed
    .filter((job) => job.intern && job.postedAt && new Date(job.postedAt).getTime() > since.getTime())
    .sort((a, b) => new Date(b.postedAt ?? 0).getTime() - new Date(a.postedAt ?? 0).getTime());
  const postings = fresh.slice(0, limit).map((job) => {
    const best = bestResumeFor(job, resumes);
    const source = job.id.split(":")[0] ?? "";
    return {
      id: job.id,
      title: job.title,
      company: job.company,
      location: job.location,
      remote: job.remote,
      url: job.url,
      postedAt: job.postedAt,
      firstSeenAt: job.firstSeenAt,
      fit: best?.fit ?? null,
      // a fit from the title alone is rough, the dashboard can show it that way
      fitBasis: fitBasis(job),
      bestResume: best ? { id: best.id, name: best.name } : null,
      // the company board system it came from, or "tracker" for an internship list, plus the lists that also had it
      source: BOARD_SOURCES.has(source as never) ? source : "tracker",
      trackers: job.trackers ?? [],
    };
  });
  return { postings, total: fresh.length, since: after };
});
