"use client";

import { useState, useTransition } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { makeDashboardToken, makeEmailToken, removeDashboardToken, removeEmailToken } from "@/app/actions/profile";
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
    about: "A personal key for your own mail script to send job emails in. Clear ones move or add tracker cards on their own, unclear ones wait for review. It can only send emails in, nothing else.",
    off: "Turned off. Your mail script can no longer send emails in.",
    where: "Copy it into your mail script's settings now.",
    make: makeEmailToken,
    remove: removeEmailToken,
  },
} as const;

type DashboardTokenProps = {
  // which key this card is for
  kind?: keyof typeof KINDS;
  active: boolean;
  // when a dashboard last read with the key
  lastUsed: string | null;
};

// the settings card for a personal key (the dashboard one or the email one): make one, see when it was last used, turn it off
export function DashboardToken({ kind = "dashboard", active, lastUsed }: DashboardTokenProps) {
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
            .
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
          <p className="text-sm text-muted">{words.where} It is shown once and works like a password. Making a new key ends this one.</p>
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
