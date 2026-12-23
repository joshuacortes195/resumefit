import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createScan } from "@/lib/data/scans";
import { getCurrentUser } from "@/lib/auth";
import { readResumeFile } from "@/lib/files";
import { heavyPdf, messyPdf, plainDocx, singleColumnPdf, tableDocx } from "@/lib/files/fixtures";
import { toReportData } from "@/lib/report-data";
import { SAMPLE_COMPANY, SAMPLE_JD, SAMPLE_JOB_TITLE, SAMPLE_RESUME } from "@/lib/sample-scan";
import { startGuestScan } from "./client";
import { cutNetwork } from "./cut-network";
import { clearGuestScan, hasGuestScan, loadGuestScan, saveGuestScan } from "./saved";
import { GuestError, runGuestScan, type GuestInput, type GuestResume } from "./scan";

// a guest scan of the sample job, with whatever resume a test brings
const input = (resume: GuestResume, changes: Partial<GuestInput> = {}): GuestInput => ({ jdText: SAMPLE_JD, jobTitle: SAMPLE_JOB_TITLE, company: SAMPLE_COMPANY, jobUrl: "", today: new Date().toISOString(), example: false, resume, ...changes });
const pasted = (text: string): GuestResume => ({ kind: "text", text, layout: null });
const dropped = (bytes: Uint8Array, name: string): GuestResume => ({ kind: "file", bytes, name });

describe("the score without an account", () => {
  it("is the same report a signed in scan saves, for pasted text and for files", async () => {
    const user = await getCurrentUser();
    const files = [
      [await singleColumnPdf(), "Jordan-Lee-Resume.pdf"],
      [await messyPdf(), "resume final (2).pdf"],
      [await plainDocx(), "Jordan-Lee-Resume.docx"],
      [await tableDocx(), "resume.docx"],
    ] as const;
    const cases = [
      { resume: pasted(SAMPLE_RESUME), text: SAMPLE_RESUME.trim(), layout: null },
      ...(await Promise.all(files.map(async ([bytes, name]) => ({ resume: dropped(bytes, name), ...(await readResumeFile(bytes, name)) })))),
    ];
    for (const { resume, text, layout } of cases) {
      const guest = (await runGuestScan(input(resume, { jobUrl: "https://boards.greenhouse.io/brightside/jobs/1" }), readResumeFile)).data;
      const saved = toReportData(await createScan(user.id, { resumeId: null, resumeText: text, layout, jdText: SAMPLE_JD.trim(), jobTitle: SAMPLE_JOB_TITLE, company: SAMPLE_COMPANY, jobUrl: "https://boards.greenhouse.io/brightside/jobs/1" }), null);
      // everything but the row's own id and the moment it was made
      const strip = ({ id: _id, createdAt: _at, ...rest }: typeof guest) => JSON.parse(JSON.stringify(rest));
      expect(strip(guest)).toEqual(strip(saved));
    }
  });

  it("scores the same again from what a refresh keeps, file layout included", async () => {
    const first = await runGuestScan(input(dropped(await messyPdf(), "resume.pdf")), readResumeFile);
    const kept = JSON.parse(JSON.stringify(first.input)) as GuestInput;
    const again = await runGuestScan(kept, () => Promise.reject(new Error("no file to read")));
    expect(again.data).toEqual(first.data);
    expect(again.data.hasLayout).toBe(true);
  });
});

describe("what a guest is told when something is off", () => {
  const problem = (changes: Partial<GuestInput>, resume: GuestResume = pasted(SAMPLE_RESUME)) => runGuestScan(input(resume, changes), readResumeFile).then(() => "no problem", (error: unknown) => (error instanceof GuestError ? error.message : `not ours: ${error}`));

  it("uses the server's own limits and words", async () => {
    expect(await problem({ jdText: "   " })).toBe("Paste the job description first.");
    expect(await problem({ jdText: "too short" })).toMatch(/looks too short/);
    expect(await problem({ jdText: "x".repeat(60_001) })).toMatch(/too long/);
    expect(await problem({ jobUrl: "javascript:alert(1)" })).toMatch(/link does not look right/);
    expect(await problem({}, pasted("hi"))).toMatch(/looks too short/);
    expect(await problem({}, pasted("x".repeat(60_001)))).toMatch(/too long/);
    expect(await problem({}, dropped(new TextEncoder().encode("not a pdf"), "resume.pdf"))).toMatch(/only read PDF and DOCX/);
    expect(await problem({}, dropped(new Uint8Array(5 * 1024 * 1024), "resume.pdf"))).toMatch(/4 MB/);
    expect(await problem({}, dropped(heavyPdf(1), "resume.pdf"))).toMatch(/far more work/);
  });

  it("never shows an error from inside a reader", async () => {
    const message = await runGuestScan(input(dropped(new Uint8Array(1), "a.pdf")), () => Promise.reject(new TypeError("x is undefined at reader.js:1"))).catch((error: Error) => error.message);
    expect(message).toMatch(/could not read this file/);
  });
});

