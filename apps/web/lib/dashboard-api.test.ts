import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { GET as postingsGet } from "@/app/api/dashboard/postings/route";
import { POST as scorePost } from "@/app/api/dashboard/score/route";
import { GET as trackerGet } from "@/app/api/dashboard/tracker/route";
import { getDb, schema } from "@/db";
import { createDashboardToken, revokeDashboardToken } from "@/lib/data/dashboard-token";
import { createExtensionToken, userForToken } from "@/lib/data/extension";
import { addInterview, createJob, moveJob, updateJob } from "@/lib/data/jobs";
import { saveResume } from "@/lib/data/resumes";
import { scansToday } from "@/lib/data/scans";
import { extUser } from "@/lib/ext-auth";
import { SHIPPED_EXTENSION_ID } from "@/lib/extension-client";
import { forgetFeed, type FeedJob } from "@/lib/jobs-feed";
import { fromAnotherSite } from "@/lib/same-origin";

const BASE = "https://resumefit.test/api/dashboard";
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

// a read or a score request as a dashboard's server sends it: a bearer key and no origin
const read = (path: string, token: string, headers: Record<string, string> = {}) => new Request(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}`, ...headers } });
const score = (token: string, body: unknown) => scorePost(new Request(`${BASE}/score`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }));

const RESUME = `Pat Lee
pat@example.com

Work Experience
Software Engineering Intern, Acme Robotics
Jun 2025 - Aug 2025
• Built ROS nodes in C++ and Python for a robot arm
• Trained a PyTorch model for object detection

Skills
C++, Python, ROS, PyTorch, Linux, Git
`;

const POSTING = `Robotics Software Engineer Intern
We are looking for an intern to build perception and control software for our robots.
Requirements: C++, Python, ROS, Linux. Experience with PyTorch or computer vision is a plus.
You will work with the autonomy team on real hardware and write tests for everything you build.`;

// a person with a resume, a dashboard key and an extension key
async function person() {
  const db = await getDb();
  const id = randomUUID();
  await db.insert(schema.users).values({ id, email: `dash-${id}@example.com` });
  const resume = await saveResume(id, { name: "Robotics", text: RESUME });
  return { id, resume, dashboard: await createDashboardToken(id), extension: await createExtensionToken(id) };
}

describe("the dashboard key", () => {
  it("opens the dashboard reads and nothing of the extension's, and the extension key opens no dashboard read", async () => {
    const pat = await person();
    const since = encodeURIComponent(hoursAgo(1));
    expect((await trackerGet(read(`/tracker?since=${since}`, pat.dashboard))).status).toBe(200);
    // the dashboard key is not an extension key
    expect(await userForToken(pat.dashboard)).toBeNull();
    expect(await extUser(new Request("https://resumefit.test/api/ext/me", { headers: { authorization: `Bearer ${pat.dashboard}` } }))).toBeNull();
    // and the extension key is not a dashboard key
    expect((await trackerGet(read(`/tracker?since=${since}`, pat.extension))).status).toBe(401);
    expect((await trackerGet(read(`/tracker?since=${since}`, "rfd_made-up"))).status).toBe(401);
    expect((await trackerGet(new Request(`${BASE}/tracker?since=${since}`))).status).toBe(401);
  });

  it("never tells a browser it may call, not even the extension's own origin", async () => {
    const pat = await person();
    const answer = await trackerGet(read(`/tracker?since=${encodeURIComponent(hoursAgo(1))}`, pat.dashboard, { origin: `chrome-extension://${SHIPPED_EXTENSION_ID}` }));
    expect(answer.headers.get("access-control-allow-origin")).toBeNull();
    // a server to server post carries no origin and gets through, a post from another site in a browser does not
    expect(fromAnotherSite(new Request(`${BASE}/score`, { method: "POST" }))).toBe(false);
    expect(fromAnotherSite(new Request(`${BASE}/score`, { method: "POST", headers: { origin: "https://evil.example" } }))).toBe(true);
  });

  it("stops working when turned off or replaced", async () => {
    const pat = await person();
    const since = encodeURIComponent(hoursAgo(1));
    const replacement = await createDashboardToken(pat.id);
    expect((await trackerGet(read(`/tracker?since=${since}`, pat.dashboard))).status).toBe(401);
    expect((await trackerGet(read(`/tracker?since=${since}`, replacement))).status).toBe(200);
    await revokeDashboardToken(pat.id);
    expect((await trackerGet(read(`/tracker?since=${since}`, replacement))).status).toBe(401);
    // the extension key was never touched
    expect(await userForToken(pat.extension)).not.toBeNull();
  });
});

