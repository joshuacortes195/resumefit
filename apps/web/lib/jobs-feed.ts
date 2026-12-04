import { eq, like } from "drizzle-orm";
import { countSkills, looksLikeTitle, parseResume, yearsWanted, type SkillTerm } from "@resumefit/scoring";
import { HARD_SKILLS } from "@resumefit/skills-data";
import { getDb, schema } from "@/db";
import { BOARDS, type Board } from "@/lib/job-boards";
import { isShortLink, parseSpeedyTable, parseVanshListings, resolveShortLinks, TRACKERS, type Tracker, type TrackerListing } from "@/lib/internship-trackers";
import { samePosting } from "@/lib/data/jobs";
import { webLink } from "@/lib/safe-link";
import { testSwitch } from "@/lib/env";

export { BOARDS, type Board } from "@/lib/job-boards";
export { TRACKERS, type Tracker } from "@/lib/internship-trackers";
export { fitLabel } from "@/lib/fit";

// one opening as we keep it: small enough to hold thousands, with the skills it asks for worked out ahead of time
export type FeedJob = {
  // where it came from and its id there, joined, so it can be found again
  id: string;
  title: string;
  company: string;
  // the company's website, for its little logo. empty when we do not know it
  domain: string;
  location: string;
  remote: boolean;
  url: string;
  postedAt: string | null;
  // the hard skills named in the title and description
  skills: string[];
  // true for internships and other roles aimed at students
  intern: boolean;
  // the job site a live search found it on, when it did not come from a company's own board
  via?: string;
  // the github internship lists that also list it, by name
  trackers?: string[];
  // when a refresh first saved it, so "new since" never misses a job or shows one twice
  firstSeenAt?: string;
};

// the character a numbered code like &#39; stands for, nothing when the number is not a real character
function character(code: number): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
}

// closing one of these, or a line break, ends a line
const LINE_ENDERS = new Set(["/p", "/div", "/li", "/ul", "/ol", "/h1", "/h2", "/h3", "/h4", "/h5", "/h6", "/tr", "br"]);

// takes the tags out of html in a single walk from start to end: scripts and styles go with everything in them,
// list items become bullets and the ends of blocks become new lines. it never looks at the same character twice,
// so a page made of millions of unfinished tags costs no more than an ordinary one
function withoutTags(html: string): string {
  const lower = html.toLowerCase();
  const kept: string[] = [];
  // once a closing tag was looked for and not found, there is none further on either
  const noClose: Record<string, boolean> = {};
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    const close = open === -1 ? -1 : html.indexOf(">", open + 1);
    // no more tags, or one that never ends: the rest is plain text
    if (close === -1) {
      kept.push(html.slice(at));
      break;
    }
    kept.push(html.slice(at, open));
    at = close + 1;
    // "<>" is not a tag
    if (close === open + 1) {
      kept.push("<>");
      continue;
    }
    const name = /^\/?[a-z][a-z0-9]*/.exec(lower.slice(open + 1, Math.min(close, open + 12)))?.[0] ?? "";
    if (name === "script" || name === "style") {
      // skip to the end of its closing tag, when it has one
      const end = noClose[name] ? -1 : lower.indexOf(`</${name}>`, open);
      if (end === -1) noClose[name] = true;
      else at = end + name.length + 3;
    } else if (name === "li") kept.push("\n• ");
    else if (LINE_ENDERS.has(name)) kept.push("\n");
  }
  return kept.join("");
}

// turns the html job boards send into plain text, keeping paragraphs and bullets. nothing from it is ever shown as html
export function htmlToText(html: string): string {
  const decode = (text: string) =>
    text
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#(\d{1,8});/g, (_, code: string) => character(Number(code)))
      .replace(/&#x([0-9a-f]{1,8});/gi, (_, code: string) => character(parseInt(code, 16)))
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  // greenhouse sends its html with the tags themselves escaped, so decode once before stripping
  const raw = /&lt;\/?[a-z]/i.test(html) ? decode(html) : html;
  return decode(withoutTags(raw))
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type Raw = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");

// a plain text file, like a readme
async function getText(url: string, timeoutMs = 15_000): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": "ResumeFit job search" } });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

async function getJson(url: string, timeoutMs = 15_000): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: "application/json", "User-Agent": "ResumeFit job search" } });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

// the most openings we keep from one company, newest first
const PER_BOARD = 120;

// takes a company's openings down to the limit, keeping internships and new grad roles first since those are the hardest to find
const INTERN = /\b(intern|internship|co-?op|new grad|graduate program|apprentice)\b/i;
function pick<T>(list: T[], title: (item: T) => string): T[] {
  return [...list.filter((item) => INTERN.test(title(item))), ...list.filter((item) => !INTERN.test(title(item)))].slice(0, PER_BOARD);
}

