import type { GuestInput, GuestResult } from "@/lib/guest/scan";

// the last guest scan, kept in this tab only so a refresh does not lose it. the browser forgets it when the tab closes,
// and it is never sent anywhere. only what went in is kept, the report is worked out again from it
const KEY = "resumefit-guest-scan";

export type SavedGuestScan = GuestResult["input"];

// remembers a scan. storage can be full or switched off, and then a refresh simply starts over
export function saveGuestScan(input: SavedGuestScan): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(input));
  } catch {
    // an older scan must not come back in place of this one
    clearGuestScan();
  }
}

// forgets it
export function clearGuestScan(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // with storage switched off there is nothing to forget
  }
}

// true when this tab has a scan to bring back
export function hasGuestScan(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

// the scan this tab was looking at, or null when there is none or it does not look like one of ours
export function loadGuestScan(): SavedGuestScan | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<GuestInput> | null;
    if (!saved || typeof saved !== "object") return null;
    const { jdText, jobTitle, company, jobUrl, today, resume } = saved;
    if (![jdText, jobTitle, company, jobUrl, today].every((value) => typeof value === "string") || Number.isNaN(Date.parse(today ?? ""))) return null;
    if (resume?.kind !== "text" || typeof resume.text !== "string") return null;
    return saved as SavedGuestScan;
  } catch {
    return null;
  }
}
