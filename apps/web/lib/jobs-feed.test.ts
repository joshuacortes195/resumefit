import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db";
import { BOARDS } from "./job-boards";
import type { Tracker } from "./internship-trackers";
import { bestResumeFor, dedupeFeed, fitBasis, fitLabel, fitScore, htmlToText, inPlace, profileResume, refreshFeed, sameOpening, searchJobs, stampFirstSeen, trackerJobs, yearsWanted, type FeedJob } from "./jobs-feed";

const SKILLS = [{ name: "SQL" }, { name: "Tableau" }, { name: "Python" }, { name: "React" }, { name: "TypeScript" }, { name: "Excel" }];

// a made up opening
const job = (extra: Partial<FeedJob>): FeedJob => ({ id: "ashby:acme:1", title: "Data Analyst", company: "Acme", domain: "acme.com", location: "Denver, CO", remote: false, url: "https://jobs.example.com/1", postedAt: "2026-10-01T00:00:00Z", skills: [], intern: false, ...extra });

const RESUME = `Sam Rivera
Denver, CO | sam@example.com

Work Experience
Data Analyst, Northwind Health
Jan 2022 - Present
• Built 14 Tableau dashboards with SQL

Skills
SQL, Tableau, Excel
`;

const JOBS = [
  job({ id: "a", title: "Data Analyst", skills: ["SQL", "Tableau", "Excel"], postedAt: "2026-09-01T00:00:00Z" }),
  job({ id: "b", title: "Frontend Engineer", skills: ["React", "TypeScript", "Python"], remote: true, location: "Remote, US", postedAt: "2026-10-05T00:00:00Z" }),
  job({ id: "c", title: "Senior Data Analyst", company: "Northwind", skills: ["SQL", "Tableau", "Python", "React"], location: "Austin, TX", postedAt: "2026-10-07T00:00:00Z" }),
  job({ id: "d", title: "Office Manager", postedAt: null }),
  job({ id: "e", title: "Data Analyst Intern", company: "Globex", skills: ["SQL", "Excel", "Python"], intern: true, postedAt: "2026-10-02T00:00:00Z" }),
];
const ANY = { query: "", location: "", remoteOnly: false, internOnly: false, days: null, sort: "relevance" as const };

describe("htmlToText", () => {
  it("stays quick on text built to be slow to strip", () => {
    for (const hostile of ["<".repeat(1_500_000), "<li ".repeat(400_000), "<script>".repeat(200_000), "<br" + " ".repeat(1_000_000), "&#".repeat(700_000)]) {
      const started = Date.now();
      htmlToText(hostile);
      expect(Date.now() - started, hostile.slice(0, 12)).toBeLessThan(1500);
    }
  });

  it("keeps paragraphs and bullets and drops the tags", () => {
    expect(htmlToText("<h3>Requirements</h3><ul><li>5+ years of SQL</li><li>Tableau &amp; Excel</li></ul><p>Apply&nbsp;today.</p>")).toBe("Requirements\n\n• 5+ years of SQL\n\n• Tableau & Excel\n\nApply today.");
  });

  it("handles html that arrives with its tags escaped", () => {
    expect(htmlToText("&lt;p&gt;We&#39;re hiring a &lt;strong&gt;Data Analyst&lt;/strong&gt;.&lt;/p&gt;")).toBe("We're hiring a Data Analyst.");
  });

  it("never lets a script through", () => {
    expect(htmlToText('<p>Hello</p><script>alert("x")</script><img src=x onerror="alert(1)">')).toBe("Hello");
    expect(htmlToText('<STYLE>p { color: red }</STYLE><p class="a">One</p><br/>Two<br >Three<ul><li class="x">Four</li></ul>')).toBe("One\n\nTwo\nThree\n• Four");
    // a tag that never ends and a script that never closes are left as they are, never run and never slow
    expect(htmlToText("a < b")).toBe("a < b");
    expect(htmlToText("<script>one<p>two</p>")).toBe("onetwo");
    // a numbered character that does not exist is dropped instead of breaking the read
    expect(htmlToText("ok&#99999999;&#x110000;&#65;")).toBe("okA");
  });
});