// the skills an opening asks for, by the names on our own skill list
export function skillsIn(title: string, description: string): string[] {
  return [...countSkills(`${title}\n${description.slice(0, 12_000)}`, HARD_SKILLS).keys()].slice(0, 40);
}

// reads one company's board into our own small shape
export async function fetchBoard(board: Board): Promise<FeedJob[]> {
  const key = (id: unknown) => `${board.source}:${board.token}:${String(id)}`;
  const make = (id: unknown, title: string, location: string, remote: boolean, url: string, postedAt: string | null, description: string): FeedJob => ({
    id: key(id),
    title: title.trim().slice(0, 200),
    company: board.company,
    domain: board.domain,
    location: location.slice(0, 120),
    remote,
    // only a plain web address is kept from a job board
    url: webLink(url),
    postedAt,
    skills: skillsIn(title, description),
    intern: INTERN.test(title),
  });

  let jobs: FeedJob[];
  if (board.source === "greenhouse") {
    const data = (await getJson(`https://boards-api.greenhouse.io/v1/boards/${board.token}/jobs?content=true`, 25_000)) as { jobs?: Raw[] };
    jobs = pick(data.jobs ?? [], (job) => text(job.title)).map((job) => {
      const location = text((job.location as Raw | undefined)?.name);
      return make(job.id, text(job.title), location, /remote/i.test(location), text(job.absolute_url), text(job.first_published) || text(job.updated_at) || null, htmlToText(text(job.content)));
    });
  } else if (board.source === "lever") {
    const data = (await getJson(`https://api.lever.co/v0/postings/${board.token}?mode=json`, 25_000)) as Raw[];
    jobs = pick(data, (job) => text(job.text)).map((job) => {
      const categories = (job.categories as Raw | undefined) ?? {};
      const lists = ((job.lists as Raw[] | undefined) ?? []).map((list) => `${text(list.text)}\n${htmlToText(text(list.content))}`).join("\n");
      const location = text(categories.location);
      return make(job.id, text(job.text), location, text(job.workplaceType) === "remote" || /remote/i.test(location), text(job.hostedUrl), typeof job.createdAt === "number" ? new Date(job.createdAt).toISOString() : null, `${text(job.descriptionPlain)}\n${lists}`);
    });
  } else if (board.source === "smartrecruiters") {
    // its list comes in pages of a hundred and has no descriptions, those are fetched one job at a time when someone opens it
    const first = (await getJson(`https://api.smartrecruiters.com/v1/companies/${board.token}/postings?limit=100`, 25_000)) as { totalFound?: number; content?: Raw[] };
    const pages = Math.min(9, Math.ceil(((first.totalFound ?? 0) - 100) / 100));
    const rest = await Promise.all(Array.from({ length: Math.max(0, pages) }, (_, page) => getJson(`https://api.smartrecruiters.com/v1/companies/${board.token}/postings?limit=100&offset=${(page + 1) * 100}`, 25_000).catch(() => ({})) as Promise<{ content?: Raw[] }>));
    const all = [first, ...rest].flatMap((page) => page.content ?? []);
    jobs = pick(all, (job) => text(job.name)).map((job) => {
      const place = (job.location as Raw | undefined) ?? {};
      const location = text(place.fullLocation) || [text(place.city), text(place.region)].filter(Boolean).join(", ");
      return make(job.id, text(job.name), location, place.remote === true, `https://jobs.smartrecruiters.com/${board.token}/${String(job.id)}`, text(job.releasedDate) || null, "");
    });
  } else {
    const data = (await getJson(`https://api.ashbyhq.com/posting-api/job-board/${board.token}`, 25_000)) as { jobs?: Raw[] };
    jobs = pick(
      (data.jobs ?? []).filter((job) => job.isListed !== false),
      (job) => text(job.title),
    ).map((job) => make(job.id, text(job.title), text(job.location), job.isRemote === true, text(job.jobUrl), text(job.publishedAt) || null, text(job.descriptionPlain)));
  }
  return jobs.filter((job) => job.title && /^https:\/\//.test(job.url));
}

// how long a company's saved openings count as fresh
// lets the browser tests run without reaching out to real job sites
const OFFLINE = () => testSwitch("JOB_FEED_OFFLINE") === "1";

// a company's openings are fetched again once they are this old. short, so a posting from this morning is here by lunch
const STALE_AFTER = 3 * 60 * 60 * 1000;
const RETRY_AFTER = 60 * 60 * 1000;
const feedKey = (board: Board) => `feed:${board.source}:${board.token}`;
const trackerKey = (tracker: Tracker) => `feed:tracker:${tracker.id}`;
// where the short links we have followed are remembered, short link to real posting
const LINKS_KEY = "tracker-links";

// one thing the refresh keeps current: a company board or an internship list, with how to fetch it
type FeedSource = { key: string; fetch: (previous: FeedJob[]) => Promise<FeedJob[]> };

// stamps each job with when we first saw it. a job seen before keeps its stamp. the first time a source is ever saved
// its jobs count as seen when they were posted, so the dashboard does not get the whole list as "new" on day one
export function stampFirstSeen(jobs: FeedJob[], previous: FeedJob[], now: string): FeedJob[] {
  const before = new Map(previous.map((job) => [job.id, job]));
  return jobs.map((job) => {
    const old = before.get(job.id);
    const firstSeenAt = old ? (old.firstSeenAt ?? old.postedAt ?? now) : previous.length === 0 ? (job.postedAt ?? now) : now;
    return { ...job, firstSeenAt };
  });
}

// turns an internship list's listings into feed jobs. vanshb03's short links are swapped for the real posting once we know it,
// and a speedyapply date, which is only worked out from an age like "3d", stays the one from the first time we saw the job
export function trackerJobs(tracker: Tracker, listings: TrackerListing[], previous: FeedJob[], links: Record<string, string>): FeedJob[] {
  const before = new Map(previous.map((job) => [job.id, job]));
  return listings.map((listing) => {
    const id = `tracker:${tracker.id}:${listing.key}`;
    return {
      id,
      title: listing.title.slice(0, 200),
      company: listing.company.slice(0, 200),
      domain: "",
      location: listing.location.slice(0, 120),
      remote: /\bremote\b/i.test(listing.location),
      url: links[listing.url] ?? listing.url,
      postedAt: tracker.kind === "markdown" ? (before.get(id)?.postedAt ?? listing.postedAt) : listing.postedAt,
      skills: skillsIn(listing.title, ""),
      intern: true,
      trackers: [tracker.label],
    };
  });
}

// reads one internship list, following a batch of its short links on the way
async function fetchTracker(tracker: Tracker, previous: FeedJob[]): Promise<FeedJob[]> {
  const listings = tracker.kind === "json" ? parseVanshListings(await getJson(tracker.url, 25_000)) : parseSpeedyTable(await getText(tracker.url, 25_000));
  const db = await getDb();
  const [saved] = await db.select({ value: schema.appSettings.value }).from(schema.appSettings).where(eq(schema.appSettings.key, LINKS_KEY)).limit(1);
  let links = (saved?.value as Record<string, string> | undefined) ?? {};
  const short = listings.map((listing) => listing.url).filter(isShortLink);
  if (short.some((url) => !links[url])) {
    const found = await resolveShortLinks(short, links);
    // links for listings that have closed are let go, so the map never grows without end
    const open = new Set(short);
    links = Object.fromEntries(Object.entries(found).filter(([url]) => open.has(url)));
    await db.insert(schema.appSettings).values({ key: LINKS_KEY, value: links }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value: links } });
  }
  return trackerJobs(tracker, listings, previous, links);
}

