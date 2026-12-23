# Setup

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
