import { describe, expect, it, vi } from "vitest";
import { fromAge, inUs, isTargetRole, offSeason, parseSpeedyTable, parseVanshListings, resolveShortLinks, usPlace } from "./internship-trackers";

// a listing shaped like the ones in vanshb03's listings.json
const listing = (extra: Record<string, unknown>) => ({
  id: "a1",
  company_name: "Acme Robotics",
  title: "Software Engineer Intern",
  locations: ["San Diego, CA"],
  url: "https://go.vansh.nyc/1A",
  active: true,
  is_visible: true,
  season: "Summer",
  date_posted: 1796411281,
  ...extra,
});

// a cut down speedyapply readme: two tables between their markers, and a stray table outside them
const README = `# 2027 Software Engineering Internship & New Grad Positions

| Company | Position | Location | Posting | Age |
|---|---|---|---|---|
| <a href="https://x.com"><strong>Outside</strong></a> | Software Engineer Intern | Austin, TX | <a href="https://outside.example/1"><img alt="Apply"/></a> | 1d |

<!-- TABLE_FAANG_START -->
| Company | Position | Location | Salary | Posting | Age |
|---|---|---|---|---|---|
| <a href="https://www.nvidia.com"><strong>NVIDIA</strong></a> | Compiler Software Engineering Intern - Summer 2027 | Redmond, WA | $62/hr | <a href="https://nvidia.wd5.myworkdayjobs.com/job/1"><img src="https://i.imgur.com/a.png" alt="Apply" width="70"/></a> | 8d |
| <a href="https://www.nvidia.com"><strong>NVIDIA</strong></a> | Developer Relationship Management Intern | Santa Clara, CA | $62/hr | <a href="https://nvidia.wd5.myworkdayjobs.com/job/2"><img alt="Apply"/></a> | 3d |
<!-- TABLE_FAANG_END -->

<!-- TABLE_START -->
| Company | Position | Location | Posting | Age |
|---|---|---|---|---|
| <a href="https://rivian.com"><strong>Rivian</strong></a> | Embedded Software Intern | Irvine, CA +1 | <a href="https://jobs.ashbyhq.com/rivian/2"><img alt="Apply"/></a> | 2w |
| <a href="https://acme.com"><strong>Acme</strong></a> | Machine Learning Intern | Toronto, ON | <a href="https://jobs.lever.co/acme/3"><img alt="Apply"/></a> | 1d |
| <a href="https://bad.com"><strong>Bad</strong></a> | Software Engineer Intern | Remote | <a href="javascript:alert(1)"><img alt="Apply"/></a> | 1d |
| <a href="https://fall.com"><strong>Falls</strong></a> | Software Engineer Intern - 2027 Fall | New York, NY | <a href="https://fall.example/4"><img alt="Apply"/></a> | 1d |
<!-- TABLE_END -->
`;

describe("which internships we keep", () => {
  it("keeps software, ml, ai, vision and robotics roles and drops the rest", () => {
    for (const title of ["Software Engineer Intern", "SWE Intern", "Machine Learning Intern", "AI/ML Engineer Intern", "Computer Vision Intern", "Perception Intern", "Robotics Software Intern", "Firmware Intern", "Embedded Systems Intern", "Data Science Intern, Machine Learning"]) expect(isTargetRole(title), title).toBe(true);
    for (const title of ["Marketing Intern", "Data Analyst Intern", "Data Science Intern", "AI Sales Intern", "Developer Relations Intern", "Technical Writer Intern - Developer Experience", "Finance Intern"]) expect(isTargetRole(title), title).toBe(false);
  });

  it("drops off season terms but keeps summer", () => {
    expect(offSeason("Software Engineer Intern - 2027 Fall")).toBe(true);
    expect(offSeason("Software Engineer Co-op, Spring 2027")).toBe(true);
    expect(offSeason("Software Engineer Intern, Spring/Summer 2027")).toBe(false);
    expect(offSeason("Software Engineer Intern")).toBe(false);
  });

  it("keeps us places and remote, and drops places abroad", () => {
    expect(usPlace("Austin, TX")).toBe(true);
    expect(usPlace("Remote")).toBe(true);
    expect(usPlace("United States")).toBe(true);
    expect(usPlace("Seattle, Washington")).toBe(true);
    expect(usPlace("Toronto, ON")).toBe(false);
    expect(usPlace("London, UK")).toBe(false);
    expect(usPlace("Remote, Canada")).toBe(false);
    expect(inUs(["Toronto, ON", "New York, NY"])).toBe(true);
    expect(inUs([])).toBe(false);
  });
});