// fetches the companies and internship lists whose saved openings are oldest or missing, until the time allowed runs out.
// called every hour by a scheduled visit, and in the background when someone searches, so the pool fills up and stays current
export async function refreshFeed(budgetMs: number, boards: Board[] = BOARDS, trackers: Tracker[] = TRACKERS): Promise<{ refreshed: number; waiting: number }> {
  if (OFFLINE()) return { refreshed: 0, waiting: 0 };
  const started = Date.now();
  const db = await getDb();
  const saved = await db.select({ key: schema.appSettings.key, updatedAt: schema.appSettings.updatedAt }).from(schema.appSettings).where(like(schema.appSettings.key, "feed:%"));
  const age = new Map(saved.map((row) => [row.key, row.updatedAt.getTime()]));
  const sources: FeedSource[] = [
    ...boards.map((board) => ({ key: feedKey(board), fetch: () => fetchBoard(board) })),
    ...trackers.map((tracker) => ({ key: trackerKey(tracker), fetch: (previous: FeedJob[]) => fetchTracker(tracker, previous) })),
  ];
  const due = sources.filter((source) => started - (age.get(source.key) ?? 0) > STALE_AFTER).sort((a, b) => (age.get(a.key) ?? 0) - (age.get(b.key) ?? 0));

  let refreshed = 0;
  // a few at a time, so one slow company does not hold up the rest
  for (let index = 0; index < due.length && Date.now() - started < budgetMs; index += 4) {
    await Promise.all(
      due.slice(index, index + 4).map(async (source) => {
        try {
          // what was saved last time, so each job keeps the moment we first saw it
          const [before] = await db.select({ value: schema.appSettings.value }).from(schema.appSettings).where(eq(schema.appSettings.key, source.key)).limit(1);
          const previous = (before?.value as { jobs?: FeedJob[] } | undefined)?.jobs ?? [];
          const value = { jobs: stampFirstSeen(await source.fetch(previous), previous, new Date().toISOString()) };
          await db.insert(schema.appSettings).values({ key: source.key, value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: new Date() } });
          refreshed += 1;
        } catch {
          // a source that is down keeps what it had and is tried again in a couple of hours, not straight away and not a whole day later
          const retryAt = new Date(Date.now() - STALE_AFTER + RETRY_AFTER);
          await db.insert(schema.appSettings).values({ key: source.key, value: { jobs: [] }, updatedAt: retryAt }).onConflictDoUpdate({ target: schema.appSettings.key, set: { updatedAt: retryAt } });
        }
      }),
    );
  }
  memory.feed = null;
  return { refreshed, waiting: Math.max(0, due.length - refreshed) };
}

