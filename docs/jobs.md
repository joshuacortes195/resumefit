# Where the jobs come from

Nothing is scraped and no key is needed. Every source is a free public feed meant to be read, and LinkedIn and Indeed are left out on purpose because they do not allow it.

- **Company boards**: 173 companies' public job boards on Greenhouse, Lever, Ashby and SmartRecruiters (the list is in `apps/web/lib/job-boards.ts`). A board is only added after its token answers with open jobs. Up to 120 openings per company are kept, internships and new grad roles first.
- **Summer 2027 internship lists on GitHub** (`apps/web/lib/internship-trackers.ts`):
  - [vanshb03/Summer2027-Internships](https://github.com/vanshb03/Summer2027-Internships), read from its `listings.json`. Its apply links are `go.vansh.nyc` short links, so up to 40 a run are followed to the real posting (only the redirect is read) and remembered.
  - [speedyapply/2027-SWE-College-Jobs](https://github.com/speedyapply/2027-SWE-College-Jobs) and [speedyapply/2027-AI-College-Jobs](https://github.com/speedyapply/2027-AI-College-Jobs), read from the tables in their `README.md`, only between the `TABLE_..._START` and `TABLE_..._END` markers their own script writes. Those lists only give an age like "3d", so the date posted is worked out from it the first time a job is seen and then kept.
  - Only open summer internships in software, ML, AI, computer vision and robotics (with embedded, firmware, autonomy and controls), in the US or remote, are kept. Closed listings are dropped.
  - A list job that is also on a company board is folded into the board's copy, which has the description and skills, and the list's name is added to it. Two jobs count as the same when the titles agree and the company or the link agrees, the same rule the tracker uses.
- **The Muse**'s public job listings, for fields the boards do not cover.

Each company and list is fetched again once its saved copy is 3 hours old. The hourly visit (`.github/workflows/feed.yml` calling `/api/cron/feed`) refreshes whatever is stale, oldest first, within 50 seconds, so a search never waits on another site. Every saved job keeps the time ResumeFit first saw it.

Companies checked and left out (December 2026): General Atomics, Northrop Grumman and Edwards Lifesciences hire through Workday, which has no public feed. Masimo and ResMed are also on Workday. Their SmartRecruiters boards answer, but only with postings from 2016 and 2018. Shield AI's Lever board answers with no jobs, and it is on no other system checked.
