import type { JobStatus } from "@resumefit/shared";
import { plain } from "@/lib/data/jobs";

// reads a job email with plain rules: is it about an application, what stage does it mean, which company and role,
// and any date it sets. nothing here touches the database, so all of it is tested on its own

// the stages an email can move a card to
export type EmailStage = Exclude<JobStatus, "saved">;

// one email as the mail script sends it. verified is the mail script saying the sender passed its checks (like dkim),
// false means it failed them, and leaving it out keeps the older scripts working as before
export type IncomingEmail = { from: string; subject: string; body: string; receivedAt: Date; verified?: boolean };

// who sent it: the name shown and the site of the address
export type Sender = { name: string; domain: string };

// what the rules made of an email
export type EmailRead = {
  isJob: boolean;
  stage: EmailStage | null;
  company: string | null;
  title: string | null;
  // an online assessment's due date, or an interview's exact time, when the email states one
  dueAt: Date | null;
  interviewAt: Date | null;
};

// the systems companies send application mail through. a message from one of these is about a job even when its words are unclear
const ATS_SENDERS = /(^|\.)(greenhouse\.io|greenhouse-mail\.io|lever\.co|ashbyhq\.com|myworkday\.com|myworkdayjobs\.com|workday\.com|smartrecruiters\.com|icims\.com|jobvite\.com|successfactors\.com|taleo\.net|oraclecloud\.com|bamboohr\.com|workable\.com|breezy\.hr|recruitee\.com|jazzhr\.com|rippling\.com|gem\.com|paradox\.ai|eightfold\.ai|avature\.net|phenompeople\.com)$/i;

// sites that send online assessments and recorded interviews
const ASSESSMENT_SENDERS = /(^|\.)(hackerrank\.com|codesignal\.com|codility\.com|hirevue\.com|karat\.io|karat\.com|hackerearth\.com|testgorilla\.com|mettl\.com|modernhire\.com|pymetrics\.ai|pymetrics\.com|qualified\.io|coderbyte\.com)$/i;

// mail services anyone can have an address on, so their name says nothing about the company
const PERSONAL_MAIL = /(^|\.)(gmail\.com|googlemail\.com|outlook\.com|hotmail\.com|yahoo\.com|icloud\.com|me\.com|aol\.com|proton\.me|protonmail\.com)$/i;

// job alerts, digests and ads. these talk about jobs but are not about an application of mine
const NOT_AN_APPLICATION = /job alert|jobs? (you may|for you|picked for you|recommended)|recommended jobs?|new jobs?\b|is hiring|are hiring|apply now|top jobs|people (are|also) appl|jobs? (matching|similar)|weekly digest|newsletter|webinar|career fair|virtual event/i;

// words that make an email worth a closer look when no stage rule fits, so a model is only asked about likely ones
const JOB_WORDS = /\b(application|applied|applying|candidate|candidacy|position|role|internship|recruit(er|ing)|hiring|interview|assessment|offer)\b/i;