// a link as it is compared: no #part, no slash at the end, the site in lowercase
function sameLinkForm(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`;
  } catch {
    return url;
  }
}

// lowercases a title and drops punctuation, the same way the tracker's own "same job" rule does
const plainTitle = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// true when two openings are the same job: the tracker's "same job" rule (title, then company or link),
// or the same title at the very same link, which catches "Anduril" on one list and "Anduril Industries" on another
export function sameOpening(a: FeedJob, b: FeedJob): boolean {
  if (samePosting(a, b)) return true;
  return plainTitle(a.title) === plainTitle(b.title) && Boolean(a.url) && sameLinkForm(a.url) === sameLinkForm(b.url);
}

// folds internship list jobs into the company board jobs they repeat. a company's own board wins, since it has the description and skills,
// and it picks up the names of the lists that also had it. the same job on two lists becomes one with both names
export function dedupeFeed(jobs: FeedJob[]): FeedJob[] {
  const fromList = (job: FeedJob) => job.id.startsWith("tracker:");
  const kept: FeedJob[] = [];
  // kept jobs by title, so each list job is only compared with the few that share its title
  const byTitle = new Map<string, number[]>();
  const remember = (job: FeedJob) => {
    const title = plainTitle(job.title);
    byTitle.set(title, [...(byTitle.get(title) ?? []), kept.length]);
    kept.push(job);
  };
  for (const job of jobs.filter((entry) => !fromList(entry))) remember(job);
  for (const job of jobs.filter(fromList)) {
    const at = (byTitle.get(plainTitle(job.title)) ?? []).find((index) => sameOpening(kept[index]!, job));
    if (at === undefined) {
      remember(job);
      continue;
    }
    const twin = kept[at]!;
    const firstSeen = [twin.firstSeenAt, job.firstSeenAt].filter((stamp): stamp is string => Boolean(stamp)).sort()[0];
    kept[at] = { ...twin, trackers: [...new Set([...(twin.trackers ?? []), ...(job.trackers ?? [])])], ...(firstSeen ? { firstSeenAt: firstSeen } : {}) };
  }
  return kept;
}

// what we hold in memory between requests, so the database is not read on every search
const globalForFeed = globalThis as unknown as { jobFeed2?: { feed: { at: number; jobs: FeedJob[]; boards: number } | null; muse: Map<string, { at: number; jobs: MuseJob[] }> } };
const memory = (globalForFeed.jobFeed2 ??= { feed: null, muse: new Map() });

// every opening we have saved, across all companies
export async function savedJobs(): Promise<{ jobs: FeedJob[]; boards: number }> {
  if (memory.feed && Date.now() - memory.feed.at < 30 * 60 * 1000) return memory.feed;
  const db = await getDb();
  const rows = await db.select({ value: schema.appSettings.value }).from(schema.appSettings).where(like(schema.appSettings.key, "feed:%"));
  // jobs on an internship list that a company board already has are folded into the board's copy
  const jobs = dedupeFeed(rows.flatMap((row) => ((row.value as { jobs?: FeedJob[] }).jobs ?? [])));
  memory.feed = { at: Date.now(), jobs, boards: rows.length };
  return memory.feed;
}

// the fields a wider job site sorts its openings into, and the words on a resume that point at each one
const FIELDS: [category: string, signs: RegExp][] = [
  ["Software Engineering", /software|developer|frontend|backend|full.?stack|devops|programmer|web development|mobile development/i],
  ["Data and Analytics", /data (analyst|scientist|engineer)|analytics|machine learning|business intelligence|statistic/i],
  ["Healthcare", /nurs(e|ing)|clinical|patient|medical|pharmac|physician|therapist|healthcare|caregiver|\b(rn|cna|lpn|emt)\b/i],
  ["Transportation and Logistics", /supply chain|logistics|warehouse|procurement|inventory|shipping|freight|dispatch|forklift/i],
  ["Business Operations", /operations|supply chain|procurement|business analyst|administrative|office manager|coordinator/i],
  ["Accounting and Finance", /account(ant|ing)|financ|bookkeep|audit|payroll|tax\b|investment|banking/i],
  ["Science and Engineering", /mechanical|electrical|civil|chemical|aerospace|manufacturing|biomedical|laborator|research (assistant|scientist)|\bcad\b|solidworks/i],
  ["Sales", /\bsales\b|account executive|business development|\bsdr\b|\bbdr\b/i],
  ["Customer Service", /customer (service|support|success)|call center|help desk/i],
  ["Education", /teach(er|ing)|tutor|instructor|curriculum|classroom/i],
  ["Design and UX", /\bux\b|\bui\b|product design|graphic design|figma|user research/i],
  ["Project Management", /project manager|program manager|scrum|\bpmp\b/i],
  ["Retail", /retail|cashier|barista|store associate|merchandis|server\b|restaurant/i],
  ["Legal Services", /paralegal|attorney|legal|litigation|compliance/i],
];

// the kind of work a job title is, read from the title alone. a title can be more than one, like "Sales Engineer"
const ROLE_KINDS: [kind: string, signs: RegExp][] = [
  ["tech", /engineer|developer|programmer|software|devops|\bsre\b|architect|technician|\bit\b|\bqa\b|tester/i],
  ["data", /\bdata\b|analyst|analytics|scientist|machine learning|\bml\b|research/i],
  ["legal", /counsel|attorney|lawyer|paralegal|legal|litigation|compliance|\bgrc\b|assurance|\baudit|\brisk\b|policy/i],
  ["sales", /\bsales\b|account (executive|manager|director)|business development|\b(sdr|bdr)\b|partnerships?|revenue|go.to.market|\bgtm\b|customer success/i],
  ["marketing", /marketing|\bbrand|content|communications|narrative|social media|public relations|copywriter|\bgrowth\b|\bseo\b|editor|writer/i],
  ["finance", /account(ant|ing)|financ|bookkeep|payroll|\btax\b|controller|treasury|investment|banking/i],
  ["people", /recruit|talent|human resources|\bhr\b|people (ops|operations|partner)/i],
  ["design", /design|\bux\b|\bui\b|creative|illustrator/i],
  ["product", /(product|program|project) (manager|owner|lead)|scrum/i],
  ["support", /customer (service|support)|help desk|support (specialist|agent|representative)|call center/i],
  ["healthcare", /nurs(e|ing)|clinical|medical|physician|therapist|pharmac|patient|caregiver|dental/i],
  ["education", /teach(er|ing)|tutor|instructor|professor|curriculum/i],
  ["operations", /operations|logistics|supply chain|warehouse|procurement|office manager|administrative|coordinator|executive assistant/i],
  ["retail", /retail|cashier|barista|\bstore\b|server\b|restaurant|\bcook\b|merchandis/i],
  ["trades", /mechanic|electrician|welder|plumber|carpenter|driver|operator|foreman/i],
];
const roleKinds = (title: string) => ROLE_KINDS.filter(([, signs]) => signs.test(title)).map(([kind]) => kind);

// the years of work a title usually asks for comes from the scoring package, so a scan and the job feed read a title the same way
export { yearsWanted };

// what a resume tells us about the kind of work its owner is after
export type ResumeProfile = {
  skills: Set<string>;
  // words from the job titles the person has held
  titleWords: Set<string>;
  // the kinds of work those titles are, empty when the resume has no jobs on it yet
  kinds: Set<string>;
  fields: string[];
  // true for students and people with under a year of work behind them
  earlyCareer: boolean;
  // years of work on the resume, null when it has no dates to count
  years: number | null;
};

const TITLE_NOISE = new Set(["senior", "junior", "lead", "staff", "principal", "associate", "assistant", "director", "head", "vice", "president", "the", "and", "of", "for", "intern", "internship", "new", "grad", "graduate", "summer", "fall", "spring", "winter", "i", "ii", "iii"]);
// "engineering" and "engineer" are the same word as far as a title goes
const titleWordsOf = (title: string) =>
  title
    .toLowerCase()
    .split(/[^a-z+#]+/)
    .filter((word) => word.length > 2 && !TITLE_NOISE.has(word))
    .map((word) => (word.length > 6 ? word.replace(/ing$/, "") : word));

// reads a resume for the skills, job titles and field that decide which openings suit it
export function profileResume(resumeText: string, skills: SkillTerm[] = HARD_SKILLS): ResumeProfile {
  const parsed = parseResume(resumeText);
  const titles = parsed.experience.map((job) => job.title ?? "").filter(looksLikeTitle);
  const fields = FIELDS.filter(([, signs]) => signs.test(`${titles.join(" ")} ${resumeText.slice(0, 6000)}`)).map(([category]) => category);
  const earlyCareer = (parsed.yearsExperience ?? 0) < 1.5 || /\b(student|expected(?: graduation)?:? (?:[a-z]+\.? )?20\d\d|class of 20\d\d|gpa)\b/i.test(resumeText);
  return {
    skills: new Set(countSkills(resumeText, skills).keys()),
    titleWords: new Set(titles.flatMap(titleWordsOf)),
    kinds: new Set(titles.flatMap(roleKinds)),
    fields: fields.slice(0, 3),
    earlyCareer,
    // a student with no dated jobs has no years yet, anyone else with no dates is simply unknown
    years: parsed.yearsExperience ?? (earlyCareer ? 0 : null),
  };
}

// a posting has to name this many skills before matching all of them counts in full. three matching buzzwords are thin proof of a fit
const FULL_SKILL_EVIDENCE = 4;
// the lowest fit that still counts as a job for this person, used when a list is sorted by date
const FIT_FLOOR = 20;

// how well an opening suits a resume, 0 to 100. it starts from the share of the posting's skills the resume has and how close the title is to ones already held,
// then is cut down when the job is a different kind of work, or asks for far more (or far fewer) years than the resume shows. nothing is ever added, so there is no floor
export function fitScore(job: Pick<FeedJob, "title" | "skills"> & { intern?: boolean }, profile: ResumeProfile): number {
  const words = titleWordsOf(job.title);
  const titleFit = words.length === 0 || profile.titleWords.size === 0 ? 0 : words.filter((word) => profile.titleWords.has(word)).length / words.length;
  // openings that name fewer than three skills are judged on their title alone, and capped, since that is thin evidence
  const skillFit = job.skills.filter((skill) => profile.skills.has(skill)).length / Math.max(job.skills.length, FULL_SKILL_EVIDENCE);
  const base = job.skills.length < 3 ? titleFit * 55 : 100 * (0.7 * skillFit + 0.3 * titleFit);

  // a different kind of work: a counsel or sales role for an engineer, whatever skills its posting happens to mention
  const kinds = roleKinds(job.title);
  const otherKind = kinds.length > 0 && profile.kinds.size > 0 && !kinds.some((kind) => profile.kinds.has(kind));
  // a title we cannot place and that shares no word with the person's own titles is weak evidence too
  const kindFit = otherKind ? 0.3 : kinds.length === 0 && titleFit === 0 ? 0.7 : 1;

  // every year the title asks for beyond the resume takes a slice off, so staff and director roles drop well below junior ones
  const wanted = yearsWanted(job.title);
  const short = wanted === null || profile.years === null ? 0 : Math.max(0, wanted - profile.years);
  const isIntern = job.intern ?? INTERN.test(job.title);
  // and an internship is not a step forward for someone years into their career
  const levelFit = isIntern && (profile.years ?? 0) >= 3 ? 0.5 : Math.max(0.3, 1 - 0.14 * short);

  return Math.round(base * kindFit * levelFit);
}

// a saved resume read for fit, so many openings can be checked against it without reading it again
export type ResumeForFit = { id: string; name: string; isBase: boolean; profile: ResumeProfile };

// which saved resume suits an opening best, by the same fit estimate the job search uses.
// the base resume wins a tie, then whichever came first in the list (newest first, the way they are read)
export function bestResumeFor(job: Pick<FeedJob, "title" | "skills" | "intern">, resumes: ResumeForFit[]): { id: string; name: string; fit: number } | null {
  let best: { id: string; name: string; fit: number; isBase: boolean } | null = null;
  for (const resume of resumes) {
    const fit = fitScore(job, resume.profile);
    if (!best || fit > best.fit || (fit === best.fit && resume.isBase && !best.isBase)) best = { id: resume.id, name: resume.name, fit, isBase: resume.isBase };
  }
  return best && { id: best.id, name: best.name, fit: best.fit };
}

// a fit worked out from a title alone is rough, this says which kind a number is
export const fitBasis = (job: Pick<FeedJob, "skills">): "description" | "title" => (job.skills.length < 3 ? "title" : "description");

// an opening from the wider job site, with its description kept so it can be shown without asking again
type MuseJob = FeedJob & { description: string };

// openings from a wide, public job site that covers fields the company boards do not: healthcare, logistics, retail, teaching and more
export async function fieldJobs(categories: string[], level: string | null, pages = 2): Promise<MuseJob[]> {
  if (OFFLINE()) return [];
  const results = await Promise.all(
    categories.flatMap((category) =>
      Array.from({ length: pages }, async (_, page) => {
        const cacheKey = `${category}|${level ?? ""}|${page}`;
        const saved = memory.muse.get(cacheKey);
        if (saved && Date.now() - saved.at < 30 * 60 * 1000) return saved.jobs;
        try {
          const params = new URLSearchParams({ category, page: String(page + 1) });
          if (level) params.set("level", level);
          const data = (await getJson(`https://www.themuse.com/api/public/jobs?${params}`, 9000)) as { results?: Raw[] };
          const jobs = (data.results ?? []).map((job): MuseJob => {
            const description = htmlToText(text(job.contents));
            const title = text(job.name);
            const location = ((job.locations as Raw[] | undefined) ?? []).map((place) => text(place.name)).join("; ");
            return {
              id: `muse:jobs:${String(job.id)}`,
              title,
              company: text((job.company as Raw | undefined)?.name),
              domain: "",
              location,
              remote: /remote|flexible/i.test(location),
              url: text((job.refs as Raw | undefined)?.landing_page),
              postedAt: text(job.publication_date) || null,
              skills: skillsIn(title, description),
              intern: INTERN.test(title) || level === "Internship",
              description,
            };
          });
          memory.muse.set(cacheKey, { at: Date.now(), jobs });
          return jobs;
        } catch {
          return saved?.jobs ?? [];
        }
      }),
    ),
  );
  return results.flat().filter((job) => job.title && /^https:\/\//.test(job.url));
}

