import type { Metadata } from "next";
import Link from "next/link";
import { GuestScan } from "@/components/guest/guest-scan";
import { Logo } from "@/components/logo";
import { SheetStrip } from "@/components/sheet-strip";
import { serverEnv } from "@/lib/env";

export const metadata: Metadata = {
  title: "Scan your resume",
  description: "See how well a resume fits a job description. No account needed, and the resume never leaves your browser.",
};

// links in the top bar and the footer
const QUIET_LINK = "text-[var(--bp-muted)] hover:text-[var(--bp-text)]";

// the scan anyone can run without an account. the page itself holds nothing about the visitor, all of the work happens in their browser
export default function GuestScanPage() {
  return (
    <div className="flex min-h-screen flex-col">
      {/* the same blueprint top bar the app has, with the way in where the account menu would be */}
      <header className="blueprint blueprint-grid sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[var(--bp-deep)] px-4 print:hidden [--logo-line:var(--bp)] [--logo-page:var(--bp-text)] [&>a]:text-[var(--bp-text)]">
        <Logo href="/" />
        <nav className="flex items-center gap-5 text-sm" aria-label="Main">
          <Link href="/scans/sample" prefetch={false} className={`hidden sm:inline ${QUIET_LINK}`}>
            Sample scan
          </Link>
          <Link href="/sign-in" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-[var(--bp-text)] hover:text-[var(--bp-hot)]">
            Sign in
          </Link>
        </nav>
      </header>

      <main className="app-main min-w-0 flex-1">
        <SheetStrip />
        <div className="p-4 md:p-8">
          <GuestScan inviteOnly={serverEnv().INVITE_ONLY} />
        </div>
      </main>

      {/* small links at the very bottom */}
      <footer className="flex flex-wrap justify-center gap-x-5 border-t border-border px-4 py-3 text-xs text-muted print:hidden [&_a:hover]:text-foreground [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
        <Link href="/" prefetch={false}>
          What is ResumeFit?
        </Link>
        <Link href="/scans/sample" prefetch={false}>
          Sample scan
        </Link>
        <Link href="/privacy" prefetch={false}>
          Privacy Policy
        </Link>
        <Link href="/terms" prefetch={false}>
          Terms of Service
        </Link>
      </footer>
    </div>
  );
}