describe("profileResume", () => {
  const profile = profileResume(RESUME, SKILLS);

  it("reads the skills, job titles and field off a resume", () => {
    expect([...profile.skills].sort()).toEqual(["Excel", "SQL", "Tableau"]);
    expect([...profile.titleWords].sort()).toEqual(["analyst", "data"]);
    expect(profile.fields).toContain("Data and Analytics");
    expect(profile.earlyCareer).toBe(false);
  });

  it("points other kinds of resume at their own fields", () => {
    expect(profileResume("Work Experience\nRegistered Nurse, Lakeside Clinic\n2020 - Present\n• Cared for 12 patients a shift", SKILLS).fields).toContain("Healthcare");
    expect(profileResume("Work Experience\nSupply Chain Analyst, Ironworks\n2021 - Present\n• Cut warehouse inventory by 12%", SKILLS).fields).toContain("Transportation and Logistics");
    expect(profileResume("Education\nB.S. Mechanical Engineering, State University\nExpected graduation 2027\nGPA 3.7", SKILLS).earlyCareer).toBe(true);
  });
});

describe("fitScore", () => {
  const profile = profileResume(RESUME, SKILLS);

  it("is highest when the skills and the title both line up", () => {
    // every skill and the same title, but only three skills to go on
    expect(fitScore(JOBS[0] as FeedJob, profile)).toBe(83);
    // half the skills and a close title
    expect(fitScore(JOBS[2] as FeedJob, profile)).toBe(65);
    expect(fitScore(JOBS[1] as FeedJob, profile)).toBe(0);
  });

  it("goes easy on openings that say little about skills", () => {
    // a matching title alone is a hint, not proof
    expect(fitScore(job({ title: "Data Analyst", skills: ["SQL"] }), profile)).toBe(55);
    expect(fitScore(job({ title: "Office Manager" }), profile)).toBe(0);
  });

  it("turns a score into words", () => {
    expect([fitLabel(82), fitLabel(55), fitLabel(35), fitLabel(10), fitLabel(null)]).toEqual(["Great fit", "Good fit", "Possible fit", null, null]);
  });
});

// a student with one internship behind them
const JUNIOR = `Alex Kim
Pomona, CA | alex@example.com

Education
B.S. Computer Science, State University, Expected 2027

Experience
Software Engineering Intern, Brightside Labs
Jun 2025 - Dec 2025
• Built internal tools in Python and TypeScript with React, used by 40 engineers
• Trained a machine learning model with PyTorch

Skills
Python, TypeScript, React, SQL, PyTorch, Machine Learning, Docker, Git
`;
const TECH = ["Python", "TypeScript", "React", "SQL", "PyTorch", "Machine Learning", "Docker", "Git", "Kubernetes", "Go", "Salesforce", "Contract Law"].map((name) => ({ name }));

