import { createHash } from "node:crypto";
import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or } from "drizzle-orm";
import { scanResume, type DegreeLevel, type JdHints, type LayoutMeta, type ScanResult } from "@resumefit/scoring";
import { HARD_SKILLS, SOFT_SKILLS } from "@resumefit/skills-data";
import { getDb, schema } from "@/db";
import { createJob, findCard, tidyCompany } from "@/lib/data/jobs";
import { isUuid } from "@/lib/ids";

export type ScanRow = typeof schema.scans.$inferSelect;

// a skill someone added by hand
export type CustomSkill = { name: string; category: "hard" | "soft" };

// a saved scan with its report typed
export type SavedScan = Omit<ScanRow, "report" | "customSkills" | "layoutMeta"> & {
  report: ScanResult;
  customSkills: CustomSkill[];
  layoutMeta: LayoutMeta | null;
};

// how many scans one person can run in a day, just to stop runaway scripts
export const DAILY_SCAN_LIMIT = 50;

// the same posting always gets the same hash, whatever the spacing or casing
export function hashJd(jdText: string): string {
  return createHash("sha256").update(jdText.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex");
}

// the skills a user keeps in their own dictionary
export async function getDictionary(userId: string): Promise<CustomSkill[]> {
  const db = await getDb();
  const [profile] = await db.select({ customSkills: schema.profiles.customSkills }).from(schema.profiles).where(eq(schema.profiles.userId, userId)).limit(1);
  return (profile?.customSkills as CustomSkill[] | undefined) ?? [];
}

// adds a skill to a user's own dictionary
export async function addToDictionary(userId: string, skill: CustomSkill): Promise<void> {
  const current = await getDictionary(userId);
  if (current.some((entry) => entry.name.toLowerCase() === skill.name.toLowerCase())) return;
  const db = await getDb();
  const customSkills = [...current, skill];
  await db.insert(schema.profiles).values({ userId, customSkills }).onConflictDoUpdate({ target: schema.profiles.userId, set: { customSkills } });
}

// the parts of a scan that decide its result
type ScanInputs = {
  resumeText: string;
  jdText: string;
  jobTitle?: string | null;
  jobUrl?: string | null;
  educationOverride?: string | null;
  customSkills?: CustomSkill[];
  layout?: LayoutMeta | null;
  // when the scan was first made, so "Present" always means the same month
  today?: Date;
  // extra facts about the posting from the optional smarter read
  hints?: JdHints | null;
};

// runs the scoring engine with the full skill lists plus the user's own skills
export function runScan(inputs: ScanInputs, dictionary: CustomSkill[] = []): ScanResult {
  const own = (category: "hard" | "soft") => dictionary.filter((skill) => skill.category === category).map((skill) => ({ name: skill.name }));
  const known = new Set([...HARD_SKILLS, ...SOFT_SKILLS].map((skill) => skill.name.toLowerCase()));
  const fresh = (skills: { name: string }[]) => skills.filter((skill) => !known.has(skill.name.toLowerCase()));
  return scanResume({
    resumeText: inputs.resumeText,
    jdText: inputs.jdText,
    jobTitle: inputs.jobTitle ?? undefined,
    jobUrl: inputs.jobUrl ?? undefined,
    educationOverride: (inputs.educationOverride as DegreeLevel | "none" | null | undefined) ?? null,
    customSkills: inputs.customSkills,
    layout: inputs.layout,
    today: inputs.today,
    hints: inputs.hints,
    hardSkills: [...HARD_SKILLS, ...fresh(own("hard"))],
    softSkills: [...SOFT_SKILLS, ...fresh(own("soft"))],
  });
}

// the saved smarter read of a posting, in the shape the scoring engine takes
export async function cachedHints(jdHash: string): Promise<JdHints | null> {
  const db = await getDb();
  const [row] = await db.select({ aiExtraction: schema.jdAnalysisCache.aiExtraction }).from(schema.jdAnalysisCache).where(eq(schema.jdAnalysisCache.jdHash, jdHash)).limit(1);
  return row ? toHints(row.aiExtraction as StoredExtraction) : null;
}

// the parts of a saved read that we use
type StoredExtraction = {
  job_title?: string | null;
  company?: string | null;
  years_required_min?: number | null;
  education_required?: string | null;
  education_preferred?: string | null;
  hard_skills?: { name: string }[];
  soft_skills?: { name: string }[];
  tools?: string[];
  certifications?: string[];
};

// maps a saved read onto the hints the scoring engine takes
export function toHints(extraction: StoredExtraction): JdHints {
  return {
    jobTitle: extraction.job_title,
    company: extraction.company,
    yearsRequired: extraction.years_required_min,
    educationRequired: extraction.education_required,
    educationPreferred: extraction.education_preferred,
    // tools and certifications are hard skills as far as the report goes
    hardSkills: [...(extraction.hard_skills ?? []).map((skill) => skill.name), ...(extraction.tools ?? []), ...(extraction.certifications ?? [])],
    softSkills: (extraction.soft_skills ?? []).map((skill) => skill.name),
  };
}

// turns a database row into a typed scan
function toSaved(row: ScanRow): SavedScan {
  return { ...row, report: row.report as ScanResult, customSkills: (row.customSkills as CustomSkill[]) ?? [], layoutMeta: (row.layoutMeta as LayoutMeta | null) ?? null };
}

// how many scans this user has run in the last day
export async function scansToday(userId: string): Promise<number> {
  const db = await getDb();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [row] = await db
    .select({ total: count() })
    .from(schema.scans)
    .where(and(eq(schema.scans.userId, userId), gte(schema.scans.createdAt, since)));
  return row?.total ?? 0;
}

// what a new scan needs
export type NewScan = {
  resumeId: string | null;
  resumeText: string;
  layout: LayoutMeta | null;
  jdText: string;
  jobTitle?: string | null;
  company?: string | null;
  jobUrl?: string | null;
  jobId?: string | null;
  hints?: JdHints | null;
};

// runs a scan and saves it
export async function createScan(userId: string, input: NewScan): Promise<SavedScan> {
  const db = await getDb();
  const today = new Date();
  // a scan can only hang off a job that belongs to the same person
  if (input.jobId) {
    const [owned] = await db
      .select({ id: schema.jobs.id })
      .from(schema.jobs)
      .where(and(eq(schema.jobs.id, input.jobId), eq(schema.jobs.userId, userId)))
      .limit(1);
    if (!owned) input = { ...input, jobId: null };
  }
  const report = runScan({ resumeText: input.resumeText, jdText: input.jdText, jobTitle: input.jobTitle, jobUrl: input.jobUrl, layout: input.layout, today, hints: input.hints }, await getDictionary(userId));
  const [row] = await db
    .insert(schema.scans)
    .values({
      userId,
      resumeId: input.resumeId,
      jobId: input.jobId ?? null,
      // fall back to what we could read from the posting
      jobTitle: input.jobTitle?.trim() || report.jobTitle,
      company: tidyCompany(input.company, input.jobUrl) || report.jd.company,
      jobUrl: input.jobUrl ?? null,
      jdText: input.jdText,
      jdHash: hashJd(input.jdText),
      resumeTextSnapshot: input.resumeText,
      matchRate: report.matchRate,
      categoryScores: report.categoryScores,
      report,
      layoutMeta: input.layout,
      createdAt: today,
    })
    .returning();
  if (!row) throw new Error("Could not save the scan.");
  return toSaved(row);
}

// one scan, only if it belongs to this user
export async function getScan(userId: string, id: string): Promise<SavedScan | null> {
  // ids that are not uuids can never match, and postgres would throw on them
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.scans)
    .where(and(eq(schema.scans.id, id), eq(schema.scans.userId, userId)))
    .limit(1);
  return row ? toSaved(row) : null;
}

