import { SIDE_THREAD_MS } from "@/lib/files/shared";
import type { GuestInput, GuestResult } from "@/lib/guest/scan";
import type { GuestReply } from "@/lib/guest/scan.worker";

// how long the scanner gets to download itself. a phone on a bad connection needs a while for the pdf reader
const LOAD_MS = 60_000;

const UNAVAILABLE = "The scanner could not load. Check your connection and try again.";
const TOO_HEAVY = "This file takes far more work to read than a resume should. Export a fresh copy from Word or Google Docs, or paste the text instead.";
const TOO_SLOW = "This one took too long to score. Try again with a shorter resume or job description.";

// what the scan is busy with, for the words on the button
export type GuestStep = "loading" | "reading" | "scoring";

// runs one scan in a worker of its own. the worker is always stopped afterwards, and one that hangs is stopped by the clock.
// the signal stops it early, for when the page is cleared or left
export function startGuestScan(input: GuestInput, { signal, onStep }: { signal?: AbortSignal; onStep?: (step: GuestStep) => void } = {}): Promise<GuestResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./scan.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return reject(new Error(UNAVAILABLE));
    }
    let timer: ReturnType<typeof setTimeout>;
    // whatever happens first decides it
    const finish = (act: () => void) => {
      clearTimeout(timer);
      worker.terminate();
      signal?.removeEventListener("abort", stop);
      act();
    };
    const stop = () => finish(() => reject(new DOMException("Stopped", "AbortError")));
    // each stage gets its own time, and going over stops the worker for good
    const allow = (ms: number, message: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(() => reject(new Error(message))), ms);
    };

    worker.onmessage = ({ data: reply }: MessageEvent<GuestReply>) => {
      // the pdf library says hello on the same line when it wakes up in a worker. only our own replies count
      if (typeof reply?.state !== "string") return;
      if (reply.state === "started") {
        onStep?.(input.resume.kind === "file" ? "reading" : "scoring");
        allow(SIDE_THREAD_MS, input.resume.kind === "file" ? TOO_HEAVY : TOO_SLOW);
      } else if (reply.state === "scoring") {
        onStep?.("scoring");
        allow(SIDE_THREAD_MS, TOO_SLOW);
      } else if (reply.state === "done") finish(() => resolve(reply.result));
      else finish(() => reject(new Error(reply.state === "problem" ? reply.message : UNAVAILABLE)));
    };
    // the worker's own script did not arrive, or it ran out of memory
    worker.onerror = (event) => {
      event.preventDefault();
      finish(() => reject(new Error(UNAVAILABLE)));
    };

    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop);
    onStep?.("loading");
    allow(LOAD_MS, UNAVAILABLE);
    worker.postMessage(input);
  });
}
