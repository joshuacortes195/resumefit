"use client";

import { useState, useTransition } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { makeDashboardToken, makeEmailToken, makeRunnerToken, removeDashboardToken, removeEmailToken, removeRunnerToken } from "@/app/actions/profile";
import { LocalTime } from "@/components/local-time";
import { CARD, INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";

// the two personal keys this card can manage, each with its own words and actions
const KINDS = {
  dashboard: {
    id: "dashboard",
    title: "Dashboard key",
    about: "A personal key for your own dashboard's server to read your tracker, new internship postings and match scores, and to file or dismiss job emails waiting for review. It changes nothing else, and it is separate from the extension's connection.",
    off: "Turned off. Your dashboard can no longer read anything.",
    where: "Copy it into your dashboard's server secrets now.",
    make: makeDashboardToken,
    remove: removeDashboardToken,
  },
  email: {
    id: "email",
    title: "Email key",
    about: "A personal key for your own mail script to send job emails in. Clear ones from a hiring system or the company itself move or add tracker cards on their own, the rest wait for review. It can only send emails in, nothing else.",
    off: "Turned off. Your mail script can no longer send emails in.",
    where: "Copy it into your mail script's settings now.",
    make: makeEmailToken,
    remove: removeEmailToken,
  },
  runner: {
    id: "runner",
    title: "Cloud runner key",
    about: "A personal key for the cloud runner that sends Auto Apply runs for you, so they go out even with your computer off. It can pick up your queued runs, read your resumes, cover letters and application profile, draft answers to form questions, and report how each run ended, including moving its tracker card to Applied when a send goes through. It cannot open your tracker, job search or anything else. It is separate from the extension's connection.",
    off: "Turned off. The cloud runner can no longer pick up any runs.",
    where: "Save it in the apply runner's secrets now.",
    make: makeRunnerToken,
    remove: removeRunnerToken,
  },
} as const;

type DashboardTokenProps = {
  // which key this card is for
  kind?: keyof typeof KINDS;
  active: boolean;
  // when a dashboard last read with the key
  lastUsed: string | null;
  // when the key stops working, null for an older key made before keys had an end date
  expires?: string | null;
};

// the settings card for a personal key (the dashboard one or the email one): make one, see when it was last used, turn it off
export function DashboardToken({ kind = "dashboard", active, lastUsed, expires = null }: DashboardTokenProps) {
  const words = KINDS[kind];
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const on = active || token !== null;

  // makes a new key and shows it once
  function generate() {
    setStatus(null);
    startTransition(async () => {
      const result = await words.make();
      setToken(result.token);
    });
  }

  // turns the key off
  function revoke() {
    startTransition(async () => {
      await words.remove();
      setToken(null);
      setStatus(words.off);
    });
  }

  return (
    <section id={words.id} className={`${CARD} scroll-mt-20 space-y-4 p-6`}>
      <div>
        <h2 className="text-xl font-semibold">{words.title}</h2>
        <p className="mt-1 max-w-prose text-sm text-muted">{words.about}</p>
      </div>

      {/* whether a key is on, and when it was last used */}
      <p className="flex items-center gap-2 text-sm">
        <KeyRound className={`size-4 ${on ? "text-success" : "text-muted"}`} aria-hidden />
        {on ? (
          <span>
            A key is on
            {lastUsed && (
              <>
                , last used <LocalTime value={lastUsed} style="time" />
              </>
            )}
            {/* when it runs out. hidden right after making a new one, the page catches up on its next load */}
            {expires && !token && (
              <>
                , works until <LocalTime value={expires} />
              </>
            )}
            .
          </span>
        ) : expires ? (
          // a key that ran out still shows when, so it's clear why the dashboard or script stopped
          <span>
            Your key stopped working on <LocalTime value={expires} />. Make a new one.
          </span>
        ) : (
          "No key yet."
        )}
      </p>

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={generate} className={PRIMARY_BUTTON}>
          {pending ? "Working..." : on ? "Make a new key" : "Make a key"}
        </button>
        {on && (
          <button type="button" disabled={pending} onClick={revoke} className={SECONDARY_BUTTON}>
            Turn off
          </button>
        )}
      </div>
      {status && (
        <p role="status" className="text-sm text-success">
          {status}
        </p>
      )}

      {/* the new key, shown this one time */}
      {token && (
        <div className="max-w-xl space-y-2 rounded-xl border border-border bg-background p-4">
          <p className="text-sm font-semibold">Your new key</p>
          <p className="text-sm text-muted">{words.where} It is shown once and works like a password for 180 days. Making a new key ends this one.</p>
          <textarea readOnly aria-label={words.title} value={token} rows={2} onFocus={(event) => event.target.select()} className={`${INPUT} bg-surface font-mono text-xs`} />
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(token);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className={`${SECONDARY_BUTTON} px-3 py-1.5`}
          >
            {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            {copied ? "Copied" : "Copy key"}
          </button>
        </div>
      )}
    </section>
  );
}
