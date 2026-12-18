import type { Browser, Page } from "playwright";
import { fillBlocked } from "../../extension/src/lib/blocked";
import { runApplication, type RunHooks, type RunOutcome } from "../../extension/src/lib/runner";
import type { PageRequest } from "../../extension/src/lib/types";
import type { ClaimedRequest, Finish, RunnerClient } from "./client";
import { openBridge, type PageBridge } from "./isolated";
import { isSafeTarget } from "./target";

// how many requests one run works through before it exits
export const MAX_PER_RUN = 5;
// how long one request gets before it is stopped
export const REQUEST_TIMEOUT_MS = 4 * 60_000;
// the desktop browser the runner presents itself as, and the window size it has
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const VIEWPORT = { width: 1280, height: 900 };
// the waits between tries when resumefit does not take a finish call, one per retry
const FINISH_DELAYS_MS = [1000, 2000, 4000];
// what the person is told when the send went through but the tracker never heard about it
const TRACKER_MISSED = "Sent, but the tracker did not update, check it.";

// the timer that stops a slow run, swapped out in tests so a test can fire it at a chosen moment
export type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void };
const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

// everything a queue run needs from outside, swapped out in tests
export type QueueDeps = {
  client: RunnerClient;
  // starts the browser, only called once there is a request to work on
  launch: () => Promise<Browser>;
  // the content handlers as one script, put into an isolated world on every page
  pageScript: string;
  // one short line per request, never the key or any answers
  log: (line: string) => void;
  maxPerRun?: number;
  timeoutMs?: number;
  timers?: Timers;
  // the waits between finish retries, shortened in tests
  finishDelaysMs?: number[];
  // tests only, the local fake server stands in for a job site. the runner never sets this
  allowPrivateTargets?: boolean;
};

// how one request ended, as the server is told
type Outcome = { status: Finish; message: string };

// the host part of an address for the log, so no paths or query strings get written down
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "invalid-address";
  }
}

// a pause that really waits. after submit the page takes a moment to show its thank you, so the checks have to be spread out
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// the outside world for one request: the page is asked through its isolated world, and the fill sources come from resumefit
function hooksFor(page: Page, bridge: PageBridge, client: RunnerClient): RunHooks {
  return {
    // asks the page script in its isolated world
    ask: bridge.ask,
    // opens the next address and waits for it to finish loading
    goTo: async (url) => {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("load").catch(() => undefined);
    },
    report: (report) => client.report(report),
    // the date the application is filed under, in utc
    today: new Date().toISOString().slice(0, 10),
    source: client.source,
    pause: sleep,
  };
}

// works one request in its own browser context, and says how it ended
async function attempt(getBrowser: () => Promise<Browser>, deps: QueueDeps, request: ClaimedRequest): Promise<Outcome> {
  const allowPrivate = deps.allowPrivateTargets === true;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return { status: "failed", message: "The apply link is not a valid address." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { status: "failed", message: "The apply link is not a web address." };
  // sites that forbid tools are never opened, the same as in the extension
  if (fillBlocked(url.hostname)) return { status: "needs_review", message: "This site does not allow tools to fill in applications. Finish it yourself." };
  if (!isSafeTarget(request.url, "document", allowPrivate)) return { status: "failed", message: "The apply link points somewhere the runner will not open." };

  // the account is read fresh for each request, so the daily count is current
  const account = await deps.client.me();
  // the browser only starts once the address has passed the checks above
  const context = await (await getBrowser()).newContext({ userAgent: USER_AGENT, viewport: VIEWPORT });
  // every request the page makes, redirects included, is checked before it leaves. documents must be https
  await context.route("**/*", async (route) => {
    const outgoing = route.request();
    const kind = outgoing.isNavigationRequest() ? "document" : "subresource";
    if (isSafeTarget(outgoing.url(), kind, allowPrivate)) await route.continue();
    else await route.abort("blockedbyclient");
  });
  // a run that takes too long has its context closed, which stops whatever it is waiting on
  const timers = deps.timers ?? realTimers;
  let late = false;
  const timer = timers.set(() => {
    late = true;
    void context.close().catch(() => undefined);
  }, deps.timeoutMs ?? REQUEST_TIMEOUT_MS);
  let result: RunOutcome | null = null;
  let bridge: PageBridge | null = null;
  try {
    const page = await context.newPage();
    // the page script runs in its own world on this page, so it never shares a window with the site
    bridge = await openBridge(context, page, deps.pageScript);
    // the posting is opened first, the run takes it from there
    const hooks = hooksFor(page, bridge, deps.client);
    await hooks.goTo(request.url);
    result = await runApplication(account, { url: request.url, jobId: request.jobId, resumeId: request.resumeId }, hooks);
  } catch (error) {
    // a stop from the timer is not a crash, it is handled below
    if (!late) throw error;
  } finally {
    timers.clear(timer);
    await bridge?.close();
    await context.close().catch(() => undefined);
  }
  // a result that came in before the stop counts, so a send that went through is never reported as a timeout
  if (result) {
    if (!result.sent) return { status: "needs_review", message: result.reason ?? "Left for you to finish." };
    return { status: "applied", message: result.trackerMissed ? TRACKER_MISSED : "Sent the application." };
  }
  return { status: "failed", message: "The run went past 4 minutes and was stopped. Check the posting before you try again." };
}

// reports the outcome to resumefit, trying again with a wait between each try. if every try fails it is logged by id and status
async function finishWithRetry(deps: QueueDeps, id: string, claimedAt: string, status: Finish, message: string): Promise<void> {
  const delays = deps.finishDelaysMs ?? FINISH_DELAYS_MS;
  for (let tryNumber = 0; tryNumber <= delays.length; tryNumber++) {
    try {
      await deps.client.finish(id, claimedAt, status, message);
      return;
    } catch {
      const wait = delays[tryNumber];
      if (wait !== undefined) await sleep(wait);
    }
  }
  deps.log(`${id} ${status} could not be reported to resumefit, check it there`);
}

// works through the queue: claims a request, runs it, and always reports back. stops at the cap or when the queue is empty.
// returns how many requests it worked on
export async function runQueue(deps: QueueDeps): Promise<number> {
  const max = deps.maxPerRun ?? MAX_PER_RUN;
  // the browser is only started for the first request that needs it, so an empty queue never opens one
  const held: { browser: Browser | null } = { browser: null };
  const getBrowser = async (): Promise<Browser> => (held.browser ??= await deps.launch());
  let done = 0;
  try {
    while (done < max) {
      const request = await deps.client.claim();
      if (!request) break;
      done++;
      let outcome: Outcome;
      try {
        outcome = await attempt(getBrowser, deps, request);
      } catch {
        // a crash, a dead browser or a failed call still gets reported, with nothing of the error in it
        outcome = { status: "failed", message: "The run stopped on an error before it finished." };
      }
      await finishWithRetry(deps, request.id, request.claimedAt, outcome.status, outcome.message.slice(0, 300));
      deps.log(`${request.id} ${hostOf(request.url)} ${outcome.status}`);
    }
  } finally {
    await held.browser?.close().catch(() => undefined);
  }
  return done;
}
