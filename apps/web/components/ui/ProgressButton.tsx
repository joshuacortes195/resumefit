import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import { IconSwap } from "./IconSwap";

// props: a normal button plus the async job and optional labels for each step
type ProgressButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children"> & {
  // the job, the button turns into its progress bar while this runs
  onRun: () => Promise<unknown>;
  children: ReactNode;
  // shown while working, like "Sending"
  workingLabel?: ReactNode;
  // shown for a moment once it worked, like "Sent"
  doneLabel?: ReactNode;
  // real progress from 0 to 1 when the job knows it, otherwise the bar creeps on its own
  progress?: number;
  // classes for the label wrapper, like w-full for a row that spreads its parts apart
  labelClassName?: string;
  // gets the error when the job fails, so a screen can't fail silently
  onError?: (error: unknown) => void;
};

// idle, working, done or failed
type Phase = "idle" | "working" | "done" | "failed";

// how long the done label stays before the button is itself again
const DONE_MS = 1100;

// a button that becomes its own progress bar while its job runs, then turns back
export function ProgressButton({ onRun, children, workingLabel, doneLabel, progress, className = "", labelClassName = "", onError, disabled, ...rest }: ProgressButtonProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  // the bar's fill, 0 to 1
  const [fill, setFill] = useState(0);
  // the creeping timer for jobs that don't report progress
  const creep = useRef<number | null>(null);
  // false after unmount, so a late finish doesn't set state
  const alive = useRef(true);
  // true from the tap until the button is back to idle, so a fast second tap can't start the job twice
  const busy = useRef(false);
  // the timer that turns the done state back to idle
  const reset = useRef<number | null>(null);
  useEffect(
    () => () => {
      alive.current = false;
      if (creep.current !== null) window.clearInterval(creep.current);
      if (reset.current !== null) window.clearTimeout(reset.current);
    },
    [],
  );

  // real progress wins over the creep when it's given
  const shown = phase === "working" && progress !== undefined ? Math.max(fill, progress) : fill;

  // runs the job: fills straight away so it answers inside the doherty threshold, creeps toward 90%, then fills and resets
  async function run() {
    if (busy.current) return;
    busy.current = true;
    if (reset.current !== null) window.clearTimeout(reset.current);
    setPhase("working");
    setFill(0.12);
    creep.current = window.setInterval(() => setFill((f) => f + (0.9 - f) * 0.12), 160);
    let ok = true;
    try {
      await onRun();
    } catch (error) {
      ok = false;
      onError?.(error);
    }
    if (creep.current !== null) window.clearInterval(creep.current);
    creep.current = null;
    if (!alive.current) return;
    setFill(1);
    setPhase(ok ? "done" : "failed");
    reset.current = window.setTimeout(() => {
      reset.current = null;
      busy.current = false;
      if (!alive.current) return;
      setPhase("idle");
      setFill(0);
    }, ok ? DONE_MS : 300);
  }

  // which label is on, swapped with the blur cross fade
  const label = phase === "working" ? (workingLabel ?? children) : phase === "done" ? (doneLabel ?? children) : children;

  return (
    <button
      type="button"
      {...rest}
      disabled={disabled}
      aria-busy={phase === "working" || undefined}
      onClick={() => void run()}
      className={`progress-btn ${phase === "done" ? "is-done" : ""} ${className}`}
      style={{ ...rest.style, ["--progress" as string]: String(shown) } as CSSProperties}
    >
      {/* the bar, it's the button's own background filling up */}
      <span aria-hidden="true" className="progress-fill" />
      <IconSwap className={labelClassName} swapKey={phase === "failed" ? "idle" : phase}>{label}</IconSwap>
    </button>
  );
}
