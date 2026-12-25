import { AppShell } from "@/components/app-shell";
import { DashboardEntrance } from "@/components/dashboard-entrance";

// every page in this folder gets the sidebar and top bar
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* out here instead of on the dashboard page, so it's in the first piece of the page that arrives */}
      <DashboardEntrance />
      <AppShell>{children}</AppShell>
    </>
  );
}
