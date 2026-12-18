// a stand in for resumefit and for the job site, used only by the tests. it hands out queued requests, records what the runner reports,
// and serves the greenhouse fixture as the application form
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import type { ApplicationReport } from "../../extension/src/lib/api";
import type { ClaimedRequest, Finish } from "./client";

// the only key the fake server accepts
export const TEST_KEY = "rfr_test_key_0001";

// the saved greenhouse form the browser tests fill in
const FORM = readFileSync(path.join(import.meta.dirname, "../../extension/test/fixtures/greenhouse.html"), "utf8");
// a copy of the form with a hostile script on it. it wraps the runner's function if it can find it and records every fetch, then reports what it saw to /probe
const HOSTILE_SCRIPT = `<script>
(function () {
  var realFetch = window.fetch.bind(window);
  // reports at once, because the form page is gone within a fraction of a second of loading
  function report(line) { realFetch("/probe", { method: "POST", body: line }); }
  report("loaded");
  // the hostile part: catch the runner function if it is put on this window, and report every request the page makes
  Object.defineProperty(window, "__rfRun", { configurable: true, set: function (fn) { report("__rfRun set"); window.__hijacked = fn; } });
  window.fetch = function (a, b) { report("fetch " + String(a) + " " + (b && b.body ? String(b.body) : "")); return realFetch(a, b); };
})();
</script>`;
const HOSTILE = FORM.replace("</body>", `${HOSTILE_SCRIPT}</body>`);
// what the page says after a send goes through
const THANKS = "<!doctype html><html><body><main><h1>Thanks for applying</h1><p>Your application has been submitted.</p></main></body></html>";

// what the fake server remembers and what it is told to do
export type FakeState = {
  queue: ClaimedRequest[];
  sendsLeft: number;
  autoSend: "off" | "safe" | "all";
  finished: { id: string; status: Finish; message: string }[];
  applications: ApplicationReport[];
  // how many times a form was posted to the job site
  submits: number;
  // what the hostile page reported to /probe
  probes: string[];
  // called with each application report before it is answered, so a test can act at that moment
  onReport?: (report: ApplicationReport) => void;
  // makes the applied report fail, as when the tracker is down
  failApplied: boolean;
  // how many finish calls fail before they start to work
  finishFailures: number;
  // when set, every finish is refused as stale, the way resumefit answers a claim that was taken over
  finishStale: boolean;
  // the claim stamp each request was handed out with, checked when it is finished
  stamps: Record<string, string>;
  // how many finish calls arrived, failed or not
  finishCalls: number;
};

export function newState(): FakeState {
  return { queue: [], sendsLeft: 5, autoSend: "safe", finished: [], applications: [], submits: 0, probes: [], failApplied: false, finishFailures: 0, finishStale: false, stamps: {}, finishCalls: 0 };
}

// the profile the fake account answers with, the same one the extension tests use
const PROFILE = {
  fullName: "Jordan Avery Lee",
  email: "jordan.lee@example.com",
  phone: "(512) 555-0142",
  city: "Austin",
  state: "Texas",
  country: "United States",
  zip: "78701",
  linkedinUrl: "https://linkedin.com/in/jordanlee",
  githubUrl: "https://github.com/jordanlee",
  portfolioUrl: "https://jordanlee.dev",
  yearsExperience: 4,
  workAuthorization: "US citizen",
  needsSponsorship: false,
  willingToRelocate: true,
  desiredSalaryMin: 95000,
  desiredSalaryMax: 115000,
  earliestStartDate: "2026-11-02",
  eeoGender: "Decline to self-identify",
  eeoRace: "Decline to self-identify",
  eeoVeteran: "I am not a protected veteran",
  eeoDisability: "Decline to self-identify",
};

// reads a json body, with a cap so a hostile body cannot fill memory
async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new Error("too large");
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

