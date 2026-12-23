import Link from "next/link";
import { CARD, LINK_BUTTON } from "@/components/ui/buttons";

// the parts of the app a guest scan does not have
const NEEDS_ACCOUNT = [
  { name: "Saving", text: "Keep every scan and see how the score moves." },
  { name: "Tracking", text: "A board for every job, from saved to offer." },
  { name: "Writing help", text: "Rewrite suggestions, cover letters and interview practice." },
];

// says once, under the report, what an account adds and how people get one
export function AccountNote({ inviteOnly }: { inviteOnly: boolean }) {
  return (
    <section aria-labelledby="account-note" className={`${CARD} mt-6 p-5 text-sm sm:p-6 print:hidden`}>
      <h2 id="account-note" className="text-xl font-semibold">
        {inviteOnly ? "What needs an invite" : "What needs an account"}
      </h2>
      <p className="mt-2 max-w-prose text-muted">{inviteOnly ? "The report above is the full one. These parts store your data, so they need an account, and accounts are invite only for now." : "The report above is the full one. These parts store your data, so they need a free account."}</p>
      <ul className="mt-4 grid gap-4 sm:grid-cols-3">
        {NEEDS_ACCOUNT.map((item) => (
          <li key={item.name}>
            <span className="font-semibold">{item.name}</span>
            <span className="block text-muted">{item.text}</span>
          </li>
        ))}
      </ul>
      {/* the one place the two scores can part ways, said plainly */}
      <p className="mt-4 max-w-prose text-muted">
        Scans in an account can also have an AI model read the job description for skills our list does not know, so a score there can come out a little different.{" "}
        <Link href="/sign-in" prefetch={false} className={LINK_BUTTON}>
          {inviteOnly ? "Sign in with an invite" : "Sign in"}
        </Link>
      </p>
    </section>
  );
}
