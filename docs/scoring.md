# Scoring

```
matchRate = round(100 * (
  0.50 * hardSkills +
  0.15 * softSkills +
  0.15 * searchability +
  0.10 * recruiterTips +
  0.10 * formatting
))
```

Skills the job description repeats count more, required skills get a 1.5x boost, and a similar term gets half credit. The weights and every threshold live in `packages/scoring/src/config.ts`. Aim for 75%+.

A few rules keep the skills lists close to how a person reads a posting:

- **Any one of**: a list like "Java, Python, C++, Go, or TypeScript", "one or more of the following" or a list of accepted degree fields is met by any one of its skills. The rest are not counted as missing, and a list with no match yet weighs the same as one skill (`packages/scoring/src/groups.ts`).
- **Word endings**: "Owned" counts for Ownership and "Data Structures and Algorithms" for "algorithm development".
- **Broad phrases**: "cloud infrastructure", "front-end frameworks", "storage systems" and "databases" pass when the resume names a tool under them, like AWS or React.
- **Left out**: posting filler like "general-purpose programming language", culture lines like "bias for action", and the hiring company's own products (`packages/scoring/src/wording.ts`).
- **Soft skills**: one that is only a nice to have, or only shows up in filler like "strong problem-solving skills" or in the company pitch at the top, counts for a quarter.

The hard skills table shows the required skills first, then the preferred ones, each with how many times the resume and the posting say it, like 5/3.

## Skills data

The hard skills list is a hand picked core of about 190 skills with aliases and related terms (`packages/skills-data/src/curated.ts`), plus about 6,500 tools and technologies from the O*NET database (`onet-skills.json`, built by `scripts/build-skills.ts`). Product names that are also everyday words are left out so they do not match ordinary sentences.

This project includes information from the [O*NET 30.0 Database](https://www.onetcenter.org/database.html) by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), used under the [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) license. O*NET® is a trademark of USDOL/ETA. The data has been filtered and reshaped for this project. USDOL/ETA has not approved, endorsed or tested these changes.

## The scan without an account

`/scan` runs the same engine in the browser. The page starts a worker (`apps/web/lib/guest/scan.worker.ts`) that loads the scorer, plus the PDF or DOCX reader when there is a file, switches off its own network access, and only then opens the resume. The checks on the input, the file readers and the report are the ones the signed in scan uses, and tests compare the two reports for pasted text, PDFs and Word files.

- **What leaves the browser**: nothing. `e2e/x-guest-scan.spec.ts` watches every request during a scan, lets only the app's own script files through, and fails on anything else.
- **Limits**: the same as an upload: 4 MB, 15 PDF pages, 60,000 characters each for the resume and the job description, and the same caps on what a DOCX can unpack to. Reading and scoring each get 10 seconds before the worker is stopped, so a file built to hang never freezes the page. A browser gives no way to cap the worker's memory, which the server does for PDFs.
- **Refreshing**: the last scan is kept in that tab's session storage, as text, and scored again when the page opens. Clear removes it, and so does closing the tab.
- **Same score, one exception**: a signed in scan can also ask a model to read the job description, and uses the skills a person added to their own list. A guest scan has neither, so a signed in score can differ when those add a skill.
