import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { usePresence } from "./presence";

// props for the staged focus layer
type FocusStageProps = {
  // what stays sharp, like the picked verse. null dims nothing
  target: HTMLElement | null;
  // true while the sheet or panel is up
  active: boolean;
  // stacking spot, just under the sheet that owns the focus
  zIndex?: number;
  // extra room around the target's lines, in px
  pad?: number;
};

// a rounded rectangle path piece, drawn the other way round so it cuts a hole
function hole(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h / 2);
  return `M${x + rr} ${y}H${x + w - rr}A${rr} ${rr} 0 0 1 ${x + w} ${y + rr}V${y + h - rr}A${rr} ${rr} 0 0 1 ${x + w - rr} ${y + h}H${x + rr}A${rr} ${rr} 0 0 1 ${x} ${y + h - rr}V${y + rr}A${rr} ${rr} 0 0 1 ${x + rr} ${y}Z`;
}

// the clip path: the whole screen, minus one hole per line of the target
export function stagePath(rects: { left: number; top: number; width: number; height: number }[], vw: number, vh: number, pad = 4): string {
  const outer = `M0 0H${vw}V${vh}H0Z`;
  const cuts = rects
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => hole(Math.round(r.left - pad), Math.round(r.top - pad / 2), Math.round(r.width + pad * 2), Math.round(r.height + pad), 8))
    .join("");
  return `path(evenodd, "${outer}${cuts}")`;
}

// dims and blurs the page behind a sheet, leaving the thing in focus sharp. taps pass straight through
export function FocusStage({ target, active, zIndex = 25, pad = 4 }: FocusStageProps) {
  const layer = useRef<HTMLDivElement>(null);
  const { mounted, leaving } = usePresence(active, 300);
  // keeps the hole on the target while the page scrolls or resizes
  useLayoutEffect(() => {
    const el = layer.current;
    if (!mounted || !el) return;
    let frame = 0;
    // measures each line box of the target and cuts holes there
    const cut = () => {
      frame = 0;
      const rects = target && target.isConnected ? Array.from(target.getClientRects()) : [];
      el.style.clipPath = stagePath(rects, window.innerWidth, window.innerHeight, pad);
    };
    // one measure per frame at most
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(cut);
    };
    cut();
    // capture catches scrolls inside any scroll box, like the reader sheet
    window.addEventListener("scroll", queue, { capture: true, passive: true });
    window.addEventListener("resize", queue);
    // the target can reflow, like a highlight being added
    const ro = target && typeof ResizeObserver === "function" ? new ResizeObserver(queue) : null;
    if (target) ro?.observe(target);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", queue, { capture: true });
      window.removeEventListener("resize", queue);
      ro?.disconnect();
    };
  }, [mounted, target, pad]);

  if (!mounted) return null;
  // the layer itself, see .focus-stage in motion.css
  return createPortal(<div ref={layer} aria-hidden="true" className={`focus-stage ${leaving ? "is-leaving" : ""}`} style={{ zIndex }} />, document.body);
}