// the scan of the same posting that came right before this one, for the score change
export async function previousScan(userId: string, scan: SavedScan): Promise<{ id: string; matchRate: number } | null> {
  const db = await getDb();
  const [row] = await db
    .select({ id: schema.scans.id, matchRate: schema.scans.matchRate })
    .from(schema.scans)
    .where(and(eq(schema.scans.userId, userId), eq(schema.scans.jdHash, scan.jdHash), lt(schema.scans.createdAt, scan.createdAt)))
    .orderBy(desc(schema.scans.createdAt))
    .limit(1);
  return row ?? null;
}

// changes to a saved scan that mean it has to be scored again
export type ScanChanges = {
  jobTitle?: string | null;
  company?: string | null;
  jobTitleOverride?: string | null;
  educationOverride?: string | null;
  customSkills?: CustomSkill[];
  jdText?: string;
};

// applies changes to a scan and scores it again
export async function updateScan(userId: string, id: string, changes: ScanChanges): Promise<SavedScan | null> {
  const scan = await getScan(userId, id);
  if (!scan) return null;
  // with the resume gone there is nothing to score again, so only the title and company can change
  if (resumeRemoved(scan)) {
    const db = await getDb();
    const named = { jobTitle: changes.jobTitle === undefined ? scan.jobTitle : changes.jobTitle, company: changes.company === undefined ? scan.company : changes.company };
    const [row] = await db.update(schema.scans).set(named).where(and(eq(schema.scans.id, id), eq(schema.scans.userId, userId))).returning();
    return row ? toSaved(row) : null;
  }
  const next = { ...scan, ...changes };
  const report = runScan(
    {
      resumeText: scan.resumeTextSnapshot,
      jdText: next.jdText,
      // the title to look for can be set apart from the title shown at the top
      jobTitle: next.jobTitleOverride || next.jobTitle,
      jobUrl: scan.jobUrl,
      educationOverride: next.educationOverride,
      customSkills: next.customSkills,
      layout: scan.layoutMeta,
      today: scan.createdAt,
      // reuse the saved read of this posting, if there is one
      hints: await cachedHints(hashJd(next.jdText)),
    },
    await getDictionary(userId),
  );
  const db = await getDb();
  const [row] = await db
    .update(schema.scans)
    .set({
      jobTitle: next.jobTitle,
      company: next.company,
      jobTitleOverride: next.jobTitleOverride,
      educationOverride: next.educationOverride,
      customSkills: next.customSkills,
      jdText: next.jdText,
      jdHash: hashJd(next.jdText),
      matchRate: report.matchRate,
      categoryScores: report.categoryScores,
      report,
    })
    .where(and(eq(schema.scans.id, id), eq(schema.scans.userId, userId)))
    .returning();
  return row ? toSaved(row) : null;
}

