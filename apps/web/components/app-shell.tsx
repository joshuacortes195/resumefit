"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Menu, PanelLeft, UserRound, X } from "lucide-react";
import { signOut } from "@/app/actions/auth";
import { Logo } from "@/components/logo";
import { SheetStrip } from "@/components/sheet-strip";
import { Sidebar } from "@/components/sidebar";
import { FocusStage, HoldButton, useOriginFrom, usePresence } from "@/components/ui";

// links inside the avatar menu
const ACCOUNT_LINKS = [
  { label: "Settings", href: "/settings" },
  { label: "AI settings", href: "/settings#ai" },
  // the rules and what happens to your data, always one click away
  { label: "Privacy Policy", href: "/privacy" },
  { label: "Terms of Service", href: "/terms" },
];

// top bar, sidebar and the page area for every signed in page
export function AppShell({ children }: { children: React.ReactNode }) {
  // desktop sidebar shrinks to icons, mobile sidebar slides in as a drawer
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // the avatar button, its menu and the sign out form, for the pop out and focus back
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuPanel = useRef<HTMLDivElement>(null);
  const signOutForm = useRef<HTMLFormElement>(null);
  // the drawer element, held in state so the focus stage can cut a hole around it
  const [drawerEl, setDrawerEl] = useState<HTMLElement | null>(null);
  // keeps the menu mounted long enough to shrink back into its button
  const menu = usePresence(menuOpen, 200);
  // points the menu's grow and shrink at the avatar button
  useOriginFrom(menuButton, menuPanel, menu.mounted);

  // browsers that used the app while it could fill in applications still hold that old consent flag. nothing reads it any more, so clear it out
  useEffect(() => {
    try {
      localStorage.removeItem("resumefit-auto-apply-consent");
    } catch {
      // storage can be switched off, in which case there is nothing to clear
    }
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      {/* top bar, drawn on blueprint paper like the landing page */}
      <header className="blueprint blueprint-grid sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-[var(--bp-deep)] px-3 print:hidden [--logo-line:var(--bp)] [--logo-page:var(--bp-text)] [&>a]:text-[var(--bp-text)]">
        {/* hamburger, phones only */}
        <button
          type="button"
          aria-label="Open menu"
          onClick={() => setDrawerOpen(true)}
          className="grid size-11 place-items-center rounded-lg text-[var(--bp-muted)] hover:bg-white/10 hover:text-[var(--bp-text)] md:hidden"
        >
          <Menu className="size-5" aria-hidden />
        </button>

        {/* collapse button, desktop only */}
        <button
          type="button"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-pressed={collapsed}
          onClick={() => setCollapsed((value) => !value)}
          className="hidden size-11 place-items-center rounded-lg text-[var(--bp-muted)] hover:bg-white/10 hover:text-[var(--bp-text)] md:grid"
        >
          <PanelLeft className="size-5" aria-hidden />
        </button>

        <Logo />

        <div className="ml-auto flex items-center gap-1">

          {/* avatar menu */}
          <div className="relative">
            <button
              ref={menuButton}
              type="button"
              aria-label="Account menu"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
              className="flex size-11 items-center justify-center rounded-full border border-[var(--bp-line)]/40 bg-white/10 text-[var(--bp-text)] hover:bg-white/20"
            >
              <UserRound className="size-5" aria-hidden />
            </button>
            {/* the menu grows out of the avatar button and shrinks back into it */}
            {menu.mounted && (
              <div
                ref={menuPanel}
                role="menu"
                // escape closes the menu and hands focus back to the avatar button
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  setMenuOpen(false);
                  menuButton.current?.focus();
                }}
                className={`paper absolute right-0 mt-2 w-44 rounded-xl border border-border p-1 shadow-lg ${menu.leaving ? "pop-out" : "pop-in"}`}
              >
                {ACCOUNT_LINKS.map((link) => (
                  <Link
                    key={link.label}
                    href={link.href}
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                    className="block rounded-lg px-3 py-2 text-sm hover:bg-primary-soft"
                  >
                    {link.label}
                  </Link>
                ))}
                {/* sign out is a real action, not a link */}
                {/* hold to sign out, so one stray tap cannot end the session */}
                <form ref={signOutForm} action={signOut}>
                  <HoldButton label="Hold to sign out" onConfirm={() => signOutForm.current?.requestSubmit()} wrapClassName="block w-full" className="block min-h-11 w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-primary-soft">
                    Sign out
                  </HoldButton>
                </form>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        {/* desktop sidebar, on light paper beside the dark page */}
        <aside
          className={`paper sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 border-r border-border transition-[width] duration-200 ease-settle md:block print:hidden ${
            collapsed ? "w-16" : "w-60"
          }`}
        >
          <Sidebar collapsed={collapsed} />
        </aside>

        {/* mobile drawer with a dark backdrop behind it */}
        {drawerOpen && (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
            {/* the dim comes from the focus stage below, so this tap area stays clear */}
            <button type="button" aria-label="Close menu" onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-transparent" />
            <aside ref={setDrawerEl} className="paper relative flex h-full w-64 animate-drawer flex-col shadow-xl">
              <div className="flex h-14 items-center justify-between border-b border-border px-3">
                <Logo />
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setDrawerOpen(false)}
                  className="grid size-11 place-items-center rounded-lg text-muted hover:bg-primary-soft hover:text-foreground"
                >
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              <Sidebar onNavigate={() => setDrawerOpen(false)} />
            </aside>
          </div>
        )}

        {/* dims the page behind the drawer and keeps the drawer sharp */}
        <FocusStage target={drawerEl} active={drawerOpen} zIndex={35} />

        {/* the page itself */}
        <main className="app-main min-w-0 flex-1">
          {/* the page's own sheet number, drawing and tip, as a band across the top */}
          <SheetStrip />
          <div className="p-4 md:p-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