// the stage rules, strongest first: a rejection often thanks you for applying, and an assessment invite often does too
const STAGE_RULES: [EmailStage, RegExp][] = [
  ["rejected", /not (to )?(be )?(moving|move|proceed(ing)?) forward|other candidates|regret to (inform|let you know)|(have )?not been selected|were not selected|no longer (being )?consider|position has (been|now been) filled|decided to (pursue|proceed|move forward) with (other|another)|will not be (moving|proceeding|offering|extending)|unable to (move forward|offer you)|not a match at this time|decided not to (move|proceed)/i],
  ["offer", /pleased to (extend|offer)|offer (letter|of employment)|(would|'d) like to (extend|offer) you|extend(ing)? (you )?an offer|congratulations[^.]{0,80}\boffer\b/i],
  ["interview", /(invite|invitation|inviting) (you )?(to|for) (an? |the )?(interview|phone screen|phone interview|technical (interview|screen)|onsite|on-site|virtual interview|final round|video interview)|schedule (an?|your|the) (interview|phone screen|call|chat|conversation)|(interview|phone screen) (invitation|request|confirmation|scheduled)|next (step|round)[^.]{0,80}\binterview|like to (set up|schedule|arrange|book) (a|an|some) (time|interview|call|phone screen)|availability for (an? )?(interview|call|phone screen)|your interview (is|has been) (scheduled|confirmed)/i],
  ["oa", /online assessment|coding (challenge|assessment|test|exercise)|technical (assessment|challenge)|take[- ]home (assignment|challenge|assessment|project)|assessment (invitation|invite|link)|complete (the|an|your|our) (assessment|challenge|coding)|\b(hackerrank|codesignal|codility|hirevue|karat)\b/i],
  ["applied", /thank(s| you) for (applying|your application|submitting your application|your interest in)|application (has been |was |is )?(received|submitted|sent|complete)|(we('ve| have)|we) received your application|your application (to|for|was sent)|application confirmation/i],
];

// the order a card moves through. an email only ever moves it later, and a rejection can come at any point
const ORDER: Record<JobStatus, number> = { saved: 0, applied: 1, oa: 2, interview: 3, offer: 4, rejected: 5 };

// true when an email saying "stage" should move a card sitting in "current"
export function movesForward(current: JobStatus, stage: EmailStage): boolean {
  if (current === "rejected") return false;
  if (stage === "rejected") return true;
  return ORDER[stage] > ORDER[current];
}

// splits "Acme Recruiting <jobs@acme.com>" into its name and the site of the address
export function readSender(from: string): Sender {
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from;
  const domain = (/@([A-Za-z0-9.-]+)/.exec(address)?.[1] ?? "").toLowerCase();
  const name = from.replace(/<[^>]*>/, "").replace(/["']/g, "").trim();
  return { name: name.includes("@") ? "" : name, domain };
}

// the first rule that fits, strongest stage first
export function readStage(subject: string, body: string, sender: Sender): EmailStage | null {
  const text = `${subject}\n${body.slice(0, 6000)}`;
  for (const [stage, rule] of STAGE_RULES) if (rule.test(text)) return stage;
  // an assessment site writing to me is an assessment even when it words it its own way
  return ASSESSMENT_SENDERS.test(sender.domain) ? "oa" : null;
}

// true when an email is plausibly about one of my applications, before any stage is read
export function looksLikeJobMail(subject: string, body: string, sender: Sender): boolean {
  if (NOT_AN_APPLICATION.test(subject)) return false;
  if (ATS_SENDERS.test(sender.domain) || ASSESSMENT_SENDERS.test(sender.domain)) return true;
  return JOB_WORDS.test(`${subject}\n${body.slice(0, 3000)}`);
}

// words around a company's name that are not the name
const NAME_NOISE = /\b(university|campus|early careers?|emerging talent|talent acquisition|talent|recruiting|recruitment|recruiter|careers?|hiring team|hiring|team|jobs|hr|people ops|notifications?|no-?reply|do not reply|via \w+|workday|greenhouse|lever|ashby|smartrecruiters|icims)\b/gi;

// tidies a name pulled from an email: no trailing punctuation, no "the", no greeting bits
function tidyName(name: string): string | null {
  const cleaned = name
    .replace(NAME_NOISE, " ")
    .replace(/[|:–—-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(the|at|from|with|via)\s+/i, "")
    .replace(/[.,!:;\s]+$/, "")
    .trim();
  return cleaned.length >= 2 && cleaned.length <= 60 ? cleaned : null;
}

// which company the email is from: named in the subject, then the sender's name, then the sender's own site
export function readCompany(subject: string, sender: Sender): string | null {
  // "applying to Acme", "your application to Acme", "interview with Acme", "update from Acme", "Acme | Software Intern"
  const named = /\b(?:to|at|with|from)\s+([A-Z0-9][\w&.'-]*(?:\s+[A-Z0-9][\w&.'-]*){0,3})/.exec(subject)?.[1];
  const fromSubject = named ? tidyName(named.replace(/\s+(for|regarding|about)\b.*$/i, "")) : null;
  if (fromSubject && !/^(your|our|the|a|an|this|next|application|interview|software)$/i.test(fromSubject)) return fromSubject;

  const fromName = sender.name ? tidyName(sender.name) : null;
  if (fromName && !ATS_SENDERS.test(`${fromName.toLowerCase().replace(/\s+/g, "")}.com`)) return fromName;

  // a company's own address, like recruiting@acme.com, names it by its site
  if (sender.domain && !ATS_SENDERS.test(sender.domain) && !ASSESSMENT_SENDERS.test(sender.domain) && !PERSONAL_MAIL.test(sender.domain)) {
    const labels = sender.domain.split(".");
    const site = labels.length >= 2 ? labels[labels.length - 2] : labels[0];
    if (site && site.length >= 2) return site.charAt(0).toUpperCase() + site.slice(1);
  }
  return null;
}

// which role the email is about, when it says
export function readTitle(subject: string, body: string): string | null {
  const text = `${subject}\n${body.slice(0, 3000)}`;
  // "for the Software Engineer Intern position", or "your interest in the Intern - Software Engineer position"
  const forThe = /\b(?:for|in|to) (?:the |our |a |an )?([A-Z][\w/&,+()' -]{2,80}?)\s+(?:position|role|opening|job|req)\b/.exec(text)?.[1];
  if (forThe) return forThe.trim();
  // a piece of the subject that reads like a role, like "Acme | Software Engineer Intern - Summer 2027"
  for (const part of subject.split(/\s[|–—:-]\s|\s-\s/)) {
    const role = part.replace(/^(re|fwd?):\s*/i, "").trim();
    if (/\b(intern(ship)?|engineer(ing)?|developer|scientist|analyst|co-?op|researcher)\b/i.test(role) && role.length <= 90 && !/thank|application|interview|update|invitation/i.test(role)) return role;
  }
  return null;
}

// the time zones emails write out, mapped to a real zone. pacific is the default, it's where i am
const ZONES: Record<string, string> = { pt: "America/Los_Angeles", pst: "America/Los_Angeles", pdt: "America/Los_Angeles", pacific: "America/Los_Angeles", et: "America/New_York", est: "America/New_York", edt: "America/New_York", eastern: "America/New_York", ct: "America/Chicago", cst: "America/Chicago", cdt: "America/Chicago", central: "America/Chicago", mt: "America/Denver", mst: "America/Denver", mdt: "America/Denver", mountain: "America/Denver", utc: "UTC", gmt: "UTC" };
const HOME_ZONE = "America/Los_Angeles";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_WORD = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";

// how far a zone is ahead of utc at a moment, in ms
function zoneOffset(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - at;
}

// a wall clock time in a zone, as a real moment
export function inZone(year: number, month: number, day: number, hour: number, minute: number, zone = HOME_ZONE): Date {
  const guess = Date.UTC(year, month, day, hour, minute);
  return new Date(guess - zoneOffset(guess, zone));
}

// the year a date without one most likely means: this year, or next year when that day is months behind us,
// like "January 5" written in december. a day only just gone by stays this year, it's a past date the email mentions
function likelyYear(month: number, day: number, received: Date): number {
  const year = received.getUTCFullYear();
  return Date.UTC(year, month, day) < received.getTime() - 60 * 86_400_000 ? year + 1 : year;
}

// an online assessment's due date: "within 5 days", "in 72 hours", "by December 10", "due 12/10". the end of that day, pacific
export function readDueDate(text: string, received: Date): Date | null {
  const body = text.slice(0, 8000);
  // counted from when the email came in
  const relative = /\b(?:within|in|next|expires? in|have|has)\s+(\d{1,3})\s+(day|hour|business day)s?\b/i.exec(body) ?? /\b(\d{1,3})\s+(day|hour)s?\s+to\s+complete\b/i.exec(body);
  if (relative?.[1] && relative[2]) {
    const amount = Number(relative[1]);
    const unit = relative[2].toLowerCase();
    if (amount > 0 && amount <= (unit === "hour" ? 720 : 60)) return new Date(received.getTime() + amount * (unit === "hour" ? 3_600_000 : 86_400_000));
  }
  const lead = "(?:by|before|due(?: date)?(?: on| by)?|deadline(?: is)?|expires?(?: on)?|no later than|until|closes?(?: on)?)[:\\s]+(?:[a-z]+day,?\\s+)?";
  // a written month
  const written = new RegExp(`\\b${lead}${MONTH_WORD}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, "i").exec(body);
  if (written?.[1] && written[2]) {
    const month = MONTHS.indexOf(written[1].slice(0, 3).toLowerCase());
    const day = Number(written[2]);
    const year = written[3] ? Number(written[3]) : likelyYear(month, day, received);
    if (month >= 0 && day >= 1 && day <= 31) return inZone(year, month, day, 23, 59);
  }
  // numbers, like 12/10 or 12/10/2026
  const numeric = new RegExp(`\\b${lead}(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?\\b`, "i").exec(body);
  if (numeric?.[1] && numeric[2]) {
    const month = Number(numeric[1]) - 1;
    const day = Number(numeric[2]);
    const rawYear = numeric[3] ? Number(numeric[3]) : null;
    const year = rawYear === null ? likelyYear(month, day, received) : rawYear < 100 ? 2000 + rawYear : rawYear;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) return inZone(year, month, day, 23, 59);
  }
  return null;
}

// an interview's exact time, only when the email spells out the day and the clock time, like
// "Tuesday, December 8 at 2:00 PM PT" or "12/8 at 10am ET". a link to pick a time gives nothing
export function readInterviewTime(text: string, received: Date): Date | null {
  const body = text.slice(0, 8000);
  const clock = "(?:,|\\s)+(?:at\\s+|from\\s+|@\\s*)?(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)\\s*(?:\\(?\\s*([a-z]{2,8})\\b)?";
  const written = new RegExp(`\\b(?:[a-z]+day,?\\s+)?${MONTH_WORD}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?${clock}`, "i").exec(body);
  const numeric = written ? null : new RegExp(`\\b(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?${clock}`, "i").exec(body);
  const found = written ?? numeric;
  if (!found?.[1] || !found[2] || !found[4] || !found[6]) return null;

  const month = written ? MONTHS.indexOf(found[1].slice(0, 3).toLowerCase()) : Number(found[1]) - 1;
  const day = Number(found[2]);
  const rawYear = found[3] ? Number(found[3]) : null;
  const year = rawYear === null ? likelyYear(month, day, received) : rawYear < 100 ? 2000 + rawYear : rawYear;
  let hour = Number(found[4]) % 12;
  if (/^p/i.test(found[6])) hour += 12;
  const minute = found[5] ? Number(found[5]) : 0;
  const zone = ZONES[(found[7] ?? "").toLowerCase()] ?? HOME_ZONE;
  if (month < 0 || month > 11 || day < 1 || day > 31 || minute > 59) return null;
  const at = inZone(year, month, day, hour, minute, zone);
  // a time before the email came in is a past one it mentions, not the interview
  return at.getTime() > received.getTime() ? at : null;
}

// everything the rules can tell from one email
export function readEmail(email: IncomingEmail): EmailRead & { sender: Sender } {
  const sender = readSender(email.from);
  const isJob = looksLikeJobMail(email.subject, email.body, sender);
  const stage = isJob ? readStage(email.subject, email.body, sender) : null;
  const text = `${email.subject}\n${email.body}`;
  return {
    sender,
    isJob,
    stage,
    company: isJob ? readCompany(email.subject, sender) : null,
    title: isJob ? readTitle(email.subject, email.body) : null,
    dueAt: stage === "oa" ? readDueDate(text, email.receivedAt) : null,
    interviewAt: stage === "interview" ? readInterviewTime(text, email.receivedAt) : null,
  };
}

// the site an address really belongs to, like rivian.com for careers.rivian.com. a short second label before a two letter
// country ending, like co.uk or com.au, counts as part of the ending
export function baseDomain(domain: string): string {
  const labels = domain.toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const last = labels[labels.length - 1] ?? "";
  const second = labels[labels.length - 2] ?? "";
  const keep = last.length === 2 && /^(co|com|ac|org|net|gov|edu)$/.test(second) ? 3 : 2;
  return labels.slice(-keep).join(".");
}

// true when the sender is an applicant tracking system or an assessment site, the places real application mail comes from
export function knownJobSender(domain: string): boolean {
  return Boolean(domain) && (ATS_SENDERS.test(domain) || ASSESSMENT_SENDERS.test(domain));
}

// true when the sender's own site looks like the company's name, like recruiting@rivian.com for Rivian or shield.ai for Shield AI
export function senderMatchesCompany(domain: string, company: string | null | undefined): boolean {
  if (!domain || PERSONAL_MAIL.test(domain)) return false;
  const key = companyKey(company);
  if (!key) return false;
  const compact = key.replace(/ /g, "");
  const first = key.split(" ")[0] ?? "";
  const base = baseDomain(domain);
  const site = base.split(".")[0] ?? "";
  // the whole name, the whole name with its ending (shield.ai), or a long enough first word (intuitive for Intuitive Surgical)
  return site === compact || base.replace(/\./g, "") === compact || (first.length >= 4 && site === first);
}

// true when the sender's site is the same site as the card's posting link, like jobs@acme.com for careers.acme.com
export function senderMatchesUrl(domain: string, url: string | null | undefined): boolean {
  if (!domain || !url || PERSONAL_MAIL.test(domain)) return false;
  try {
    return baseDomain(new URL(url).hostname) === baseDomain(domain);
  } catch {
    return false;
  }
}

// true when an email from this sender may move or make a card on its own: a known job system, or the card's own company
// or posting site. anything else waits in review, since anyone can write "your application to stripe" in an email
export function trustedSender(domain: string, card: { company: string | null; url: string | null } | null, company: string | null): boolean {
  if (knownJobSender(domain)) return true;
  if (card) return senderMatchesCompany(domain, card.company) || senderMatchesUrl(domain, card.url);
  return senderMatchesCompany(domain, company);
}

// a tracker card as the matcher needs it
export type MatchCard = { id: string; title: string; company: string | null; url: string | null; status: JobStatus; updatedAt: Date };

// company words that do not tell two companies apart
const COMPANY_TAIL = /\b(inc|incorporated|llc|ltd|corp|corporation|co|company|group|holdings|technologies|technology|labs?|systems|industries|plc|gmbh)\b/g;

// a company's name boiled down for comparing, so "Anduril Industries, Inc." and "anduril" agree
export function companyKey(name: string | null | undefined): string {
  return plain(name).replace(COMPANY_TAIL, " ").replace(/\s+/g, " ").trim();
}

// true when two company names are the same company
function sameCompany(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `) || a.replace(/ /g, "") === b.replace(/ /g, "");
}

// how much of the email's role a card's title shares, 0 to 1
function titleOverlap(cardTitle: string, title: string): number {
  const words = plain(title).split(" ").filter((word) => word.length > 2);
  if (words.length === 0) return 0;
  const card = new Set(plain(cardTitle).split(" "));
  return words.filter((word) => card.has(word)).length / words.length;
}

// which card an email is about. sure when only one card fits; otherwise the likeliest one is kept as a guess for review
export function matchCard(read: { company: string | null; title: string | null }, cards: MatchCard[]): { card: MatchCard | null; sure: boolean; candidates: number } {
  const company = companyKey(read.company);
  if (!company) return { card: null, sure: false, candidates: 0 };
  const atCompany = cards.filter((card) => sameCompany(companyKey(card.company), company));
  if (atCompany.length === 0) return { card: null, sure: false, candidates: 0 };

  // with a role named, the card whose title shares most of it
  if (read.title) {
    const scored = atCompany.map((card) => ({ card, overlap: titleOverlap(card.title, read.title as string) })).sort((a, b) => b.overlap - a.overlap);
    const [best, next] = scored;
    if (best && best.overlap >= 0.6 && (!next || next.overlap < best.overlap)) return { card: best.card, sure: true, candidates: atCompany.length };
    // one card there, but the email names a different role: probably a new posting, so ask
    if (best) return { card: best.card, sure: false, candidates: atCompany.length };
  }
  // no role named: one card there is clear, several are not and the most recently touched is the guess
  const latest = [...atCompany].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0] ?? null;
  return { card: latest, sure: atCompany.length === 1, candidates: atCompany.length };
}