describe("fitScore for someone early in their career", () => {
  const junior = profileResume(JUNIOR, TECH);
  // every one of these names skills the resume has, the way postings at an ai company all mention machine learning
  const intern = job({ title: "Software Engineer Intern", intern: true, skills: ["Python", "TypeScript", "React", "SQL", "Git", "Docker", "Kubernetes"] });
  const staff = job({ title: "Staff Software Engineer, Frontend", skills: ["Python", "TypeScript", "React", "SQL", "Git", "Docker", "Kubernetes"] });
  const sales = job({ title: "Senior Account Executive", skills: ["Machine Learning", "Python", "SQL", "Salesforce"] });
  const lawyer = job({ title: "Commercial Counsel", skills: ["Machine Learning", "Python", "SQL"] });
  const fit = (opening: FeedJob) => fitScore(opening, junior);

  it("reads the level and kind of work off the resume", () => {
    expect(junior.years).toBeLessThan(1);
    expect([...junior.kinds]).toEqual(["tech"]);
  });

  it("puts the internship first, the staff role well below it, and unrelated roles at the bottom", () => {
    expect(fit(intern)).toBeGreaterThan(fit(staff));
    expect(fit(staff)).toBeGreaterThan(fit(sales));
    expect(fit(staff)).toBeGreaterThan(fit(lawyer));
    const ranked = searchJobs([lawyer, sales, staff, intern].map((opening, index) => ({ ...opening, id: `j${index}`, company: `Co ${index}` })), ANY, junior);
    expect(ranked.map((result) => result.title).slice(0, 2)).toEqual([intern.title, staff.title]);
    expect([fit(intern), fit(staff), fit(sales), fit(lawyer)]).toEqual([90, 24, 8, 16]);
  });

  it("only calls the role that earns it a great fit, and spreads the rest out", () => {
    expect(fitLabel(fit(intern))).toBe("Great fit");
    expect(fitLabel(fit(staff))).not.toBe("Great fit");
    // matching every skill a sales or legal posting happens to name is not a fit
    expect(fitLabel(fit(sales))).toBeNull();
    expect(fitLabel(fit(lawyer))).toBeNull();
    expect(fit(intern) - fit(lawyer)).toBeGreaterThan(50);
  });

  it("takes more off the higher the title sits above the resume", () => {
    const skills = intern.skills;
    const scores = ["Software Engineer", "Senior Software Engineer", "Engineering Manager", "Staff Software Engineer", "Director of Engineering", "VP of Engineering"].map((title) => fitScore(job({ title, skills }), junior));
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scores[0]).toBeGreaterThan((scores[2] ?? 0) * 2);
    expect([yearsWanted("Lead Data Analyst"), yearsWanted("Principal Engineer"), yearsWanted("RVP Forward Deployed Engineering"), yearsWanted("Data Analyst")]).toEqual([5, 9, 12, null]);
  });

  it("does not hold a senior title against someone who has the years", () => {
    const veteran = profileResume(JUNIOR.replace("Jun 2025 - Dec 2025", "Jun 2015 - Dec 2025").replace("Expected 2027", "2015"), TECH);
    expect(fitScore(staff, veteran)).toBeGreaterThanOrEqual(70);
    // and an internship is a step back for them
    expect(fitScore(intern, veteran)).toBeLessThan(fitScore(staff, veteran));
  });
});