describe("the tracker summary", () => {
  it("counts each column and lists only cards that changed column since the moment asked", async () => {
    const pat = await person();
    const one = await createJob(pat.id, { title: "Robotics Intern", company: "Acme" });
    const two = await createJob(pat.id, { title: "ML Intern", company: "Globex" });
    await createJob(pat.id, { title: "Firmware Intern", company: "Initech" });
    const before = hoursAgo(0.01);
    await moveJob(pat.id, one.id, "applied", [one.id], "2026-12-04");
    await updateJob(pat.id, two.id, { status: "interview" });
    // not changes of column: an edit, a reorder inside saved, and a status set to what it already was
    await updateJob(pat.id, two.id, { notes: "called back" });
    await updateJob(pat.id, two.id, { status: "interview" });
    await moveJob(pat.id, one.id, "applied", [one.id], "2026-12-04");

    const body = await (await trackerGet(read(`/tracker?since=${encodeURIComponent(before)}`, pat.dashboard))).json();
    expect(body.counts).toEqual({ saved: 1, applied: 1, oa: 0, interview: 1, offer: 0, rejected: 0 });
    expect(body.changes.map((change: { title: string; from: string; to: string }) => `${change.title}: ${change.from} > ${change.to}`).sort()).toEqual(["ML Intern: saved > interview", "Robotics Intern: saved > applied"]);
    // nothing changed after now
    const later = await (await trackerGet(read(`/tracker?since=${encodeURIComponent(new Date().toISOString())}`, pat.dashboard))).json();
    expect(later.changes).toEqual([]);
  });

  it("lists interviews still to come as deadlines, soonest first, and leaves out past ones and archived cards", async () => {
    const pat = await person();
    const job = await createJob(pat.id, { title: "Robotics Intern", company: "Acme" });
    const shelved = await createJob(pat.id, { title: "ML Intern", company: "Globex" });
    await updateJob(pat.id, shelved.id, { archived: true });
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
    // an interview with just a kind and a time, the rest left blank
    const interview = (type: string, datetime: Date | null) => ({ type, datetime, interviewerName: null, phone: null, email: null, meetingLink: null, description: null });
    const phone = inDays(2);
    await addInterview(pat.id, job.id, interview("Onsite", inDays(5)));
    await addInterview(pat.id, job.id, interview("Phone screen", phone));
    await addInterview(pat.id, job.id, interview("Recruiter call", inDays(-1)));
    await addInterview(pat.id, job.id, interview("Unscheduled", null));
    await addInterview(pat.id, shelved.id, interview("Phone screen", inDays(1)));

    const body = await (await trackerGet(read(`/tracker?since=${encodeURIComponent(hoursAgo(1))}`, pat.dashboard))).json();
    expect(body.deadlines.map((d: { type: string }) => d.type)).toEqual(["Phone screen", "Onsite"]);
    expect(body.deadlines[0]).toEqual({ jobId: job.id, title: "Robotics Intern", company: "Acme", kind: "interview", type: "Phone screen", dueAt: phone.toISOString() });
  });

  it("turns away a missing, malformed, too old or unknown query", async () => {
    const pat = await person();
    for (const query of ["", "?since=yesterday", `?since=${encodeURIComponent(hoursAgo(24 * 100))}`, `?since=${encodeURIComponent(hoursAgo(-48))}`, `?since=${encodeURIComponent(hoursAgo(1))}&extra=1`]) {
      const answer = await trackerGet(read(`/tracker${query}`, pat.dashboard));
      expect(answer.status, query).toBe(400);
    }
  });
});

