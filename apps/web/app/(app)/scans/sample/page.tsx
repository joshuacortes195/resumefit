import Link from "next/link";
import { ReportView } from "@/components/report/report-view";
import { PRIMARY_BUTTON } from "@/components/ui/buttons";
import { authMode } from "@/lib/auth";
import { sampleReportData } from "@/lib/report-data";
import { supabaseServer } from "@/lib/supabase/server";

export const metadata = { title: "Sample scan" };

// true for someone with an account open, or on your own machine where everyone has one
async function hasAccount(): Promise<boolean> {
  if (authMode() === "local") return true;
  const supabase = await supabaseServer();
  return (await supabase.auth.getUser()).data.user !== null;
}

// a read only example report so new people can see what a scan gives them
export default async function SampleScanPage() {
  // without an account the next step is the guest scan, not a sign in page they may have no invite for
  const href = (await hasAccount()) ? "/scans/new" : "/scan";
  return (
    <ReportView
      data={sampleReportData()}
      kicker="Sample scan, made up data"
      next={{
        title: "This is a sample.",
        text: "Scan your own resume to get a report like this.",
        actions: (
          <Link href={href} className={PRIMARY_BUTTON}>
            Scan my resume
          </Link>
        ),
      }}
    />
  );
}
