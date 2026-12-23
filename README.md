![A ResumeFit match report: a 62 match rate and a checklist of the skills the job names, found and missing](docs/images/report.png)

# ResumeFit

ResumeFit scores a resume against a job description, lists what is missing or hard for a scanner to read, and tracks the applications that follow. I built it for me and my friends, so it is free, with no paywalls or credits.

**Live app:** https://resumefit-three.vercel.app

**Try it without an account:** [scan a resume](https://resumefit-three.vercel.app/scan), press "Try an example" there, or open the [sample scan](https://resumefit-three.vercel.app/scans/sample). Your scan runs in your browser, so the resume is never uploaded, saved on a server or sent to a model.

## How it works

```mermaid
flowchart LR
  subgraph browser [Your browser]
    guest[Scan without an account] --> worker[Worker: file readers + scorer]
    worker --> report[Match report]
  end
  subgraph server [With an account]
    app[Next.js app] --> scorer[Same file readers + scorer]
    scorer --> db[(Supabase: scans, tracker, files)]
    app --> model[AI model: writing help, extra read of the job post]
  end
  ext[Chrome extension] --> app
```

The match rate is plain TypeScript, so the same input gives the same score every time and it works with no AI key set up.

## What it does

- **Match report**: a score out of 100 with pass or fail findings for skills, searchability, recruiter tips and formatting
- **Rewrites and letters**: line by line suggestions you accept or reject, cover letters and interview practice
- **Tracker**: a drag and drop board from Saved to Offer, with notes, interviews and the resume used for each job
- **Resume builder**: eight single column templates with PDF and Word export
- **Find Jobs**: openings from about 170 public company boards and student internship lists, each with an estimated fit
- **Chrome extension**: scan the posting you are on, save it, or have an application filled in for you to check

Everything past the scan needs an account, and accounts are invite only for now. The full list is in [docs/features.md](docs/features.md).

## Run it

You need Node 22+ and pnpm 10. No accounts or keys are needed.

```bash
corepack enable pnpm
pnpm install
pnpm dev
```

Open http://localhost:3000. Run the checks with `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:e2e`.

## Layout

```
apps/web              Next.js app (App Router, Tailwind)
apps/extension        Chrome extension (Manifest V3, side panel)
packages/scoring      match rate engine, plain TypeScript, runs in the browser and on the server
packages/skills-data  skill lists and alias maps
packages/shared       types and zod schemas shared across the app
e2e                   browser tests
```

## More

| Doc | What is in it |
| --- | --- |
| [Features](docs/features.md) | everything the app does |
| [Setup](docs/setup.md) | running it locally, every script, and putting it online for free |
| [Scoring](docs/scoring.md) | the formula, the rules, the skills data and how the scan without an account works |
| [Limits, safety and privacy](docs/limits.md) | rate limits, file caps, and what is kept and sent |
| [Chrome extension](docs/extension.md) | installing it, building it and what it will not do |
| [Where the jobs come from](docs/jobs.md) | every source and how often it refreshes |
| [Personal keys](docs/api.md) | the dashboard API and the email intake |
| [Security](SECURITY.md) | how data is protected and how to report a problem |

Skills data includes information from the [O*NET 30.0 Database](https://www.onetcenter.org/database.html) by USDOL/ETA, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and modified. The full notice is in [docs/scoring.md](docs/scoring.md#skills-data).