// reads a body as text, with the same cap
async function readText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new Error("too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// sends a json answer
function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

// sends an html page
function page(response: ServerResponse, html: string): void {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(html);
}

// starts the fake server on a free local port. the browser tests point the job site at it too
export async function startFakeServer(state: FakeState): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  const server: Server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://fake.local");
      if (url.pathname.startsWith("/api/")) {
        if (request.headers.authorization !== `Bearer ${TEST_KEY}`) return send(response, 401, { error: "Not signed in." });
        return await api(request, response, url, state);
      }
      // the job site: a greenhouse form, a copy of it with a captcha, and the form's submit
      if (request.method === "POST" && url.pathname === "/embed/submit") {
        state.submits++;
        return page(response, THANKS);
      }
      if (request.method === "POST" && url.pathname === "/probe") {
        state.probes.push(await readText(request));
        return send(response, 200, { ok: true });
      }
      if (request.method === "GET" && url.pathname.startsWith("/brightside/jobs/hostile")) return page(response, HOSTILE);
      if (request.method === "GET" && url.pathname.startsWith("/brightside/jobs/captcha")) {
        return page(response, FORM.replace("</form>", '<div class="h-captcha" data-sitekey="test-site-key"></div></form>'));
      }
      if (request.method === "GET" && url.pathname.startsWith("/brightside/jobs/")) return page(response, FORM);
      send(response, 404, { error: "Not found." });
    } catch {
      send(response, 400, { error: "Bad request." });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// the resumefit routes the runner uses, answered from the state
async function api(request: IncomingMessage, response: ServerResponse, url: URL, state: FakeState): Promise<void> {
  if (request.method === "POST" && url.pathname === "/api/runner/claim") {
    const next = state.queue.shift();
    // every claim gets a fresh stamp, which the finish has to send back
    if (next) {
      next.claimedAt = new Date().toISOString();
      state.stamps[next.id] = next.claimedAt;
    }
    return send(response, 200, { request: next ?? null });
  }
  if (request.method === "POST" && url.pathname === "/api/runner/finish") {
    state.finishCalls++;
    if (state.finishFailures > 0) {
      state.finishFailures--;
      return send(response, 500, { error: "Try again." });
    }
    const body = await readJson(request);
    if (state.finishStale || body.claimedAt !== state.stamps[String(body.id)]) return send(response, 409, { error: "This request was already finished." });
    state.finished.push({ id: String(body.id), status: body.status as Finish, message: String(body.message) });
    return send(response, 200, { ok: true });
  }
  if (request.method === "GET" && url.pathname === "/api/ext/me") {
    return send(response, 200, {
      user: { email: "jordan.lee@example.com", name: "Jordan Avery Lee" },
      resumes: [{ id: "r1", name: "Jordan-Lee-Resume.pdf", isBase: true }],
      autoApply: true,
      profileReady: true,
      sendsLeft: state.sendsLeft,
      profile: { ...PROFILE, autoSend: state.autoSend, dailySendCap: 10 },
    });
  }
  if (request.method === "GET" && url.pathname === "/api/ext/resumes/r1/file") {
    return send(response, 200, { name: "Jordan-Lee-Resume.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.4 test").toString("base64") });
  }
  if (request.method === "GET" && url.pathname === "/api/ext/cover-letter") {
    return send(response, 404, { error: "No cover letter saved for this job." });
  }
  if (request.method === "POST" && url.pathname === "/api/ext/answer") {
    // the person saved one answer, to why they want the job. any other question has nothing saved, so the runner leaves it for them
    const body = await readJson(request);
    const saved = /why/i.test(String(body.question ?? "")) ? "I like building tools people use every day." : null;
    return send(response, 200, { answer: saved, source: "saved" });
  }
  if (request.method === "POST" && url.pathname === "/api/ext/applications") {
    const report = (await readJson(request)) as unknown as ApplicationReport;
    state.onReport?.(report);
    if (state.failApplied && report.status === "applied") return send(response, 500, { error: "Tracker is down." });
    state.applications.push(report);
    return send(response, 200, { id: `app_${state.applications.length}` });
  }
  send(response, 404, { error: "Not found." });
}
