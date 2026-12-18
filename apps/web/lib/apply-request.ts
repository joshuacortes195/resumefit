import { z } from "zod";
import { webUrl } from "@/lib/scan-request";

// how a queued auto apply run moves along. the runner only ever reports the last three
export const APPLY_STATUSES = ["queued", "running", "applied", "needs_review", "failed", "canceled"] as const;
export const FINISH_STATUSES = ["applied", "needs_review", "failed"] as const;

// a run that has been claimed this long without a report is closed out by the next claim, never handed out again
export const STALE_CLAIM_MS = 15 * 60_000;
// the longest apply address that is ever queued
export const MAX_URL_CHARS = 2000;

// job sites whose rules forbid automated applications. same list as the extension's blocked.ts, kept in step by hand
const NO_AUTOMATION = [/(^|\.)linkedin\.com$/, /(^|\.)indeed\.com$/];

// names that only ever point inside a network, never at a job site
const INTERNAL_NAMES = [/^localhost$/, /\.localhost$/, /\.local$/, /\.internal$/, /\.localdomain$/];

// an ipv4 address in one of the ranges a job site never lives in: this machine, private, loopback, link local (cloud metadata),
// carrier nat, multicast and reserved
function internalIPv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  const [a = -1, b = -1] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

// true when the apply address must never be queued. only plain https to a public name or public ip is allowed.
// anything that does not parse, is too long, has a login in it, is not https, is an ip literal in an internal range, a local name,
// or a single word name (like "intranet") is refused
export function blockedApplyHost(url: string): boolean {
  if (url.length > MAX_URL_CHARS) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol !== "https:") return true;
  // a login inside the address, like https://user:pass@host, is never a posting
  if (parsed.username || parsed.password) return true;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  // ipv6 literals are refused outright, a job site never needs one
  if (host.startsWith("[") || host.includes(":")) return true;
  if (/^\d+(\.\d+){3}$/.test(host)) return internalIPv4(host);
  // a name with no dot is a machine on a local network
  if (!host.includes(".")) return true;
  if (INTERNAL_NAMES.some((pattern) => pattern.test(host))) return true;
  if (NO_AUTOMATION.some((pattern) => pattern.test(host))) return true;
  return false;
}

// what the dashboard sends to queue a run. the same length caps the extension's job save uses
export const applySchema = z.strictObject({
  url: webUrl("Paste the full link to the posting, starting with https://"),
  title: z.string().trim().min(1, "The job needs a title.").max(200, "The job title is too long."),
  company: z
    .string()
    .trim()
    .max(200, "The company name is too long.")
    .nullish()
    .transform((value) => value || null),
  resumeId: z.uuid({ error: "Pick the resume to apply with." }),
});

// what the runner reports when it is done with a run. claimedAt is the stamp the claim response handed out, so only that claim can finish.
// a message is shortened rather than refused
export const finishSchema = z.strictObject({
  id: z.uuid({ error: "That run was not found." }),
  claimedAt: z.iso.datetime({ offset: true, error: "Send back the claimedAt from the claim." }).transform((value) => new Date(value)),
  status: z.enum(FINISH_STATUSES, { error: "The status must be applied, needs_review or failed." }),
  message: z
    .string()
    .max(5000)
    .nullish()
    .transform((value) => (value ? value.trim().slice(0, 500) : null)),
});