// the start of a job description for the history table. it begins at the first character and stops at the end of a word, never halfway through one
export function previewOf(jdText: string, length = 140): string {
  const flat = jdText.replace(/\s+/g, " ").trim();
  if (flat.length <= length) return flat;
  const cut = flat.slice(0, length + 1);
  // back up to the last space, unless that would leave almost nothing, like one very long word or a link
  const end = cut.lastIndexOf(" ");
  return `${(end > length * 0.6 ? cut.slice(0, end) : flat.slice(0, length)).replace(/[\s,;:.\-–—]+$/, "")}…`;
}

// one line in the scan history table
export type ScanListItem = Pick<ScanRow, "id" | "matchRate" | "jobTitle" | "company" | "jobId" | "resumeId" | "archived" | "createdAt"> & {
  snippet: string;
  jobStatus: (typeof schema.jobs.$inferSelect)["status"] | null;
  // true when the card this scan sits on has been archived, so it is no longer on the board
  jobArchived: boolean | null;
};

export type ScanListOptions = {
  search?: string;
  sort?: "date" | "score" | "company";
  archived?: boolean;
  page?: number;
  pageSize?: number;
};

// the furthest page and longest search the history table takes, the address bar can carry anything
const MAX_PAGE = 10_000;
const MAX_SEARCH = 200;

// what the history search box becomes in the query. the characters that mean "anything" or escape in a like pattern are taken out,
// so typing them just searches for the rest instead of matching every row
export function searchTerm(search: string | undefined): string | null {
  const cleaned = (search ?? "").slice(0, MAX_SEARCH).replace(/[%_\\]/g, "").trim();
  return cleaned ? `%${cleaned}%` : null;
}

// a page of scan history, with the total so the table can show "1-10 of N"
export async function listScans(userId: string, options: ScanListOptions = {}): Promise<{ items: ScanListItem[]; total: number }> {
  const { search, sort = "date", archived = false, pageSize = 10 } = options;
  // a page number from the address that is not a sane whole number becomes the first or last page we allow
  const page = Number.isFinite(options.page) ? Math.min(MAX_PAGE, Math.max(1, Math.floor(options.page ?? 1))) : 1;
  const db = await getDb();
  const term = searchTerm(search);
  const where = and(
    eq(schema.scans.userId, userId),
    eq(schema.scans.archived, archived),
    term ? or(ilike(schema.scans.jobTitle, term), ilike(schema.scans.company, term), ilike(schema.scans.jdText, term)) : undefined,
  );
  const order = sort === "score" ? desc(schema.scans.matchRate) : sort === "company" ? asc(schema.scans.company) : desc(schema.scans.createdAt);

  const rows = await db
    .select({
      id: schema.scans.id,
      matchRate: schema.scans.matchRate,
      jobTitle: schema.scans.jobTitle,
      company: schema.scans.company,
      jobId: schema.scans.jobId,
      resumeId: schema.scans.resumeId,
      archived: schema.scans.archived,
      createdAt: schema.scans.createdAt,
      jdText: schema.scans.jdText,
      jobStatus: schema.jobs.status,
      jobArchived: schema.jobs.archived,
    })
    .from(schema.scans)
    // the job has to be this person's too, belt and braces
    .leftJoin(schema.jobs, and(eq(schema.scans.jobId, schema.jobs.id), eq(schema.jobs.userId, userId)))
    .where(where)
    .orderBy(order, desc(schema.scans.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [totals] = await db.select({ total: count() }).from(schema.scans).where(where);

  return {
    items: rows.map(({ jdText, ...row }) => ({ ...row, snippet: previewOf(jdText) })),
    total: totals?.total ?? 0,
  };
}

// the newest scan, for the dashboard card
export async function latestScan(userId: string): Promise<SavedScan | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.scans)
    .where(and(eq(schema.scans.userId, userId), eq(schema.scans.archived, false)))
    .orderBy(desc(schema.scans.createdAt))
    .limit(1);
  return row ? toSaved(row) : null;
}

