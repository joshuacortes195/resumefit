import { existsSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createClient, type ClaimedRequest } from "./client";
import { newState, startFakeServer, TEST_KEY, type FakeState } from "./fake-server";
import { runQueue, type Timers } from "./queue";

// the browser tests need chromium installed, so they are skipped on a machine or ci run without it
const HAS_CHROMIUM = existsSync(chromium.executablePath());

// the page script as the build makes it, so the tests run the same code the runner ships
async function buildPageScript(): Promise<string> {
  const result = await build({ entryPoints: [path.join(import.meta.dirname, "page.ts")], bundle: true, format: "iife", platform: "browser", target: "es2022", write: false });
  return result.outputFiles[0]?.text ?? "";
}

// a claimed request, the shape the server hands out
function request(id: string, url: string): ClaimedRequest {
  // the fake server stamps each claim again, so this value only has to be a valid time
  return { id, url, jobId: "job_1", resumeId: "r1", title: "Frontend Engineer", company: "Brightside Labs", claimedAt: "2026-12-18T00:00:00.000Z" };
}

// the greenhouse fixture is served on a greenhouse host, which the test browser sends to the fake server
function formUrl(port: number, pathname: string): string {
  return `http://job-boards.greenhouse.io:${port}${pathname}`;
}

// a timer the test fires by hand, so it can go off at an exact moment
function manualTimers(): Timers & { fire: () => void } {
  let pending: (() => void) | null = null;
  return {
    set: (fn) => {
      pending = fn;
      return "timer";
    },
    clear: () => {
      pending = null;
    },
    fire: () => pending?.(),
  };
}

describe("the queue without a browser", () => {
  let server: Awaited<ReturnType<typeof startFakeServer>>;
  let state: FakeState;
  let logs: string[];
  // a launch that must never run in these tests, or the run opened a browser when it should not have
  let launches: number;
  const neverLaunch = async (): Promise<Browser> => {
    launches++;
    throw new Error("the browser should not start");
  };

  beforeAll(async () => {
    state = newState();
    server = await startFakeServer(state);
  });
  afterAll(async () => {
    await server.close();
  });
  beforeEach(() => {
    state.queue = [];
    state.finished = [];
    state.applications = [];
    state.submits = 0;
    state.sendsLeft = 5;
    state.autoSend = "safe";
    state.finishFailures = 0;
    state.finishStale = false;
    state.finishCalls = 0;
    state.stamps = {};
    state.failApplied = false;
    state.onReport = undefined;
    logs = [];
    launches = 0;
  });

  // the fake server is local, so the tests allow local targets. the runner never does
  const run = (launch: () => Promise<Browser>, extra: Partial<Parameters<typeof runQueue>[0]> = {}) =>
    runQueue({ client: createClient(server.url, TEST_KEY), launch, pageScript: "", log: (line) => logs.push(line), allowPrivateTargets: true, finishDelaysMs: [0, 0, 0], ...extra });

  it("an empty queue exits cleanly without starting a browser or reporting anything", async () => {
    const worked = await run(neverLaunch);
    expect(worked).toBe(0);
    expect(launches).toBe(0);
    expect(state.finished).toEqual([]);
  });

  it("a crash still reports the request as failed, and the key never reaches the log", async () => {
    state.queue = [request("req_crash", formUrl(server.port, "/brightside/jobs/1"))];
    const worked = await run(neverLaunch);
    expect(worked).toBe(1);
    expect(state.finished).toEqual([{ id: "req_crash", status: "failed", message: "The run stopped on an error before it finished." }]);
    expect(logs.join("\n")).toContain("req_crash");
    expect(logs.join("\n")).not.toContain(TEST_KEY);
  });

  it("a linkedin address is never opened, and is left for the person to finish", async () => {
    state.queue = [request("req_linkedin", "https://www.linkedin.com/jobs/view/4242")];
    const worked = await run(neverLaunch);
    expect(worked).toBe(1);
    expect(launches).toBe(0);
    expect(state.finished[0]?.status).toBe("needs_review");
    expect(state.submits).toBe(0);
  });

  it("a loopback or private address is refused before the browser starts, unless a test allows it", async () => {
    state.queue = [request("req_local", `http://127.0.0.1:${server.port}/brightside/jobs/1`)];
    await run(neverLaunch, { allowPrivateTargets: false });
    expect(launches).toBe(0);
    expect(state.finished[0]?.status).toBe("failed");
    expect(state.finished[0]?.message).toBe("The apply link points somewhere the runner will not open.");
  });

  it("works through at most five requests in one run and leaves the rest queued", async () => {
    state.queue = Array.from({ length: 6 }, (_, index) => request(`req_${index}`, formUrl(server.port, `/brightside/jobs/${index}`)));
    const worked = await run(neverLaunch);
    expect(worked).toBe(5);
    expect(state.finished).toHaveLength(5);
    expect(state.queue).toHaveLength(1);
  });

  it("retries a finish call that fails, and the report lands on the next try", async () => {
    state.queue = [request("req_retry", formUrl(server.port, "/brightside/jobs/1"))];
    state.finishFailures = 2;
    await run(neverLaunch);
    expect(state.finished).toEqual([{ id: "req_retry", status: "failed", message: "The run stopped on an error before it finished." }]);
  });

  it("a finish the server refuses as stale counts as done and is not retried", async () => {
    state.queue = [request("req_stale", formUrl(server.port, "/brightside/jobs/1"))];
    state.finishStale = true;
    await run(neverLaunch);
    expect(state.finishCalls).toBe(1);
    expect(state.finished).toEqual([]);
    expect(logs.join("\n")).not.toContain("could not be reported");
  });

  it("gives up after the retries, and logs the id and status only", async () => {
    state.queue = [request("req_lost", formUrl(server.port, "/brightside/jobs/1"))];
    state.finishFailures = 10;
    await run(neverLaunch);
    expect(state.finished).toEqual([]);
    expect(logs).toContain("req_lost failed could not be reported to resumefit, check it there");
    expect(logs.join("\n")).not.toContain(TEST_KEY);
  });

  it("a key the server does not accept stops the run before anything is claimed", async () => {
    state.queue = [request("req_1", formUrl(server.port, "/brightside/jobs/1"))];
    const client = createClient(server.url, "rfr_wrong_key");
    await expect(runQueue({ client, launch: neverLaunch, pageScript: "", log: () => undefined })).rejects.toThrow("Not signed in.");
    expect(state.queue).toHaveLength(1);
  });
});