export type JobSearch = { query: string; location: string; remoteOnly: boolean; internOnly: boolean; days: number | null; sort: "relevance" | "date" };

// a search result, with how well it suits the resume when one was given.
// close is set on a result that matched most of the words typed but not all of them, shown when nothing matched every word
export type JobResult = FeedJob & { fit: number | null; close?: boolean };

// words people use for the same kind of job. typing one finds postings that say another
const ALIKE: string[][] = [
  ["firmware", "embedded"],
  ["frontend", "front-end", "front end"],
  ["backend", "back-end", "back end"],
  ["fullstack", "full-stack", "full stack"],
  ["ml", "machine learning"],
  ["ai", "artificial intelligence"],
  ["qa", "quality assurance", "test"],
  ["devops", "sre", "site reliability", "infrastructure"],
  ["intern", "internship", "co-op", "coop"],
  ["developer", "engineer"],
  ["swe", "software engineer"],
  ["pm", "product manager"],
  ["ux", "user experience", "product designer"],
  ["ios", "android", "mobile"],
];
// words that say what level or family a job is, not what it is about. matching only these is not a match
const BROAD = new Set(["engineer", "engineering", "developer", "software", "intern", "internship", "senior", "junior", "staff", "lead", "manager", "associate", "analyst", "specialist", "new", "grad", "remote"]);

