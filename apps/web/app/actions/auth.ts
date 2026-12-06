"use server";

import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authMode } from "@/lib/auth";
import { emailKnown, inviteProblem, isOwnerEmail, noUsersYet } from "@/lib/data/users";
import { appUrl, publicEnv, serverEnv } from "@/lib/env";
import { inviteErrorCode } from "@/lib/invite";
import { finishSignIn } from "@/lib/finish-sign-in";
import { clientAddress, withinLimit } from "@/lib/rate-limit";
import { supabaseServer } from "@/lib/supabase/server";

// what the sign in form shows after a try
export type SignInState = { error?: string; sent?: string };

// the cookie that carries the invite code from the form to the moment the person comes back signed in
const INVITE_COOKIE = "rf_invite";

// added to an invite problem, since someone who already has an account may have an old code sitting in the box
const MEMBER_HINT = "Already have an account? Clear the invite code box and try again.";

// keeps the invite code for when the person comes back from their email or google
async function rememberInvite(code: string): Promise<void> {
  if (code) (await cookies()).set(INVITE_COOKIE, code, { httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60, path: "/" });
}

// the sign in limits are counted over a quarter of an hour, apart from the emails sent to one address, which are counted per hour
const SIGN_IN_WINDOW_MS = 15 * 60_000;
const SIGN_IN_EMAIL_WINDOW_MS = 60 * 60_000;
const TOO_MANY = "Too many tries. Wait a few minutes and try again.";

// a short name for an email or a connection to count tries under, so the real thing is never written down
const countUnder = (what: string) => createHash("sha256").update(what.trim().toLowerCase()).digest("hex").slice(0, 32);

// true while this connection has sign in tries left. the address comes from the headers the host writes, not ones a visitor can fake
async function connectionWithinLimit(): Promise<boolean> {
  const from = clientAddress(await headers());
  return withinLimit(countUnder(from), "sign-in-ip", undefined, Date.now(), SIGN_IN_WINDOW_MS);
}

// a short wait of no fixed length, so an answer that needed no email takes about as long as one that did
const pause = () => new Promise((done) => setTimeout(done, 300 + Math.random() * 500));

// what the sign in form says when the cloudflare check has not been finished
const CAPTCHA_MISSING = "Wait for the check that you are a person to finish, then try again.";

// the answer to the cloudflare check from the form. undefined when the check is off, empty when it is on but was not done
function captchaAnswer(form: FormData): string | undefined {
  if (!publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return undefined;
  const answer = form.get("captcha");
  return typeof answer === "string" ? answer.trim().slice(0, 4096) : "";
}

// emails a sign in link
export async function signInWithEmail(_previous: SignInState, form: FormData): Promise<SignInState> {
  if (authMode() === "local") return { error: "Sign in is not set up on this copy of the app." };
  const parsed = z.object({ email: z.email("That email does not look right."), invite: z.string().trim().max(60) }).safeParse({ email: form.get("email"), invite: form.get("invite") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your email address." };
  const { email, invite } = parsed.data;
  // with the cloudflare check on, the form has to carry its answer, which the sign in service checks with cloudflare
  const captcha = captchaAnswer(form);
  if (captcha === "") return { error: CAPTCHA_MISSING };
  // one connection only gets so many tries, whoever the email belongs to
  if (!(await connectionWithinLimit())) return { error: TOO_MANY };

  // while invites are needed and no code was typed, the form always answers "check your email", whatever happens behind it.
  // that way it cannot be used to find out who is a member
  const quiet = serverEnv().INVITE_ONLY && !invite && !(await noUsersYet());
  if (serverEnv().INVITE_ONLY && invite && !(await noUsersYet())) {
    // a typed code that does not work says so, to members and new people alike. members are told to leave the box empty
    const problem = await inviteProblem(invite);
    if (problem) return { error: `${problem} ${MEMBER_HINT}` };
  }
  // a link only goes out to someone who is already in
  if (quiet && !(await emailKnown(email)) && !isOwnerEmail(email)) {
    await pause();
    return { sent: email };
  }
  // one address can only be sent 3 links an hour, so nobody can flood someone's inbox or use up the app's email allowance
  if (!(await withinLimit(countUnder(email), "sign-in-email", undefined, Date.now(), SIGN_IN_EMAIL_WINDOW_MS))) return quiet ? { sent: email } : { error: TOO_MANY };
  await rememberInvite(invite);

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: `${appUrl()}/auth/callback`, ...(captcha ? { captchaToken: captcha } : {}) } });
  if (error) {
    console.error(`could not send a sign in email (${error.status ?? "no status"})`);
    if (quiet) return { sent: email };
    return { error: error.status === 429 ? TOO_MANY : "We could not send the email. Try again in a moment." };
  }
  return { sent: email };
}

// signs in with the code from the email, for when the link will not open in the right browser
export async function signInWithCode(_previous: SignInState, form: FormData): Promise<SignInState> {
  if (authMode() === "local") return { error: "Sign in is not set up on this copy of the app." };
  const parsed = z
    .object({ email: z.email(), code: z.string().transform((typed) => typed.replace(/\D/g, "")).pipe(z.string().regex(/^\d{6,10}$/, "Type the code from the email, it is only numbers.")) })
    .safeParse({ email: form.get("email"), code: form.get("code") ?? "" });
  const email = String(form.get("email") ?? "");
  if (!parsed.success) return { sent: email, error: parsed.error.issues[0]?.message ?? "Check the code and try again." };
  // a connection and an address only get so many guesses, so the code cannot be found by trying them all
  if (!(await connectionWithinLimit()) || !(await withinLimit(countUnder(parsed.data.email), "sign-in-code", undefined, Date.now(), SIGN_IN_WINDOW_MS))) return { sent: email, error: TOO_MANY };

  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "email" });
  if (error) return { sent: email, error: "That code did not work. Use the code from the newest email, each one works once and expires in an hour." };
  redirect(await finishSignIn(data.user));
}

// starts sign in with google
export async function signInWithGoogle(form: FormData): Promise<void> {
  if (authMode() === "local") redirect("/dashboard");
  // with google switched off there is no button, and the action says no as well
  if (!serverEnv().GOOGLE_SIGN_IN) redirect("/sign-in?error=google");
  if (!(await connectionWithinLimit())) redirect("/sign-in?error=slow");
  const invite = String(form.get("invite") ?? "").trim().slice(0, 60);
  // with google we do not know the email yet, so a code is only checked when one was typed
  const problem = invite && serverEnv().INVITE_ONLY && !(await noUsersYet()) ? await inviteProblem(invite) : null;
  if (problem) redirect(`/sign-in?error=${inviteErrorCode(problem)}`);
  await rememberInvite(invite);
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${appUrl()}/auth/callback` } });
  if (error || !data.url) redirect("/sign-in?error=google");
  redirect(data.url);
}

// signs out and goes back to the sign in page
export async function signOut(): Promise<void> {
  if (authMode() === "hosted") await (await supabaseServer()).auth.signOut();
  redirect("/sign-in");
}