describe("searchJobs", () => {
  const profile = profileResume(RESUME, SKILLS);

  it("filters by keyword, place, remote, internships and age", () => {
    expect(searchJobs(JOBS, { ...ANY, query: "data analyst" }, null).map((result) => result.id)).toEqual(["c", "e", "a"]);
    expect(searchJobs(JOBS, { ...ANY, location: "austin" }, null).map((result) => result.id)).toEqual(["c"]);
    expect(searchJobs(JOBS, { ...ANY, remoteOnly: true }, null).map((result) => result.id)).toEqual(["b"]);
    expect(searchJobs(JOBS, { ...ANY, internOnly: true }, null).map((result) => result.id)).toEqual(["e"]);
    expect(searchJobs(JOBS, { ...ANY, days: 100_000 }, null).map((result) => result.id)).not.toContain("d");
  });

  it("puts the best fits first when there is a resume, and the newest first otherwise", () => {
    expect(searchJobs(JOBS, ANY, profile).map((result) => [result.id, result.fit])).toEqual([
      ["a", 83],
      ["c", 65],
      // an internship is a step back for someone with years of work
      ["e", 32],
      ["b", 0],
      ["d", 0],
    ]);
    expect(searchJobs(JOBS, ANY, null).map((result) => result.id)).toEqual(["c", "b", "e", "a", "d"]);
    expect(searchJobs(JOBS, ANY, null)[0]?.fit).toBeNull();
  });

  it("finds a job by the other words people use for it, and falls back to close matches when nothing fits every word", () => {
    const pool = [
      job({ id: "f1", title: "Embedded Software Engineer Intern", company: "Skydio", intern: true }),
      job({ id: "f2", title: "Flight Software Intern", company: "Rocket Lab", intern: true }),
      job({ id: "f3", title: "Firmware Engineer", company: "Zoox" }),
      job({ id: "f4", title: "Account Executive", company: "Ramp" }),
      job({ id: "f5", title: "Software Engineer, Early Career", company: "Nuro", intern: true }),
      job({ id: "f6", title: "Backend Engineer", company: "Linear", skills: ["Embedded C"] }),
    ];
    const ids = (query: string) => searchJobs(pool, { ...ANY, query }, null).map((result) => `${result.id}${result.close ? "~" : ""}`).sort();
    // firmware and embedded are the same job, and a role marked as an internship counts as one whatever its title says
    // an internship that is not about firmware only shares the word intern, which is not enough to be close
    expect(ids("firmware intern")).toEqual(["f1", "f3~", "f6~"]);
    expect(ids("embedded")).toEqual(["f1", "f3", "f6"]);
    expect(ids("frontend developer")).toEqual([]);
    // only the level matching is not a match
    expect(ids("senior engineer zzz")).toEqual([]);
    expect(ids("account")).toEqual(["f4"]);
  });

  it("reads a state either way, and never takes a short word for part of a longer one", () => {
    expect(inPlace("San Mateo, California, United States", "CA")).toBe(true);
    expect(inPlace("Long Beach, CA", "california")).toBe(true);
    expect(inPlace("Vancouver, Canada", "CA")).toBe(false);
    expect(inPlace("Chicago, IL", "ca")).toBe(false);
    expect(inPlace("Portland, OR", "or")).toBe(true);
    expect(inPlace("New York, NY", "york")).toBe(true);
    expect(inPlace("Anywhere", "")).toBe(true);
  });

  it("keeps a list sorted by date to jobs that suit the resume, when enough of them do", () => {
    const suited = Array.from({ length: 12 }, (_, index) => job({ id: `s${index}`, title: `Data Analyst ${index}`, company: `Co ${index}`, skills: ["SQL", "Tableau", "Excel"], postedAt: `2026-09-${String(index + 1).padStart(2, "0")}T00:00:00Z` }));
    const newest = job({ id: "vp", title: "Regional Vice President, Sales", company: "Elsewhere", postedAt: "2026-10-30T00:00:00Z" });
    const byDate = searchJobs([newest, ...suited], { ...ANY, sort: "date" }, profile).map((result) => result.id);
    expect(byDate).not.toContain("vp");
    expect(byDate[0]).toBe("s11");
    // with no resume there is nothing to judge by, so newest is simply newest
    expect(searchJobs([newest, ...suited], { ...ANY, sort: "date" }, null)[0]?.id).toBe("vp");
  });

  it("shows a role once even when it is posted in several cities, and does not let one company fill the page", () => {
    const repeats = ["Austin", "Denver", "Boston"].map((city, index) => job({ id: `r${index}`, title: "Data Analyst", location: city }));
    expect(searchJobs(repeats, ANY, null)).toHaveLength(1);
    const many = Array.from({ length: 20 }, (_, index) => job({ id: `m${index}`, title: `Analyst ${index}` }));
    expect(searchJobs(many, ANY, null)).toHaveLength(6);
  });
});