describe("vanshb03's listings.json", () => {
  it("keeps open summer listings in the us and reads their date", () => {
    const [kept, ...rest] = parseVanshListings([listing({})]);
    expect(rest).toHaveLength(0);
    expect(kept).toEqual({ key: "a1", title: "Software Engineer Intern", company: "Acme Robotics", location: "San Diego, CA", url: "https://go.vansh.nyc/1A", postedAt: new Date(1796411281 * 1000).toISOString() });
  });

  it("drops closed, hidden, off season, unwanted and foreign listings", () => {
    const dropped = [listing({ active: false }), listing({ is_visible: false }), listing({ season: "Fall" }), listing({ title: "Marketing Intern" }), listing({ locations: ["London, UK"] }), listing({ url: "javascript:alert(1)" })];
    expect(parseVanshListings(dropped)).toEqual([]);
  });

  it("keeps spring/summer and copes with a file that is not a list", () => {
    expect(parseVanshListings([listing({ season: "Spring/Summer" })])).toHaveLength(1);
    expect(parseVanshListings({ jobs: [] })).toEqual([]);
    expect(parseVanshListings(null)).toEqual([]);
  });
});

describe("speedyapply's readme tables", () => {
  const NOW = Date.parse("2026-12-04T12:00:00Z");

  it("reads rows only between the markers, with the apply link and a date from the age", () => {
    const rows = parseSpeedyTable(README, NOW);
    expect(rows.map((row) => `${row.company}|${row.title}`)).toEqual(["NVIDIA|Compiler Software Engineering Intern - Summer 2027", "Rivian|Embedded Software Intern"]);
    expect(rows[0]).toMatchObject({ location: "Redmond, WA", url: "https://nvidia.wd5.myworkdayjobs.com/job/1", postedAt: "2026-11-26T12:00:00.000Z" });
    // two weeks back
    expect(rows[1]?.postedAt).toBe("2026-11-20T12:00:00.000Z");
    // the same row always gets the same key
    expect(parseSpeedyTable(README, NOW)[0]?.key).toBe(rows[0]?.key);
  });

  it("reads nothing rather than something wrong when the markers are gone", () => {
    expect(parseSpeedyTable(README.replace(/<!--[^>]*-->/g, ""), NOW)).toEqual([]);
  });

  it("turns ages into dates", () => {
    expect(fromAge("3d", NOW)).toBe("2026-12-01T12:00:00.000Z");
    expect(fromAge("1mo", NOW)).toBe("2026-11-04T12:00:00.000Z");
    expect(fromAge("soon", NOW)).toBeNull();
  });
});

describe("following short links", () => {
  // a stand in for the short link site: answers with a redirect, or a broken one, or not at all
  const fakeFetch = vi.fn(async (url: string | URL | Request) => {
    const address = String(url);
    if (address.endsWith("/down")) throw new Error("offline");
    const target = address.endsWith("/bad") ? "javascript:alert(1)" : address.endsWith("/loop") ? "https://go.vansh.nyc/again" : `https://boards.greenhouse.io/acme/jobs/${address.slice(-2)}`;
    return new Response(null, { status: 302, headers: { location: target } });
  }) as unknown as typeof fetch;

  it("keeps only real https postings, skips known ones and stops at the cap", async () => {
    const known = { "https://go.vansh.nyc/k1": "https://jobs.lever.co/acme/1" };
    const urls = ["https://go.vansh.nyc/k1", "https://go.vansh.nyc/a1", "https://go.vansh.nyc/bad", "https://go.vansh.nyc/loop", "https://go.vansh.nyc/down", "https://jobs.example.com/not-short"];
    const found = await resolveShortLinks(urls, known, 40, fakeFetch);
    expect(found).toEqual({ ...known, "https://go.vansh.nyc/a1": "https://boards.greenhouse.io/acme/jobs/a1" });
    // the known one and the plain link were never asked for
    expect(vi.mocked(fakeFetch).mock.calls.map(([url]) => String(url))).not.toContain("https://go.vansh.nyc/k1");

    vi.mocked(fakeFetch).mockClear();
    const many = Array.from({ length: 60 }, (_, index) => `https://go.vansh.nyc/${String(index).padStart(2, "0")}`);
    expect(Object.keys(await resolveShortLinks(many, {}, 40, fakeFetch))).toHaveLength(40);
    expect(fakeFetch).toHaveBeenCalledTimes(40);
  });
});
