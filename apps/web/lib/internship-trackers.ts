import { createHash } from "node:crypto";
import { webLink } from "@/lib/safe-link";

// a public github list of open internships that students keep up to date, and how its listings are stored
export type Tracker = { id: string; label: string; url: string; kind: "json" | "markdown" };

// the summer 2027 lists we read. vanshb03 keeps a real json file, speedyapply only publishes tables in its readme
// (its own data sits in a private database), so those tables are read between the markers its script writes around them
export const TRACKERS: Tracker[] = [
  { id: "vanshb03", label: "vanshb03/Summer2027-Internships", url: "https://raw.githubusercontent.com/vanshb03/Summer2027-Internships/dev/.github/scripts/listings.json", kind: "json" },
  { id: "speedyapply-swe", label: "speedyapply/2027-SWE-College-Jobs", url: "https://raw.githubusercontent.com/speedyapply/2027-SWE-College-Jobs/main/README.md", kind: "markdown" },
  { id: "speedyapply-ai", label: "speedyapply/2027-AI-College-Jobs", url: "https://raw.githubusercontent.com/speedyapply/2027-AI-College-Jobs/main/README.md", kind: "markdown" },
];

// one listing as a tracker gives it, before it becomes a feed job
export type TrackerListing = { key: string; title: string; company: string; location: string; url: string; postedAt: string | null };

// the kinds of internship we keep: software, machine learning and ai, computer vision, and robotics with the work around it
const ROLE = /\b(software|swe|sde|developer|programmer|full.?stack|front.?end|back.?end|machine learning|\bml\b|mlops|\bai\b|artificial intelligence|deep learning|llm|nlp|computer vision|\bcv\b|perception|robotics?|autonomy|autonomous|embedded|firmware|controls?|mechatronics|slam)\b/i;
// data science and analytics only count when they say they are machine learning or ai work
const DATA_ONLY = /\b(data (science|scientist|analyst|analytics)|analytics|business intelligence)\b/i;
const ML_OR_AI = /\b(machine learning|\bml\b|\bai\b|artificial intelligence|deep learning)\b/i;

// titles that name a tech word but are not engineering work, like "developer relations" or "ai sales"
const NOT_ENGINEERING = /\b(developer relations?|relationship|marketing|sales|recruit(er|ing)?|account(ing|ant)|finance|legal|counsel|business operations|product marketing|technical writer|writer)\b/i;

// a title that names a fall, winter or spring term and not summer, like "Software Engineer Intern - 2027 Fall"
export function offSeason(title: string): boolean {
  return /\b(fall|autumn|winter|spring)\b/i.test(title) && !/\bsummer\b/i.test(title);
}

// true for the titles we want, a "software engineering intern" yes, a "marketing intern" or a "data analyst intern" no
export function isTargetRole(title: string): boolean {
  if (NOT_ENGINEERING.test(title) || offSeason(title)) return false;
  if (DATA_ONLY.test(title) && !ML_OR_AI.test(title)) return false;
  return ROLE.test(title);
}

// the fifty states and dc, by code and by name
const STATE_CODES = new Set("al ak az ar ca co ct de fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy dc".split(" "));
const STATE_NAMES = /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming)\b/i;

// places outside the us that a "remote" listing sometimes names
const ABROAD = /\b(canada|united kingdom|uk|london|india|europe|emea|apac|mexico|germany|france|ireland|poland|israel|singapore|japan|china|australia|brazil|ontario|toronto|vancouver)\b/i;

// true when one place is in the us or remote. "Austin, TX" and "Remote" yes, "Toronto, ON" and "Remote, Canada" no
export function usPlace(place: string): boolean {
  const where = place.trim();
  if (/\b(united states|usa)\b/i.test(where)) return true;
  if (/\bremote\b/i.test(where)) return !ABROAD.test(where);
  // a "City, ST" ending, the way both lists write us cities
  const code = /,\s*([a-z]{2})\b/i.exec(where)?.[1]?.toLowerCase();
  if (code && STATE_CODES.has(code)) return true;
  return STATE_NAMES.test(where);
}

// true when at least one of a listing's places is in the us or remote
export function inUs(places: string[]): boolean {
  return places.some(usPlace);
}

// a short id for a listing that came without one
const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

type Raw = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");