describe("the company list", () => {
  it("is wide, has no repeats and gives every company a website for its logo", () => {
    expect(BOARDS.length).toBeGreaterThan(140);
    const keys = BOARDS.map((board) => `${board.source}:${board.token}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const board of BOARDS) expect(board.domain).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
  });
});

// a job from an internship list, shaped the way trackerJobs makes them
const listed = (extra: Partial<FeedJob>): FeedJob => job({ id: "tracker:vanshb03:1", domain: "", intern: true, trackers: ["vanshb03/Summer2027-Internships"], ...extra });

describe("folding internship list jobs into the company boards", () => {
  const board = job({ id: "greenhouse:anduril:9", title: "Software Engineer Intern, Summer 2027", company: "Anduril", url: "https://boards.greenhouse.io/anduril/jobs/9", skills: ["C++", "Python", "Linux"], intern: true, firstSeenAt: "2026-12-02T00:00:00Z" });

  it("keeps the board's copy and adds the list's name when company and title match", () => {
    const tracker = listed({ title: "Software Engineer Intern - Summer 2027", company: "anduril", url: "https://go.vansh.nyc/1A", firstSeenAt: "2026-12-01T00:00:00Z" });
    const [only, ...rest] = dedupeFeed([tracker, board]);
    expect(rest).toHaveLength(0);
    expect(only).toMatchObject({ id: board.id, skills: board.skills, trackers: ["vanshb03/Summer2027-Internships"], firstSeenAt: "2026-12-01T00:00:00Z" });
  });

  it("matches on title and the same link when the company is written differently", () => {
    const tracker = listed({ title: "Software Engineer Intern, Summer 2027", company: "Anduril Industries", url: "https://boards.greenhouse.io/anduril/jobs/9/" });
    expect(dedupeFeed([board, tracker])).toHaveLength(1);
  });

  it("never folds the same title at a different company and a different link", () => {
    const other = listed({ title: "Software Engineer Intern, Summer 2027", company: "Shield AI", url: "https://jobs.lever.co/shieldai/1" });
    expect(dedupeFeed([board, other])).toHaveLength(2);
  });

  it("makes one job out of the same listing on two lists, with both names", () => {
    const first = listed({ id: "tracker:vanshb03:1", title: "ML Intern", company: "Acme", url: "https://jobs.example.com/ml" });
    const second = listed({ id: "tracker:speedyapply-ai:abc", title: "ML Intern", company: "Acme", url: "https://jobs.example.com/ml", trackers: ["speedyapply/2027-AI-College-Jobs"] });
    const merged = dedupeFeed([first, second]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.trackers).toEqual(["vanshb03/Summer2027-Internships", "speedyapply/2027-AI-College-Jobs"]);
  });

  it("leaves board jobs alone and does not change the jobs it was given", () => {
    const twins = [board, { ...board, id: "greenhouse:anduril:10", location: "Costa Mesa, CA" }];
    const tracker = listed({ title: board.title, company: "Anduril" });
    expect(dedupeFeed([...twins, tracker])).toHaveLength(2);
    expect(board.trackers).toBeUndefined();
    expect(sameOpening(board, tracker)).toBe(true);
  });
});

describe("when a job was first seen", () => {
  const NOW = "2026-12-04T12:00:00.000Z";

  it("keeps the stamp of a job seen before and stamps a new one now", () => {
    const old = job({ id: "x", firstSeenAt: "2026-11-01T00:00:00Z" });
    const [kept, fresh] = stampFirstSeen([job({ id: "x" }), job({ id: "y" })], [old], NOW);
    expect(kept?.firstSeenAt).toBe("2026-11-01T00:00:00Z");
    expect(fresh?.firstSeenAt).toBe(NOW);
  });

  it("uses the posting date for a source saved for the first time, so day one is not all new", () => {
    const [first] = stampFirstSeen([job({ id: "x", postedAt: "2026-10-01T00:00:00Z" })], [], NOW);
    expect(first?.firstSeenAt).toBe("2026-10-01T00:00:00Z");
    // a job saved before stamps existed counts from its posting date too
    const [older] = stampFirstSeen([job({ id: "x" })], [job({ id: "x", postedAt: "2026-09-09T00:00:00Z" })], NOW);
    expect(older?.firstSeenAt).toBe("2026-09-09T00:00:00Z");
  });
});

describe("internship list jobs", () => {
  const speedy: Tracker = { id: "speedyapply-swe", label: "speedyapply/2027-SWE-College-Jobs", url: "https://example.com/README.md", kind: "markdown" };
  const vansh: Tracker = { id: "vanshb03", label: "vanshb03/Summer2027-Internships", url: "https://example.com/listings.json", kind: "json" };
  const row = { key: "k1", title: "Robotics Software Intern", company: "Acme", location: "Remote", url: "https://go.vansh.nyc/1A", postedAt: "2026-12-01T00:00:00Z" };

  it("are internships with the list's name, a real link once it is known, and a date that does not drift", () => {
    const [made] = trackerJobs(vansh, [row], [], { "https://go.vansh.nyc/1A": "https://jobs.lever.co/acme/1" });
    expect(made).toMatchObject({ id: "tracker:vanshb03:k1", intern: true, remote: true, url: "https://jobs.lever.co/acme/1", trackers: [vansh.label], domain: "" });
    // a speedyapply date is worked out from an age, so the first one we saw is kept
    const before = [job({ id: "tracker:speedyapply-swe:k1", postedAt: "2026-11-20T00:00:00Z" })];
    expect(trackerJobs(speedy, [row], before, {})[0]?.postedAt).toBe("2026-11-20T00:00:00Z");
  });

  it("gives a rough title fit when there is no description", () => {
    expect(fitBasis(job({ skills: [] }))).toBe("title");
    expect(fitBasis(job({ skills: ["SQL", "Python", "Tableau"] }))).toBe("description");
  });
});

describe("refreshing an internship list", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("saves its jobs with first seen stamps and follows its short links", async () => {
    const tracker: Tracker = { id: `test-${Date.now()}`, label: "vanshb03/Summer2027-Internships", url: "https://raw.example.com/listings.json", kind: "json" };
    const listings = [
      { id: "a", company_name: "Acme", title: "Software Engineer Intern", locations: ["Irvine, CA"], url: "https://go.vansh.nyc/a", active: true, season: "Summer", date_posted: 1796411281 },
      { id: "b", company_name: "Acme", title: "Marketing Intern", locations: ["Irvine, CA"], url: "https://go.vansh.nyc/b", active: true, season: "Summer", date_posted: 1796411281 },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => (url.startsWith("https://go.vansh.nyc/") ? new Response(null, { status: 302, headers: { location: "https://jobs.lever.co/acme/a" } }) : Response.json(listings))),
    );
    // the throwaway database is set up first, so its start up does not eat the refresh's time
    const db = await getDb();
    expect(await refreshFeed(20_000, [], [tracker])).toEqual({ refreshed: 1, waiting: 0 });

    const rows = await db.select().from(schema.appSettings);
    const saved = (rows.find((entry) => entry.key === `feed:tracker:${tracker.id}`)?.value as { jobs: FeedJob[] }).jobs;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ title: "Software Engineer Intern", url: "https://jobs.lever.co/acme/a", intern: true, firstSeenAt: new Date(1796411281 * 1000).toISOString() });
    // only the short link of a kept listing is remembered
    expect(rows.find((entry) => entry.key === "tracker-links")?.value).toEqual({ "https://go.vansh.nyc/a": "https://jobs.lever.co/acme/a" });
  });
});

describe("picking the best resume for an opening", () => {
  const engineer = `Alex Kim
Software Engineering Intern, Acme
Jun 2025 - Aug 2025
• Built a React and TypeScript dashboard

Skills
React, TypeScript, Python
`;
  const resumes = [
    { id: "data", name: "Data resume", isBase: true, profile: profileResume(RESUME, SKILLS) },
    { id: "eng", name: "Engineering resume", isBase: false, profile: profileResume(engineer, SKILLS) },
  ];

  it("takes the resume that fits best, and the base one on a tie", () => {
    expect(bestResumeFor(job({ title: "Frontend Engineer Intern", skills: ["React", "TypeScript", "Python"], intern: true }), resumes)?.id).toBe("eng");
    expect(bestResumeFor(job({ title: "Data Analyst", skills: ["SQL", "Tableau", "Excel"] }), resumes)?.id).toBe("data");
    const same = profileResume(RESUME, SKILLS);
    expect(bestResumeFor(job({ title: "Data Analyst", skills: ["SQL"] }), [{ id: "b", name: "B", isBase: false, profile: same }, { id: "a", name: "A", isBase: true, profile: same }])?.id).toBe("a");
    expect(bestResumeFor(job({}), [])).toBeNull();
  });
});
