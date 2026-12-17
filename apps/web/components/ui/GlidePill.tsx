import { useLayoutEffect, useRef, type RefObject } from "react";
import { animate, prefersReducedMotion } from "./interactions";

// props for the gliding pill
type GlidePillProps = {
  // the row of tabs, it needs the glide-host class and position relative
  hostRef: RefObject<HTMLElement | null>;
  // changes when the active tab changes, like the tab id
  activeKey: string | number | null;
  // finds the active tab inside the host
  selector?: string;
  // the pill's color classes, like "bg-cream"
  className?: string;
};

// where the pill sits, in px inside the host
type Box = { left: number; top: number; width: number; height: number };

// the ease out curve, so the sampled keyframes feel like the rest of the kit
const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

// keyframes where the front edge gets there first and the back edge catches up
export function glideFrames(from: Box, to: Box, steps = 16): Keyframe[] {
  const total = 450;
  const lead = 240;
  const delay = 70;
  const trail = 380;
  const goingRight = to.left > from.left;
  // the edge in front, and the edge behind
  const fromFront = goingRight ? from.left + from.width : from.left;
  const toFront = goingRight ? to.left + to.width : to.left;
  const fromBack = goingRight ? from.left : from.left + from.width;
  const toBack = goingRight ? to.left : to.left + to.width;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const ms = (i / steps) * total;
    const front = fromFront + (toFront - fromFront) * easeOut(ms / lead);
    const back = fromBack + (toBack - fromBack) * easeOut((ms - delay) / trail);
    const left = Math.min(front, back);
    const top = from.top + (to.top - from.top) * easeOut(ms / lead);
    const height = from.height + (to.height - from.height) * easeOut(ms / lead);
    frames.push({ offset: i / steps, left: `${left}px`, width: `${Math.abs(front - back)}px`, top: `${top}px`, height: `${height}px` });
  }
  return frames;
}

// a pill that slides between tabs, the front edge moves first and the back edge catches up
export function GlidePill({ hostRef, activeKey, selector = '[aria-selected="true"], [aria-current="page"], [aria-pressed="true"]', className = "bg-foreground" }: GlidePillProps) {
  const pill = useRef<HTMLSpanElement>(null);
  // where it was last, so the next move knows which way it's going
  const last = useRef<Box | null>(null);

  // measures the active tab and slides the pill there
  useLayoutEffect(() => {
    const host = hostRef.current;
    const el = pill.current;
    if (!host || !el) return;
    // the pill measures from the host, so the host has to be the positioned parent
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    host.classList.add("glide-host");

    // puts the pill on the active tab, animating from the last spot when there is one
    const place = (animated: boolean) => {
      const active = host.querySelector<HTMLElement>(selector);
      if (!active) {
        el.style.opacity = "0";
        last.current = null;
        return;
      }
      // offset and size of the tab inside the host, scrolling rows included
      const box: Box = { left: active.offsetLeft, top: active.offsetTop, width: active.offsetWidth, height: active.offsetHeight };
      const from = last.current;
      last.current = box;
      el.style.opacity = "1";
      el.style.left = `${box.left}px`;
      el.style.top = `${box.top}px`;
      el.style.width = `${box.width}px`;
      el.style.height = `${box.height}px`;
      if (!animated || !from || prefersReducedMotion()) return;
      if (from.left === box.left && from.width === box.width && from.top === box.top) return;
      animate(el, glideFrames(from, box), { duration: 450, easing: "linear" });
    };

    place(true);

    // tab sizes change with fonts and screen size, the pill follows without animating
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => place(false)) : null;
    ro?.observe(host);
    // the tabs themselves too, a font loading changes their width without resizing the row
    host.querySelectorAll(":scope > :not(.glide-pill)").forEach((tab) => ro?.observe(tab));
    return () => ro?.disconnect();
  }, [hostRef, activeKey, selector]);

  // sits behind the tabs, see .glide-pill in motion.css
  return <span ref={pill} aria-hidden="true" className={`glide-pill ${className}`} style={{ opacity: 0 }} />;
}
