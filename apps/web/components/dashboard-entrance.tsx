import { BlueprintPage } from "@/components/blueprint-page";

// the way in for someone who is already signed in: the same resume gets drawn in the middle of the screen, then the page opens up
// and the dashboard is behind it. only there while html says data-entrance="in", lib/entrance.ts starts and stops it
export function DashboardEntrance() {
  return (
    <div className="way-in blueprint blueprint-grid" aria-hidden>
      {/* the grid lines running out */}
      <div className="draw-grid">
        <i /><i /><i /><i />
      </div>
      <BlueprintPage className="way-in-page" />
    </div>
  );
}