// reads vanshb03's listings.json. closed listings, off season terms, roles we do not want and places outside the us are all dropped
export function parseVanshListings(data: unknown): TrackerListing[] {
  if (!Array.isArray(data)) return [];
  return (data as Raw[]).flatMap((entry) => {
    if (entry.active !== true || entry.is_visible === false) return [];
    // the list is for summer 2027, its off season fall, winter and spring roles are left out
    if (!/^(summer|spring\/summer)$/i.test(text(entry.season))) return [];
    const title = text(entry.title).trim();
    const places = Array.isArray(entry.locations) ? entry.locations.filter((place): place is string => typeof place === "string") : [];
    if (!title || !isTargetRole(title) || !inUs(places)) return [];
    const url = webLink(text(entry.url));
    if (!/^https:\/\//.test(url)) return [];
    const posted = typeof entry.date_posted === "number" && entry.date_posted > 0 ? new Date(entry.date_posted * 1000).toISOString() : null;
    return [{ key: text(entry.id) || hashOf(`${text(entry.company_name)}|${title}|${url}`), title, company: text(entry.company_name).trim(), location: places.join("; "), url, postedAt: posted }];
  });
}

// the plain words in a table cell, html taken out
const cellText = (cell: string) =>
  cell
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

// "3d", "2w" or "1mo" ago, as a date. null when the age is something else
export function fromAge(age: string, now: number): string | null {
  const match = /^(\d{1,4})\s*(d|w|mo|h)$/i.exec(age.trim());
  if (!match) return null;
  const days = { h: 1 / 24, d: 1, w: 7, mo: 30 }[match[2]!.toLowerCase() as "h" | "d" | "w" | "mo"];
  return new Date(now - Number(match[1]) * days * 86_400_000).toISOString();
}

// reads the internship tables out of a speedyapply readme. only rows between its TABLE_..._START and TABLE_..._END markers count,
// so the rest of the page can change freely. if the markers are gone nothing is read rather than something wrong
export function parseSpeedyTable(markdown: string, now = Date.now()): TrackerListing[] {
  const listings: TrackerListing[] = [];
  const sections = markdown.matchAll(/<!--\s*TABLE_(?:[A-Z]+_)?START\s*-->([\s\S]*?)<!--\s*TABLE_(?:[A-Z]+_)?END\s*-->/g);
  for (const [, body] of sections) {
    const lines = body!.split("\n").filter((line) => line.startsWith("|"));
    // the header row says where the columns are, the salary column is only in some tables
    const header = (lines[0] ?? "").split("|").map((cell) => cell.trim().toLowerCase());
    const column = (name: string) => header.indexOf(name);
    const [companyAt, titleAt, placeAt, postingAt, ageAt] = ["company", "position", "location", "posting", "age"].map(column);
    if ([companyAt, titleAt, placeAt, postingAt, ageAt].some((at) => at === undefined || at < 0)) continue;
    for (const line of lines.slice(2)) {
      const cells = line.split("|");
      const title = cellText(cells[titleAt!] ?? "");
      const company = cellText(cells[companyAt!] ?? "");
      const location = cellText(cells[placeAt!] ?? "");
      const url = webLink(/href="([^"]+)"/.exec(cells[postingAt!] ?? "")?.[1] ?? "");
      if (!title || !company || !/^https:\/\//.test(url)) continue;
      if (!isTargetRole(title) || !inUs([location])) continue;
      listings.push({ key: hashOf(`${company}|${title}|${url}`), title, company, location, url, postedAt: fromAge(cellText(cells[ageAt!] ?? ""), now) });
    }
  }
  return listings;
}

// links that only bounce on to the real posting
const SHORT_LINK = /^https:\/\/go\.vansh\.nyc\//i;
export const isShortLink = (url: string) => SHORT_LINK.test(url);

// the most short links followed in one refresh, so they never eat the hourly visit's time
export const LINKS_PER_RUN = 40;

// follows short links to the posting they point at, a few per run, and adds them to what we already know.
// only the first hop is read and the target site is never visited. a link that fails is simply tried on a later run
export async function resolveShortLinks(urls: string[], known: Record<string, string>, cap = LINKS_PER_RUN, fetcher: typeof fetch = fetch): Promise<Record<string, string>> {
  const todo = [...new Set(urls.filter((url) => isShortLink(url) && !known[url]))].slice(0, cap);
  const found = { ...known };
  // eight at a time, each with a short timeout
  for (let index = 0; index < todo.length; index += 8) {
    await Promise.all(
      todo.slice(index, index + 8).map(async (url) => {
        try {
          const response = await fetcher(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000) });
          const target = webLink(new URL(response.headers.get("location") ?? "", url).toString());
          // only a plain https posting that is not another short link is kept
          if (/^https:\/\//.test(target) && !isShortLink(target)) found[url] = target;
        } catch {
          // left for the next run
        }
      }),
    );
  }
  return found;
}