describe("the worker's network", () => {
  it("is gone for good once it is cut", () => {
    const world: Record<string, unknown> = { fetch: () => "out", WebSocket: class {}, importScripts: () => {}, postMessage: () => "page" };
    cutNetwork(world);
    expect([world.fetch, world.WebSocket, world.importScripts]).toEqual([undefined, undefined, undefined]);
    // nothing can put it back, and talking to the page still works
    expect(() => Object.defineProperty(world, "fetch", { value: () => "out" })).toThrow();
    expect((world.postMessage as () => string)()).toBe("page");
  });
});

describe("a scan kept for a refresh", () => {
  let box: Map<string, string>;
  beforeEach(() => {
    box = new Map();
    vi.stubGlobal("sessionStorage", { getItem: (key: string) => box.get(key) ?? null, setItem: (key: string, value: string) => void box.set(key, value), removeItem: (key: string) => void box.delete(key) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("comes back as it was, and is gone after clear", () => {
    const scan = input(pasted(SAMPLE_RESUME)) as Parameters<typeof saveGuestScan>[0];
    saveGuestScan(scan);
    expect(loadGuestScan()).toEqual(scan);
    clearGuestScan();
    expect(hasGuestScan()).toBe(false);
    expect(box.size).toBe(0);
  });

  it("ignores anything that is not one of ours, and does without storage", () => {
    for (const junk of ["{", "null", "[]", '{"jdText":1}', JSON.stringify(input(dropped(new Uint8Array(1), "a.pdf"))), JSON.stringify(input(pasted("x"), { today: "never" }))]) {
      box.set("resumefit-guest-scan", junk);
      expect(loadGuestScan(), junk).toBeNull();
    }
    vi.stubGlobal("sessionStorage", undefined);
    expect(() => saveGuestScan(input(pasted("x")) as Parameters<typeof saveGuestScan>[0])).not.toThrow();
    expect(loadGuestScan()).toBeNull();
  });
});

describe("the clock on a scan", () => {
  // a worker that says only what a test tells it to
  class FakeWorker {
    static last: FakeWorker;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { preventDefault: () => void }) => void) | null = null;
    terminate = vi.fn();
    postMessage = vi.fn();
    constructor() {
      FakeWorker.last = this;
    }
  }
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", FakeWorker);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("stops a file that never finishes after ten seconds, whatever it posts in between", async () => {
    const scan = startGuestScan(input(dropped(new Uint8Array(1), "a.pdf"))).catch((error: Error) => error.message);
    FakeWorker.last.onmessage?.({ data: { state: "started" } });
    await vi.advanceTimersByTimeAsync(9000);
    // the pdf library's own hello is not a reply, and buys no time
    FakeWorker.last.onmessage?.({ data: { action: "ready" } });
    expect(FakeWorker.last.terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(await scan).toMatch(/far more work to read/);
    expect(FakeWorker.last.terminate).toHaveBeenCalled();
  });

  it("says so when the scanner cannot load, and stops when the page is cleared", async () => {
    const broken = startGuestScan(input(pasted("x"))).catch((error: Error) => error.message);
    FakeWorker.last.onerror?.({ preventDefault: () => {} });
    expect(await broken).toMatch(/could not load/);

    const control = new AbortController();
    const stopped = startGuestScan(input(pasted("x")), { signal: control.signal }).catch((error: Error) => error.name);
    control.abort();
    expect(await stopped).toBe("AbortError");
    expect(FakeWorker.last.terminate).toHaveBeenCalled();
  });
});