// the tracker card for a scan's job: the one it is on, the one that job already has, or a new one.
// every scan of the same posting ends up on that card
export async function ensureCard(userId: string, scan: SavedScan): Promise<string> {
  if (scan.jobId) return scan.jobId;
  // a job that is already on the board keeps its card, a scan never makes a second one
  const existing = await findCard(userId, { title: scan.jobTitle, company: scan.company, url: scan.jobUrl });
  const jobId =
    existing ??
    (
      await createJob(userId, {
        title: scan.jobTitle ?? "Untitled job",
        company: scan.company,
        url: scan.jobUrl,
        description: scan.jdText,
        detectedAts: scan.report.jd.ats?.name ?? null,
        resumeId: scan.resumeId,
      })
    ).id;
  const db = await getDb();
  await db
    .update(schema.scans)
    .set({ jobId })
    .where(and(eq(schema.scans.userId, userId), eq(schema.scans.jdHash, scan.jdHash)));
  return jobId;
}

// archives or restores scans
export async function setScansArchived(userId: string, ids: string[], archived: boolean): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  await db.update(schema.scans).set({ archived }).where(and(eq(schema.scans.userId, userId), inArray(schema.scans.id, ids)));
}

// true once the resume behind a scan was deleted and its text taken out of the scan. a real scan always has text
export function resumeRemoved(scan: Pick<ScanRow, "resumeTextSnapshot">): boolean {
  return scan.resumeTextSnapshot.trim() === "";
}

// the report with everything read off the resume taken out. the score, the skill matches and the posting stay
export function withoutResume(report: ScanResult, layout: LayoutMeta | null): { report: ScanResult; layout: LayoutMeta | null } {
  const fileName = layout?.fileName ?? null;
  // a message can quote the file name, which often has the person's name in it
  const tidy = (message: string) => (fileName ? message.split(`"${fileName}" `).join("").split(fileName).join("your file") : message);
  return {
    report: {
      ...report,
      resume: {
        ...report.resume,
        // the headings stay so the shape is the same, the lines under them go
        sections: report.resume.sections.map((section) => ({ ...section, lines: [] })),
        contact: { name: null, email: null, phone: null, location: null, linkedin: null, github: null, links: [] },
        experience: [],
        education: [],
        measurableResults: [],
      },
      // details on a finding are lines copied from the resume
      checks: report.checks.map((check) => ({ ...check, message: tidy(check.message), details: undefined })),
    },
    // the file's name and the text in its header and footer can hold contact details, the rest of the layout is just measurements
    layout: layout ? { ...layout, fileName: null, headerText: "", footerText: "" } : null,
  };
}

// takes a deleted resume's text out of every scan made with it, keeping each scan's score and report.
// the optimizer drafts for those scans were rewrites of that text, so they go too
export async function forgetResumeInScans(userId: string, resumeId: string): Promise<void> {
  const db = await getDb();
  const rows = await db.select().from(schema.scans).where(and(eq(schema.scans.userId, userId), eq(schema.scans.resumeId, resumeId)));
  if (rows.length === 0) return;
  for (const row of rows) {
    const scan = toSaved(row);
    const { report, layout } = withoutResume(scan.report, scan.layoutMeta);
    await db.update(schema.scans).set({ resumeTextSnapshot: "", report, layoutMeta: layout }).where(and(eq(schema.scans.id, row.id), eq(schema.scans.userId, userId)));
  }
  await db.delete(schema.optimizations).where(and(eq(schema.optimizations.userId, userId), inArray(schema.optimizations.scanId, rows.map((row) => row.id))));
}

// deletes scans for good
export async function deleteScans(userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  await db.delete(schema.scans).where(and(eq(schema.scans.userId, userId), inArray(schema.scans.id, ids)));
}

// one saved resume scored against a posting
export type RankedResume = { resumeId: string; name: string; matchRate: number; isBase: boolean; current: boolean };