describe.skipIf(!HAS_CHROMIUM)("the queue in headless chromium", () => {
  let server: Awaited<ReturnType<typeof startFakeServer>>;
  let state: FakeState;
  let pageScript: string;
  // the greenhouse host is pointed at the fake server, so the fixture form loads without the internet
  const launch = () => chromium.launch({ headless: true, args: [`--host-resolver-rules=MAP job-boards.greenhouse.io 127.0.0.1`] });

  beforeAll(async () => {
    state = newState();
    server = await startFakeServer(state);
    pageScript = await buildPageScript();
  }, 120_000);
  afterAll(async () => {
    await server.close();
  });
  beforeEach(() => {
    state.queue = [];
    state.finished = [];
    state.applications = [];
    state.submits = 0;
    state.sendsLeft = 5;
    state.autoSend = "safe";
    state.probes = [];
    state.failApplied = false;
    state.finishFailures = 0;
    state.finishStale = false;
    state.finishCalls = 0;
    state.stamps = {};
    state.onReport = undefined;
  });

  const run = (extra: Partial<Parameters<typeof runQueue>[0]> = {}) =>
    runQueue({ client: createClient(server.url, TEST_KEY), launch, pageScript, log: () => undefined, allowPrivateTargets: true, finishDelaysMs: [0, 0, 0], ...extra });

  it("a claimed application is filled, sent and reported as applied", async () => {
    state.queue = [request("req_applied", formUrl(server.port, "/brightside/jobs/4242"))];
    const worked = await run();
    expect(worked).toBe(1);
    expect(state.submits).toBe(1);
    expect(state.finished).toEqual([{ id: "req_applied", status: "applied", message: "Sent the application." }]);
    // the run reports what it filled before it sends, then reports the send itself, so the last report is the applied one
    expect(state.applications.at(-1)?.status).toBe("applied");
    expect(state.applications.at(-1)?.sentBy).toBe("auto");
  }, 120_000);

  it("with no sends left the form is filled, nothing is submitted, and it is left for the person", async () => {
    state.sendsLeft = 0;
    state.queue = [request("req_no_sends", formUrl(server.port, "/brightside/jobs/4243"))];
    await run();
    expect(state.submits).toBe(0);
    expect(state.finished[0]?.status).toBe("needs_review");
    expect(state.finished[0]?.message).toContain("number of applications");
    expect(state.applications[0]?.status).toBe("needs_review");
  }, 120_000);

  it("a captcha page is left for the person and never submitted", async () => {
    state.queue = [request("req_captcha", formUrl(server.port, "/brightside/jobs/captcha"))];
    await run();
    expect(state.submits).toBe(0);
    expect(state.finished[0]?.status).toBe("needs_review");
    expect(state.finished[0]?.message).toContain("captcha");
  }, 120_000);

  it("a send that lands just before the timer fires is still reported as applied, not as a timeout", async () => {
    const timers = manualTimers();
    // the stop fires while the applied report is on its way, which is after the send went through
    state.onReport = (report) => {
      if (report.status === "applied") timers.fire();
    };
    state.queue = [request("req_late", formUrl(server.port, "/brightside/jobs/4244"))];
    await run({ timers });
    expect(state.submits).toBe(1);
    expect(state.finished).toEqual([{ id: "req_late", status: "applied", message: "Sent the application." }]);
  }, 120_000);

  it("a send the tracker never took is reported applied, with a note to check the tracker", async () => {
    state.failApplied = true;
    state.queue = [request("req_tracker", formUrl(server.port, "/brightside/jobs/4245"))];
    await run();
    expect(state.submits).toBe(1);
    expect(state.finished).toEqual([{ id: "req_tracker", status: "applied", message: "Sent, but the tracker did not update, check it." }]);
  }, 120_000);

  it("a hostile page that wraps the runner function and fetch sees none of the profile or the resume", async () => {
    state.queue = [request("req_hostile", formUrl(server.port, "/brightside/jobs/hostile"))];
    await run();
    // the run still goes through, so the isolated page script answered the whole time
    expect(state.finished[0]?.status).toBe("applied");
    // the control line proves the hostile script ran on the form, so a clean report means something
    expect(state.probes).toContain("loaded");
    const seen = state.probes.join("\n");
    expect(seen).not.toContain("__rfRun set");
    expect(seen).not.toContain("jordan.lee@example.com");
    expect(seen).not.toContain("JVBERi0");
    expect(seen).not.toContain("Decline to self-identify");
  }, 120_000);
});