describe("new postings", () => {
  // a feed with a fresh internship from a list, a fresh one from a board, an old one and a fresh job that is not an internship
  const jobs: FeedJob[] = [
    { id: "tracker:vanshb03:p1", title: "Robotics Software Intern", company: "Acme", domain: "", location: "Irvine, CA", remote: false, url: "https://jobs.lever.co/acme/1", postedAt: hoursAgo(5), skills: ["ROS"], intern: true, trackers: ["vanshb03/Summer2027-Internships"], firstSeenAt: hoursAgo(1) },
    { id: "greenhouse:anduril:2", title: "Software Engineer Intern", company: "Anduril", domain: "anduril.com", location: "Costa Mesa, CA", remote: false, url: "https://boards.greenhouse.io/anduril/jobs/2", postedAt: hoursAgo(3), skills: ["C++", "Python", "Linux", "ROS"], intern: true, firstSeenAt: hoursAgo(2) },
    { id: "greenhouse:anduril:3", title: "Firmware Intern", company: "Anduril", domain: "anduril.com", location: "Costa Mesa, CA", remote: false, url: "https://boards.greenhouse.io/anduril/jobs/3", postedAt: hoursAgo(90), skills: [], intern: true, firstSeenAt: hoursAgo(80) },
    // seen by us just now, but posted before the moment asked for, and one with no date at all
    { id: "greenhouse:anduril:5", title: "Robotics Intern", company: "Anduril", domain: "anduril.com", location: "Costa Mesa, CA", remote: false, url: "https://boards.greenhouse.io/anduril/jobs/5", postedAt: hoursAgo(30), skills: [], intern: true, firstSeenAt: hoursAgo(1) },
    { id: "greenhouse:anduril:6", title: "Autonomy Intern", company: "Anduril", domain: "anduril.com", location: "Costa Mesa, CA", remote: false, url: "https://boards.greenhouse.io/anduril/jobs/6", postedAt: null, skills: [], intern: true, firstSeenAt: hoursAgo(1) },
    { id: "greenhouse:anduril:4", title: "Staff Software Engineer", company: "Anduril", domain: "anduril.com", location: "Costa Mesa, CA", remote: false, url: "https://boards.greenhouse.io/anduril/jobs/4", postedAt: hoursAgo(1), skills: ["C++"], intern: false, firstSeenAt: hoursAgo(1) },
  ];

  beforeEach(async () => {
    const db = await getDb();
    const value = { jobs };
    await db.insert(schema.appSettings).values({ key: "feed:test:dashboard", value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
    forgetFeed();
  });

  it("gives internships posted since then, newest posting first, with fit, the best resume and the source", async () => {
    const pat = await person();
    const answer = await postingsGet(read(`/postings?since=${encodeURIComponent(hoursAgo(24))}`, pat.dashboard));
    expect(answer.status).toBe(200);
    const { postings, total } = await answer.json();
    expect(total).toBe(2);
    expect(postings.map((posting: { id: string }) => posting.id)).toEqual(["greenhouse:anduril:2", "tracker:vanshb03:p1"]);
    expect(postings[1]).toMatchObject({ source: "tracker", trackers: ["vanshb03/Summer2027-Internships"], fitBasis: "title", bestResume: { id: pat.resume.id, name: "Robotics" } });
    expect(postings[0]).toMatchObject({ source: "greenhouse", trackers: [], fitBasis: "description" });
    expect(postings[0].fit).toBeGreaterThan(0);
  });

  it("checks its limit", async () => {
    const pat = await person();
    const since = encodeURIComponent(hoursAgo(24));
    expect((await (await postingsGet(read(`/postings?since=${since}&limit=1`, pat.dashboard))).json()).postings).toHaveLength(1);
    expect((await postingsGet(read(`/postings?since=${since}&limit=0`, pat.dashboard))).status).toBe(400);
    expect((await postingsGet(read(`/postings?since=${since}&limit=500`, pat.dashboard))).status).toBe(400);
  });
});

describe("score only", () => {
  it("runs the real score against the best resume and saves no scan and no tracker card", async () => {
    const pat = await person();
    const other = await saveResume(pat.id, { name: "Retail", text: "Sam Lee\nsam@example.com\n\nWork Experience\nCashier, Corner Shop\nJun 2024 - Present\n• Helped customers\n\nSkills\nCustomer service\n" });
    const db = await getDb();
    const rowsOf = async (table: typeof schema.scans | typeof schema.jobs) => (await db.select({ total: count() }).from(table).where(eq(table.userId, pat.id)))[0]?.total;

    const answer = await score(pat.dashboard, { jdText: POSTING, title: "Robotics Software Engineer Intern", url: "https://jobs.lever.co/acme/1" });
    expect(answer.status).toBe(200);
    const body = await answer.json();
    expect(body.best.resumeId).toBe(pat.resume.id);
    expect(body.best.matchRate).toBeGreaterThan(body.all.find((entry: { resumeId: string }) => entry.resumeId === other.id).matchRate);
    expect(body.all).toHaveLength(2);
    expect(Array.isArray(body.best.missing)).toBe(true);

    // a named resume is scored alone
    const named = await (await score(pat.dashboard, { jdText: POSTING, resumeId: other.id })).json();
    expect(named.all).toEqual([expect.objectContaining({ resumeId: other.id })]);

    expect(await rowsOf(schema.scans)).toBe(0);
    expect(await rowsOf(schema.jobs)).toBe(0);
    expect(await scansToday(pat.id)).toBe(0);
  });

  it("checks what it is sent", async () => {
    const pat = await person();
    expect((await score(pat.dashboard, { jdText: "too short" })).status).toBe(400);
    expect((await score(pat.dashboard, { jdText: POSTING, resumeId: "not-a-uuid" })).status).toBe(400);
    expect((await score(pat.dashboard, { jdText: POSTING, url: "javascript:alert(1)" })).status).toBe(400);
    expect((await score(pat.dashboard, { jdText: POSTING, extra: true })).status).toBe(400);
    expect((await score(pat.dashboard, { jdText: POSTING, resumeId: randomUUID() })).status).toBe(404);
    expect((await score(pat.extension, { jdText: POSTING })).status).toBe(401);
  });

  it("has its own daily number, apart from the 50 scans", async () => {
    const pat = await person();
    const db = await getDb();
    // a day where 100 dashboard scores were already used
    await db.insert(schema.appSettings).values({ key: `rate:${pat.id}:dashboard-score-day`, value: { start: Date.now(), count: 100 } });
    const answer = await score(pat.dashboard, { jdText: POSTING });
    expect(answer.status).toBe(429);
    expect((await answer.json()).error).toContain("100 dashboard scores");
    // the scan count was never touched
    expect(await scansToday(pat.id)).toBe(0);
  });
});
