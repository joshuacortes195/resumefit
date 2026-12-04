"use client";

import { useState, useTransition } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { makeDashboardToken, removeDashboardToken } from "@/app/actions/profile";
import { LocalTime } from "@/components/local-time";
import { CARD, INPUT, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";

type DashboardTokenProps = {
  active: boolean;
  // when a dashboard last read with the key
  lastUsed: string | null;
};

// the settings card for the personal dashboard key: make one, see when it was last used, turn it off
export function DashboardToken({ active, lastUsed }: DashboardTokenProps) {
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const on = active || token !== null;

  // makes a new key and shows it once
  function generate() {
    setStatus(null);
    startTransition(async () => {
      const result = await makeDashboardToken();
      setToken(result.token);
    });
  }

  // turns the key off
  function revoke() {
    startTransition(async () => {
      await removeDashboardToken();
      setToken(null);
      setStatus("Turned off. Your dashboard can no longer read anything.");
    });
  }

  return (
    <section id="dashboard" className={`${CARD} scroll-mt-20 space-y-4 p-6`}>
      <div>
        <h2 className="text-xl font-semibold">Dashboard key</h2>
        <p className="mt-1 max-w-prose text-sm text-muted">A personal key for your own dashboard to read your tracker, new internship postings and match scores from its server. It can only read and score, it never changes anything, and it is separate from the extension&apos;s connection.</p>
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
          <p className="text-sm text-muted">Copy it into your dashboard&apos;s server secrets now. It is shown once and works like a password. Making a new key ends this one.</p>
          <textarea readOnly aria-label="Dashboard key" value={token} rows={2} onFocus={(event) => event.target.select()} className={`${INPUT} bg-surface font-mono text-xs`} />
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
