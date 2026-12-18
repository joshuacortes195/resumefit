import { describe, expect, it } from "vitest";
import type { ApplicationReport } from "./api";
import type { FillSource } from "./pipeline";
import { runApplication, type RunHooks } from "./runner";
import type { Account, PageInfo, PageRequest, Profile } from "./types";

// a greenhouse page with an empty form that is ready to send, and a confirmation once submit was pressed
function pageFor(submitted: boolean): PageInfo {
  return {
    url: "https://job-boards.greenhouse.io/acme/jobs/1",
    job: null,
    linkedinProfile: false,
    ats: { id: "greenhouse", name: "Greenhouse" },
    hasForm: true,
    multiPage: false,
    fields: [],
    captcha: false,
    confirmed: submitted,
    fillBlocked: false,
  };
}

// an account that may send, with a daily number left
const ACCOUNT: Account = {
  user: { email: "jordan.lee@example.com", name: "Jordan Lee" },
  resumes: [],
  sendsLeft: 5,
  profile: { autoSend: "safe", dailySendCap: 10 } as Profile,
};

// no files or saved answers are needed for this form, so the sources just fail if anything asks
const NO_SOURCE: FillSource = {
  resumeFile: () => Promise.reject(new Error("no resume in this test")),
  coverLetterFile: () => Promise.reject(new Error("no cover letter in this test")),
  answer: () => Promise.reject(new Error("no answers in this test")),
};

// runs one application where the applied report fails the first few times it is sent
async function runWithReports(failures: number) {
  let submitted = false;
  const reports: ApplicationReport[] = [];
  let left = failures;
  const hooks: RunHooks = {
    ask: async <T>(request: PageRequest): Promise<T> => {
      if (request.type === "read-page") return pageFor(submitted) as T;
      if (request.type === "autofill") return [] as T;
      if (request.type === "submit") {
        submitted = true;
        return { pressed: true } as T;
      }
      throw new Error(`unexpected request ${request.type}`);
    },
    goTo: async () => undefined,
    report: async (report) => {
      reports.push(report);
      // the tracker is down for the first few applied reports
      if (report.status === "applied" && left > 0) {
        left--;
        throw new Error("tracker down");
      }
      return { id: "app_1" };
    },
    today: "2026-12-18",
    source: NO_SOURCE,
    pause: async () => undefined,
  };
  const outcome = await runApplication(ACCOUNT, { url: "https://job-boards.greenhouse.io/acme/jobs/1", jobId: null, resumeId: null }, hooks);
  return { outcome, reports, appliedReports: reports.filter((report) => report.status === "applied") };
}

describe("reporting a sent application", () => {
  it("reports it applied once when the tracker takes it", async () => {
    const { outcome, appliedReports } = await runWithReports(0);
    expect(outcome.sent).toBe(true);
    expect(outcome.trackerMissed).toBe(false);
    expect(appliedReports).toHaveLength(1);
  });

  it("tries the applied report once more when the first try fails, and that retry lands", async () => {
    const { outcome, appliedReports } = await runWithReports(1);
    expect(outcome.sent).toBe(true);
    expect(outcome.trackerMissed).toBe(false);
    expect(appliedReports).toHaveLength(2);
  });

  it("still says sent, but marks the tracker as not updated when both tries fail", async () => {
    const { outcome, appliedReports } = await runWithReports(2);
    expect(outcome.sent).toBe(true);
    expect(outcome.trackerMissed).toBe(true);
    expect(appliedReports).toHaveLength(2);
  });
});