// true when a job's own words cover one typed word, in any of the ways that word gets said
function covers(haystack: string, job: Pick<FeedJob, "intern">, word: string): boolean {
  if (haystack.includes(word)) return true;
  const group = ALIKE.find((entry) => entry.includes(word));
  if (!group) return false;
  // "intern" also finds a role marked as one, whatever its title calls it
  return (group.includes("intern") && job.intern) || group.some((other) => haystack.includes(other));
}

// the fifty states, so "CA" finds California and never Canada
const STATES: Record<string, string> = { al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut", de: "delaware", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey", nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming", dc: "district of columbia" };

// true when a posting's location is the place asked for. a state can be typed either way, and a short word has to stand on its own
export function inPlace(location: string, place: string): boolean {
  const wanted = place.trim().toLowerCase();
  if (!wanted) return true;
  const where = location.toLowerCase();
  const whole = (word: string) => new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(where);
  const full = STATES[wanted];
  const short = Object.keys(STATES).find((code) => STATES[code] === wanted);
  if (full) return whole(wanted) || where.includes(full);
  if (short) return where.includes(wanted) || whole(short);
  return wanted.length <= 3 ? whole(wanted) : where.includes(wanted);
}

// filters and ranks openings. with a resume the best fits come first, without one the newest do
export function searchJobs(jobs: FeedJob[], search: JobSearch, profile: ResumeProfile | null, limit = 60): JobResult[] {
  const words = search.query.toLowerCase().split(/\s+/).filter(Boolean);
  const since = search.days ? Date.now() - search.days * 86_400_000 : null;

  const seen = new Set<string>();
  const kept: JobResult[] = [];
  const near: JobResult[] = [];
  for (const job of jobs) {
    if (!inPlace(job.location, search.location)) continue;
    if (search.remoteOnly && !job.remote) continue;
    if (search.internOnly && !job.intern) continue;
    if (since && (!job.postedAt || new Date(job.postedAt).getTime() < since)) continue;
    // an opening a job site found for these very words already matched, often on its description, so it is not asked to match again
    const haystack = `${job.title} ${job.company} ${job.skills.join(" ")}`.toLowerCase();
    const matched = job.via ? words : words.filter((word) => covers(haystack, job, word));
    const all = matched.length === words.length;
    // most of the words, and at least one that says what the job is about, is close enough to show when nothing matches them all
    const almost = !all && matched.length * 2 >= words.length && matched.some((word) => !BROAD.has(word));
    if (!all && !almost) continue;
    // the same role is often posted once per city, one card is enough
    const twin = `${job.company}|${job.title}`.toLowerCase();
    if (seen.has(twin)) continue;
    seen.add(twin);
    (all ? kept : near).push({ ...job, fit: profile ? fitScore(job, profile) : null, ...(all ? {} : { close: true }) });
  }

  const byDate = (a: JobResult, b: JobResult) => (b.postedAt ?? "").localeCompare(a.postedAt ?? "");
  const byFit = (a: JobResult, b: JobResult) => (b.fit ?? -1) - (a.fit ?? -1) || byDate(a, b);
  // newest first still means newest of the jobs that suit the resume, when enough of them do. nobody wants the newest sales job on an engineer's list
  const suited = search.sort === "date" && profile ? kept.filter((job) => (job.fit ?? 0) >= FIT_FLOOR) : kept;
  const pool = suited.length >= 10 ? suited : kept;
  pool.sort(search.sort === "date" || !profile ? byDate : byFit);
  // close matches only come in when the exact ones are few, and always after them
  const ranked = pool.length >= 10 ? pool : [...pool, ...near.sort(profile ? byFit : byDate)];
  // no more than a handful from any one company near the top, so one big employer does not fill the page
  const perCompany = new Map<string, number>();
  const spread = ranked.filter((job) => {
    const count = (perCompany.get(job.company) ?? 0) + 1;
    perCompany.set(job.company, count);
    return count <= 6;
  });
  return spread.slice(0, limit);
}

// the full description of one opening, fetched from where it lives
export async function jobDescription(id: string): Promise<string | null> {
  const [source, token, jobId] = id.split(":");
  if (!jobId || !/^[\w-]+$/.test(jobId)) return null;
  try {
    if (source === "muse") {
      const known = Array.from(memory.muse.values()).flatMap((page) => page.jobs).find((entry: MuseJob) => entry.id === id);
      if (known) return known.description;
      const data = (await getJson(`https://www.themuse.com/api/public/jobs/${jobId}`)) as Raw;
      return htmlToText(text(data.contents)) || null;
    }
    const board = BOARDS.find((entry) => entry.source === source && entry.token === token);
    if (!board) return null;
    if (board.source === "greenhouse") return htmlToText(text(((await getJson(`https://boards-api.greenhouse.io/v1/boards/${board.token}/jobs/${jobId}`)) as Raw).content)) || null;
    if (board.source === "smartrecruiters") {
      const sections = (((await getJson(`https://api.smartrecruiters.com/v1/companies/${board.token}/postings/${jobId}`)) as Raw).jobAd as Raw | undefined)?.sections as Record<string, Raw> | undefined;
      return ["jobDescription", "qualifications", "additionalInformation"].map((part) => htmlToText(text(sections?.[part]?.text))).filter(Boolean).join("\n\n") || null;
    }
    if (board.source === "lever") {
      const job = (await getJson(`https://api.lever.co/v0/postings/${board.token}/${jobId}`)) as Raw;
      const lists = ((job.lists as Raw[] | undefined) ?? []).map((list) => `${text(list.text)}\n${htmlToText(text(list.content))}`).join("\n\n");
      return [text(job.descriptionPlain), lists].filter(Boolean).join("\n\n").trim() || null;
    }
    const data = (await getJson(`https://api.ashbyhq.com/posting-api/job-board/${board.token}`, 25_000)) as { jobs?: Raw[] };
    return text((data.jobs ?? []).find((job) => String(job.id) === jobId)?.descriptionPlain).trim() || null;
  } catch {
    return null;
  }
}

// finds one opening again by its id, in what we have saved or in the wider site's recent pages
export async function findJob(id: string): Promise<FeedJob | null> {
  if (id.startsWith("muse:")) {
    return Array.from(memory.muse.values()).flatMap((page) => page.jobs).find((entry: MuseJob) => entry.id === id) ?? null;
  }
  return (await savedJobs()).jobs.find((job) => job.id === id) ?? null;
}

// used by tests to start from a clean slate
export function forgetFeed(): void {
  memory.feed = null;
  memory.muse.clear();
}
