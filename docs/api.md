# Personal keys: dashboard and email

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
