# ResumeFit

**Live app:** https://resumefit-three.vercel.app (the [sample scan](https://resumefit-three.vercel.app/scans/sample) opens without an account)

A free tool for matching a resume to a job description and tracking applications. I built it for me and my friends, so there are no paywalls, credits or locked features.

## What it does

- **Scans**: upload a PDF or DOCX, paste text or pick a saved resume, add a job description and get a match report.
- **Match report**: a match rate out of 100, with searchability, hard skills, soft skills, recruiter tips and formatting each broken down into pass or fail findings. The job description is shown with found and missing skills marked up. Add your own skills, edit and rescan, and see how the score moved.
- **Optimize**: line by line rewrite suggestions you accept or reject, with the match rate updating as you go. Anything that would add a skill your resume does not mention has to be confirmed first.
- **Cover letters, thank-you notes and interview practice**: drafts built only from what is in your resume, and feedback on practice answers.
- **Application tracker**: a drag and drop board from Saved through Applied, OA (online assessment) and Interview to Offer, with notes, interviews, a cover letter and the resume used for each job. Paste the link to a posting and the title, company and description fill themselves in. The dashboard shows the same board.
- **Resume builder and manager**: eight single column templates, a step by step editor with a live preview, PDF and Word export, and every version kept in one place. The builder reopens the resume you were working on, and suggests skills from a job title.
- **LinkedIn Optimizer**: scores your profile against the jobs you want and lists the keywords it is missing. The extension can read your own profile page into it, or you can upload LinkedIn's PDF of your profile.
- **Find Jobs**: open roles from the public job boards of about 170 companies, the Summer 2027 internship lists students keep on GitHub, and a wider job site that covers fields like healthcare, logistics and finance. Pick a resume and every job gets an estimated fit, worked out from its title, level and the skills it names. It is an estimate, not a scan score, and is labelled that way. An admin can switch it off.
- **Dashboard API**: a personal key from Settings lets your own dashboard read your tracker, new internship postings with their fit and best resume, and run match scores, from its server. See [API for a personal dashboard](#api-for-a-personal-dashboard).
- **Email intake**: a second personal key lets your own mail script send job emails in. A clear confirmation, assessment, interview, offer or rejection moves the right tracker card forward, or adds a card for a company you had none for, and picks up an assessment's due date or an interview's exact time. Anything unclear waits in a review list your dashboard can file or dismiss. See [Email intake](#email-intake).
- **Chrome extension**: scan the job posting you are on against your resume and see the match rate and missing skills without leaving the page, or save it to your tracker.
- **Auto Apply**: on an application form the extension fills in your saved answers, attaches your resume and cover letter and drafts the written questions, then stops for you to check it and press Submit. Sending is a setting in the application profile that starts switched off: switched on, the extension presses Submit on Greenhouse, Lever and Ashby forms and can work through every saved job on the tracker, up to a daily number you set. Every run is kept on the tracker card and on the Auto Apply page.

The match score is worked out by plain code, so it works with nothing set up. When an AI key is set up, a scan also asks a model to read the job description (never the resume) for the skills it names, which can add skills to the list. That read is saved, so the same posting is scored the same way every time after. The writing features run on free tiers only (Google Gemini, then Groq, then Cloudflare Workers AI) and the app keeps working when they are off or busy.

## Layout

```
apps/web              Next.js app (App Router, Tailwind)
apps/extension        Chrome extension (Manifest V3, side panel)
packages/scoring      match rate engine, plain TypeScript, runs in the browser and on the server
packages/skills-data  skill lists and alias maps
packages/shared       types and zod schemas shared across the app
e2e                   browser tests
```

## Run it on your own computer

You need Node 22+ and pnpm 10. No accounts or keys are needed.

```bash
corepack enable pnpm
pnpm install
pnpm dev
```

Open http://localhost:3000. Without a `DATABASE_URL` the app keeps a local database and your uploads in `apps/web/.data`, and there is no sign in. To start with some demo data, run `pnpm seed` once.

To try the writing features locally, get a free Gemini key from [Google AI Studio](https://aistudio.google.com/apikey) and paste it into the key box in Settings. No card is needed.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | run the web app locally |
| `pnpm build` | production build of the web app |
| `pnpm build:extension` | build the Chrome extension into `apps/extension/dist`, and refresh the zip people download from the app |
| `pnpm typecheck` | type check every package |
| `pnpm lint` | lint the web app |
| `pnpm test` | run unit tests |
| `pnpm test:e2e` | build the app and the extension and click through them in a real browser (run `pnpm exec playwright install chromium` once first) |
| `pnpm seed` | add demo data to the local database |
| `pnpm --filter web repair` | list stored data that older versions got wrong: scans on the wrong tracker card, unlinked tailored resumes, resumes and reports read by the old parser. It only reads unless you add `--apply`. Put `DATABASE_URL="..."` in front to check a hosted database |
| `pnpm db:generate` | create a migration from the schema |
| `pnpm db:migrate` | apply migrations to the database in `DATABASE_URL` (production deploys on Vercel do this by themselves) |
| `pnpm build:skills` | rebuild the skills list from O*NET |

## Put it online (all free)

You need a GitHub account (the code is already there), a Supabase account and a Vercel account. None of them ask for a card.

### 1. Supabase: database, sign in and file storage

1. Create a project at [supabase.com](https://supabase.com). Pick a strong database password and save it somewhere.
2. **Database**: under Connect, copy the **Transaction pooler** connection string and put your password into it. This is `DATABASE_URL`.
3. **Create the tables**: on your computer, run this once from the project folder, with your own string in place of the dots:
   ```bash
   DATABASE_URL="postgresql://..." pnpm db:migrate
   ```
   After that you don't need to run it again for the live site: every production deploy on Vercel runs `apps/web/scripts/migrate-deploy.mts` before building, which applies any new migrations with the same database address the app uses. If a migration fails, the build fails and the last working version keeps serving. Local builds and preview deploys skip it.
4. **Keys**: under Project Settings, API, copy the project URL (`NEXT_PUBLIC_SUPABASE_URL`), the anon public key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`) and the service role key (`SUPABASE_SERVICE_ROLE_KEY`). The service role key is a secret. It only ever goes into Vercel.
5. **Storage**: under Storage, create a bucket called `resumes` and leave **Public bucket** switched off.
6. **Sign in**: under Authentication, URL Configuration, set the Site URL to your Vercel address (you get it in the next step, so come back here) and add `https://your-app.vercel.app/auth/callback` to the Redirect URLs. Email sign in links work out of the box, but only in the browser that asked for them. To make them work anywhere and add a typed code, open Authentication, Emails and change the Magic Link and Confirm signup templates so the link is `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` and the email also shows `{{ .Token }}`. The built in email sender only sends a few emails an hour, so for real use add your own SMTP under Authentication, Emails, SMTP Settings (Resend's free plan works). Google is optional: turn it on under Authentication, Providers and follow Supabase's steps, then set `GOOGLE_SIGN_IN` to `true` in Vercel. The Google button stays hidden until you do.

The migrations switch on row level security for every table with no policies, which means the public key cannot read anything. Only the app's own database connection can.

### 2. Vercel: hosting

1. At [vercel.com](https://vercel.com), choose Add New, Project, and import the GitHub repository.
2. Set **Root Directory** to `apps/web`. Leave the build settings as they are.
3. Add these environment variables. If you connect the two with the Supabase integration for Vercel (Integrations tab in Supabase), the first four are filled in for you and you only add `ENCRYPTION_KEY`. `NEXT_PUBLIC_APP_URL` can be left out on Vercel, the app uses the project's own address.

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | the pooler string from Supabase |
   | `NEXT_PUBLIC_SUPABASE_URL` | the project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon public key |
   | `SUPABASE_SERVICE_ROLE_KEY` | the service role key |
   | `NEXT_PUBLIC_APP_URL` | your Vercel address, like `https://your-app.vercel.app` |
   | `ENCRYPTION_KEY` | 64 random characters, from `openssl rand -hex 32` |
   | `INVITE_ONLY` | optional. Left out, new people need an invite code. Set it to `false` to let anyone sign up |
   | `GOOGLE_SIGN_IN` | optional. Set it to `true` to show the Google button on the sign in page, once Google is switched on in Supabase |
   | `ADMIN_EMAIL` | optional, your own email. Whoever signs in with it needs no invite code and is always an admin. It is the way back in if the admin account is ever deleted |
   | `CRON_SECRET` | optional, 16 or more random characters. Vercel sends it with its scheduled visits, and with it set nobody else can set off the job refresh. The hourly refresh in `.github/workflows/feed.yml` sends the same value from a repository secret of the same name, so set it in both places or neither. Without it that address answers one visit every ten minutes |
   | `USAJOBS_API_KEY`, `USAJOBS_EMAIL` | optional, a free key from developer.usajobs.gov and the email it was asked for with. Adds United States government openings |
   | `GEMINI_API_KEY` | optional, a free key from Google AI Studio that everyone shares |
   | `GROQ_API_KEY` | optional fallback, free at console.groq.com |
   | `CF_ACCOUNT_ID`, `CF_API_TOKEN` | optional fallback, Cloudflare Workers AI |

4. Deploy. After this, every push to `main` deploys by itself.

   There is no sleeping server to wake up: every page is made fresh for each request, and the first visit after a quiet spell takes about a second. Supabase pauses a free database that has had no activity for a week, so `apps/web/vercel.json` has Vercel visit `/api/health` once a day, which is enough to keep it awake. A second daily visit, to `/api/cron/feed`, refreshes the saved job openings, and `.github/workflows/feed.yml` visits it every hour as well.
5. Go back to Supabase and put the real Vercel address into the Site URL and Redirect URLs.

### 3. First sign in and inviting friends

The first person to sign in becomes the admin and needs no invite code, so sign in yourself first. If you set `ADMIN_EMAIL`, only that address can take the admin spot, so a stranger who finds the site before you do stays a stranger. Then open Settings, follow the link to the admin page and create invite codes. While invites are needed, the sign in form never shows whether an email has an account: with no code it always answers "check your email", and a code that does not work says so to everyone. Copy link gives you a sign in link with the code already filled in.

Keep `ENCRYPTION_KEY` safe and do not change it later. It locks the API keys people save, and a new one would make those unreadable.

### 4. Lock the accounts down

The code can only be as safe as the accounts it runs on. Whoever gets into the Vercel account can read every secret and every stored resume, so do these once:

- Turn on two factor sign in for Vercel, GitHub and Supabase.
- In Supabase, under Authentication: switch off email and password sign up if you only use sign in links, lower the email sending limit, and turn on CAPTCHA (Cloudflare Turnstile is free). The public key is meant to be public, but without these anyone can ask your project to send sign in emails. They still cannot get into the app without an invite.
- In Vercel, under Firewall: turn on Bot Protection. Under Functions, pick the region closest to your Supabase project.
- If the admin page shows a provider that never answers, set `GEMINI_MODEL` or `GROQ_MODEL` to a model your key can use. A model that fails twice in a row is skipped for ten minutes, so the app stays quick in the meantime.

## The Chrome extension

It is not in the Chrome Web Store, so it is loaded by hand. The Chrome Extension page in the app has a download button and the steps, which is all a friend needs:

1. Download `resumefit-extension.zip` from that page and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and pick the unzipped `resumefit-extension` folder.
3. Back on the Chrome Extension page, press **Connect extension**. Paste the code it shows into the extension's side panel.

If you change the extension, run `pnpm build:extension` and commit `apps/web/public/resumefit-extension.zip`, which is the file that button downloads. Only the live app's own address is allowed to hand the extension a connection, and a pasted code only works for that address too. Either way the side panel shows which account it is before anything is saved. If you host your own copy, put its address in `externally_connectable` in `apps/extension/public/manifest.json` and rebuild. The manifest only lists the live app, so the zip people download trusts nothing on your own machine. To work on the extension against `http://localhost:3000`, build with `EXTENSION_DEV=1 pnpm build:extension`, which adds that address (and access to localhost pages) to the built copy only, and do not commit that zip. A pasted code only works for an address the built manifest lists.

Since 0.7.1 the manifest carries a `key`, so the extension has the same id on every machine (`nhdphcemdobhiagipodpmpmgpdpcfkij`) and the app can reach it without anyone typing the id in. Set `NEXT_PUBLIC_EXTENSION_ID` to that id and the extension's endpoints only answer that one extension, instead of any extension that holds a valid connection key. If you host your own copy and want your own id, replace the `key` with your own public key.

What it will and will not do is spelled out on the Chrome Extension page in the app. The short version: it reads job postings so you can scan and save them, and fills in an application form when you press the button. While filling, every click it makes goes through one guard in `apps/extension/src/lib/press.ts`, which refuses Submit, Next and anything else that sends a form or moves it along. Submit is pressed in one other place only, `apps/extension/src/lib/submit.ts`, and only for a person who switched sending on in their application profile. It works on one application at a time, and it stays off LinkedIn and Indeed. An admin can switch Auto Apply off for everyone on the admin page.

## Where the jobs come from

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

## API for a personal dashboard

A dashboard can read your job hunt from its own server with a personal key. Make one in Settings, under Dashboard key. It is shown once, only a hash of it is stored, it works for 180 days (Settings shows the date), and making a new one or pressing Turn off ends the old one. It starts with `rfd_` and is a different key from the extension's: neither one works on the other's addresses. These addresses send no CORS headers at all, since they are meant to be called server to server, for example from a Supabase Edge Function, and never from a browser.

Send the key as `Authorization: Bearer rfd_...`. Every query is checked, and a bad one gets a 400 that says what is wrong.

| Address | What it gives back |
| --- | --- |
| `GET /api/dashboard/tracker?since=2026-12-01T00:00:00Z` | `counts`: cards per column, `oa` included (archived ones left out), and `changes`: every card that moved to another column after `since`, newest first, with its title, company, `from`, `to`, `source` (`manual`, or `email` when the email intake moved it) and `changedAt`, and `deadlines`: up to 10 things still to come on cards that aren't archived, soonest first: interviews (`kind: "interview"` with its `type`) and online assessment due dates (`kind: "oa"`), each with `dueAt` |
| `GET /api/dashboard/postings?since=...&limit=100` | internships posted after `since`, newest posting first, up to `limit` (1 to 200). A job with no date posted is left out. For the speedyapply lists the date is worked out from the age they show, the first time a job is seen. Each has its link, date posted, `firstSeenAt`, `fit` (0 to 100), `fitBasis` (`description`, or `title` when the posting came without one so the fit is rough), `bestResume` (the saved resume that fits it best) and `source` (`greenhouse`, `lever`, `ashby`, `smartrecruiters` or `tracker`) with `trackers`, the GitHub lists that had it |
| `GET /api/dashboard/review` | `items`: up to 50 job emails the [email intake](#email-intake) could not place on its own, newest first, each with `from` (sender name and site), `subject`, a short scrubbed `snippet`, `receivedAt` and `guess`: the likeliest `status`, `jobId`, `title` and `company` |
| `POST /api/dashboard/review/<id>` with `{ "action": "assign", "jobId": "...", "status": "interview" }` or `{ "action": "dismiss" }` | files the email onto that card in that stage (moving it where you said, even backwards, and adding a due date or interview time the email had) or dismisses it. Either way it leaves the list. `{ "ok": true }`, or 404 when the email or the card isn't yours |
| `POST /api/dashboard/score` with `{ "jdText": "...", "title": "...", "company": "...", "url": "https://...", "resumeId": "..." }` | the real match score of the posting against `resumeId`, or against each of your 10 newest resumes when it is left out: `best` with its `matchRate` and up to 8 missing skills, and `all`. Nothing is saved: no scan and no tracker card. `jdText` (50 to 60,000 characters) is the only field it needs |

`since` is a full date and time, no more than 90 days back. The reads allow 30 requests a minute. Scoring allows 20 a minute and 100 a day, counted on its own and apart from the 50 scans a day.

```bash
curl -H "Authorization: Bearer $RESUMEFIT_DASHBOARD_KEY" "https://resumefit-three.vercel.app/api/dashboard/postings?since=2026-12-01T00:00:00Z&limit=20"
```

## Email intake

A mail script you run on your own inbox (I use a Google Apps Script) can send job emails to ResumeFit with a second key from Settings, under Email key. It starts with `rfe_`, works only on this one address, and no other key works there. Like the dashboard key it is shown once, stored as a hash, works for 180 days and is sent with no CORS headers.

`POST /api/email/ingest` with `Authorization: Bearer rfe_...` and `{ "messageId": "...", "from": "Acme Recruiting <jobs@acme.com>", "subject": "...", "body": "...", "receivedAt": "2026-12-04T17:00:00Z", "verified": true }` (body up to 20,000 characters, `verified` optional). The answer is `{ "result": "moved" | "created" | "kept" | "review" | "ignored", "jobId"?, "status"? }`.

- **Not about an application** (job alerts, newsletters, anything without job words or a hiring system as the sender): `ignored`.
- **The stage** comes from plain rules first: a confirmation is Applied, a coding challenge or assessment site is OA, an invite or scheduling is Interview, then Offer and Rejected. A rejection beats the others, since it usually thanks you for applying too. The company comes from the subject, the sender's name or the sender's own site, and the role from the subject or a "for the ... position" line.
- **When the rules can't tell the stage**, a model gets a look, through the same free providers as the writing features (Gemini first). It sees only the sender's site, the subject and the first 1,500 characters, with emails, phone numbers and links scrubbed out first. It is capped at 100 emails a day. Its answer is only ever a guess: the email always goes to the review list with the model's stage, company and role filled in, and with no model it waits there too.
- **Who it is from**: an email only moves or makes a card on its own when the sender is a hiring system or assessment site (Greenhouse, Lever, Ashby, Workday, iCIMS, SmartRecruiters, Jobvite, HackerRank, CodeSignal and others), or the company's own site, or the same site as the card's posting link. Anything else goes to review, since anyone can write "your application to Stripe" in an email. If the mail script checks the sender itself (for example DKIM) it can send `"verified": false` for one that failed, and that email only goes to review. Leaving `verified` out works as before.
- **One card clearly fits**: it moves, but only forward (Applied, OA, Interview, Offer), and a rejection can come from any stage. An email about an earlier step leaves the card where it is (`kept`). Moves are written to the stage history with `source: "email"`.
- **No card at that company**: a new card is made in that stage (`created`), titled with the role when the email names one.
- **Several cards at one company and no role named, an unsure stage or a sender it doesn't trust**: it goes to the review list with the likeliest card and stage picked (`review`).
- **Dates**: an OA's due date ("within 5 days", "by December 10", "due 12/10") becomes a deadline on the card, and an interview time is added to the card's interviews only when the email spells out the day and the clock time.
- **Repeats**: the same `messageId` never acts twice, it gets back what was done the first time.
- **What is kept**: for every email, only its id and what was done with it. For one in review, also the sender's name and site, the subject and a 300 character scrubbed piece of the body, deleted once it is filed or dismissed, or after 30 days.

It allows 60 emails a minute and 400 a day.

## Scoring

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

## Limits and safety

- **Scores on the tracker**: a card shows the score of the newest scan of its own job, or "Not scanned yet". A scan and a card count as the same job only when the titles agree and the company or the link agrees too.
- **Rate limits**, per person per minute: 20 scans, 20 uploads, 20 AI requests, 30 job searches, 15 link imports, 30 saved jobs, 30 downloads, 30 dashboard reads and 20 dashboard scores (with 100 dashboard scores a day), and 60 emails sent to the email intake (with 400 a day). On top of the daily caps per feature, one person can make 150 AI requests a day in total and everyone together 1,200. A request that every provider failed still counts toward those two totals, though not against the feature's own daily uses. Sign in allows 20 tries per connection every 15 minutes and 3 emails per address an hour. One connection can send 30 wrong dashboard, email or extension keys every 15 minutes before those addresses turn it away. The numbers are in `apps/web/lib/rate-limit.ts` and `apps/web/lib/ai/limits.ts`.
- **Uploads**: PDF or DOCX up to 4 MB (Vercel refuses any request over 4.5 MB), told apart by the file's own bytes and not its name. A PDF can have 15 pages, and is read in a side thread that is stopped after 10 seconds or 512 MB, so a file built to take minutes is turned away without slowing anyone else down. A DOCX can hold 1,000 parts, and its text can unpack to 5 MB and 250,000 tags per part, counted while it unpacks.
- **Auto Apply**: the extension fills in one application at a time and never presses Next or Continue. It presses Submit only for a person who switched sending on, only on Greenhouse, Lever and Ashby forms, never with a required answer empty, and never more times in 24 hours than the number they set (25 at most). It does not run on LinkedIn or Indeed. A captcha with a box to tick or a puzzle is never touched and that form is left for the person. A captcha that only scores the visit in the background when the form is sent does not stop it, and if the site answers the press with a puzzle, it stops there. Work authorization, sponsorship, school and self-identification answers, and the copy of the answers used on each application, are locked with `ENCRYPTION_KEY` before they are stored, so the application profile cannot be saved without that key set. The resume and cover letter files it attaches are limited to 20 a minute per person.
- **Content policy**: scripts only run with a code that is new on every request, set in `apps/web/proxy.ts`. This is why pages are not built ahead of time.
- **Job links**: a pasted link is only read over https from a public address, and that is checked again at the moment of connecting and on every redirect. A page is cut off at 2 MB counted after unpacking, and read in single passes so a page built to be slow costs no more than any other.
- **Server logs**: a failed database query is logged with the database's own short reason only, never the query's values, so resume text does not end up in the logs.
- **The admin**: the first person ever to sign in is the admin, and only one person can be. With `ADMIN_EMAIL` set, only that address can be, and only once the sign in provider has confirmed it. If the only admin deletes their account, whoever has been a member longest takes over. If everyone leaves, the next person still needs an invite code, unless they sign in with the `ADMIN_EMAIL` address.
- **Caching**: anything that depends on who is signed in is sent as `private, no-store`.
- **Addresses that point at nothing** answer with a real 404 and the app's own not found page.
- **Ids that are not ids**, like a link someone mangled, get the same not found page instead of an error.
- **Postings that talk to the AI**: a line like "ignore all previous instructions" in a job description is left out of the score and out of everything sent to a model, and the report says so.
- **Quoted text**: resume, posting and form text goes to a model inside triple quotes, and a run of quote marks inside that text is squashed to one, so it cannot close the quotes early and pass for the app's own instructions.
- **Links from job sites** are only kept when they are plain http or https addresses.
- **The daily send number** is counted by the app and by the extension, and the lower count wins, so it holds even if a report to the app goes missing.
- **AI answers** have fancy hyphens, quotes and spaces swapped for plain ones, since some applicant systems cannot read them.

## Privacy, in short

- Every query is scoped to the signed in person. Uploaded files sit in a private bucket.
- Before any text goes to a model provider, the app looks for names, emails, phone numbers, addresses, links and birth dates and swaps them for placeholders, and puts them back afterwards. It is a best effort that works from the usual shapes of these details, and the privacy page says so.
- The admin can see each member's email, name, join date, invite code and scan count, and nothing else of theirs.
- People can download everything they have stored, or delete their account and all of it, from Settings.

The full version is the Privacy Policy at `/privacy`, and the rules are the Terms of Service at `/terms`. Who runs the app, the contact address, the date and the minimum age (16) on both pages come from `apps/web/lib/legal.ts`, so the contact address is a one line change there.

## Security

How the app protects data, and how to report a problem privately, is in [SECURITY.md](SECURITY.md).