// the most resumes one comparison will score. each is a full scan, so this keeps a click quick
const MAX_COMPARED = 60;

// how much text one comparison reads in all, the posting once for every resume plus the resume itself.
// a scan takes longer the longer the posting is, and sixty long resumes against a very long posting held the server up for half a minute.
// ordinary resumes and postings stay well inside this, only the newest ones are compared when the texts are huge
export const MAX_COMPARE_CHARS = 500_000;

// scores every saved resume against the posting of one scan and puts the best fit first.
// it uses each resume's text only, with the same skills and settings as the scan itself, so the numbers can be compared with each other
export async function rankResumes(userId: string, scan: SavedScan): Promise<RankedResume[]> {
  const db = await getDb();
  const [rows, dictionary, hints] = await Promise.all([
    db.select({ id: schema.resumes.id, name: schema.resumes.name, isBase: schema.resumes.isBase, rawText: schema.resumes.rawText }).from(schema.resumes).where(eq(schema.resumes.userId, userId)).orderBy(desc(schema.resumes.updatedAt)).limit(MAX_COMPARED),
    getDictionary(userId),
    cachedHints(hashJd(scan.jdText)),
  ]);
  // newest first, until the reading budget is spent
  const picked: { id: string; name: string; isBase: boolean; rawText: string }[] = [];
  let read = 0;
  for (const row of rows) {
    if (!row.rawText?.trim()) continue;
    read += scan.jdText.length + row.rawText.length;
    if (read > MAX_COMPARE_CHARS) break;
    picked.push({ ...row, rawText: row.rawText });
  }
  const ranked = picked
    .map((row) => {
      const result = runScan({ resumeText: row.rawText, jdText: scan.jdText, jobTitle: scan.jobTitleOverride ?? scan.jobTitle, jobUrl: scan.jobUrl, educationOverride: scan.educationOverride, customSkills: scan.customSkills, layout: null, today: scan.createdAt, hints }, dictionary);
      return { resumeId: row.id, name: row.name, matchRate: result.matchRate, isBase: row.isBase, current: row.id === scan.resumeId };
    });
  // best first, and on a tie the one this scan already used, then the base resume
  return ranked.sort((a, b) => b.matchRate - a.matchRate || Number(b.current) - Number(a.current) || Number(b.isBase) - Number(a.isBase));
}

// the most resumes one score only check compares, newest first
export const SCORE_ONLY_RESUMES = 10;

// what a score only check gives back for one resume
export type QuickScore = { resumeId: string; name: string; isBase: boolean; matchRate: number; missing: string[] };

// runs the real match score of a posting against one resume, or every saved resume when none is named, and saves nothing:
// no scan, no tracker card. used by a personal dashboard, best fit first
export async function scoreOnly(userId: string, input: { jdText: string; jobTitle?: string | null; jobUrl?: string | null; resumeId?: string | null }): Promise<QuickScore[]> {
  const db = await getDb();
  const mine = eq(schema.resumes.userId, userId);
  const [rows, dictionary, hints] = await Promise.all([
    db
      .select({ id: schema.resumes.id, name: schema.resumes.name, isBase: schema.resumes.isBase, rawText: schema.resumes.rawText, layoutMeta: schema.resumes.layoutMeta })
      .from(schema.resumes)
      .where(input.resumeId ? and(mine, eq(schema.resumes.id, input.resumeId)) : mine)
      .orderBy(desc(schema.resumes.updatedAt))
      .limit(SCORE_ONLY_RESUMES),
    getDictionary(userId),
    // the smarter read of this posting when someone already paid for it, read only
    cachedHints(hashJd(input.jdText)),
  ]);
  const today = new Date();
  const scored: QuickScore[] = [];
  let read = 0;
  for (const row of rows) {
    if (!row.rawText?.trim()) continue;
    // newest first, until the same reading budget a resume comparison has is spent
    read += input.jdText.length + row.rawText.length;
    if (read > MAX_COMPARE_CHARS) break;
    const report = runScan({ resumeText: row.rawText, jdText: input.jdText, jobTitle: input.jobTitle, jobUrl: input.jobUrl, layout: (row.layoutMeta as LayoutMeta | null) ?? null, today, hints }, dictionary);
    const missing = [...report.hardSkills, ...report.softSkills].filter((skill) => skill.match === "missing").map((skill) => skill.name).slice(0, 8);
    scored.push({ resumeId: row.id, name: row.name, isBase: row.isBase, matchRate: report.matchRate, missing });
  }
  // best first, the base resume wins a tie
  return scored.sort((a, b) => b.matchRate - a.matchRate || Number(b.isBase) - Number(a.isBase));
}
