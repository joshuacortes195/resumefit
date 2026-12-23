# Limits, safety and privacy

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

How the app protects data, and how to report a problem privately, is in [SECURITY.md](../SECURITY.md).
