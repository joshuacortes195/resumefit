// talks to resumefit over plain fetch. the calls match the extension's api.ts, with the runner key on every one
import type { ApplicationReport } from "../../extension/src/lib/api";
import type { FillSource } from "../../extension/src/lib/pipeline";
import type { Account, FileData } from "../../extension/src/lib/types";

// what the server hands the runner for one application
export type ClaimedRequest = { id: string; url: string; jobId: string | null; resumeId: string | null; title: string | null; company: string | null; claimedAt: string };

// how a run reports back to the server
export type Finish = "applied" | "needs_review" | "failed";

// a failed call, with a message that can be shown as is
export class RunnerError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

// how long one call may take before it counts as failed
const CALL_TIMEOUT_MS = 30_000;

// everything the runner asks of resumefit. source is the shape the extension's pipeline fills from
export type RunnerClient = {
  claim: () => Promise<ClaimedRequest | null>;
  finish: (id: string, claimedAt: string, status: Finish, message: string) => Promise<void>;
  me: () => Promise<Account>;
  report: (report: ApplicationReport) => Promise<unknown>;
  source: FillSource;
};

// builds a client for one runner key. the fetch can be swapped out in tests
export function createClient(baseUrl: string, key: string, fetchImpl: typeof fetch = fetch): RunnerClient {
  // one call to resumefit with the key on it. a failed one throws with the server's message
  async function call<T>(path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch {
      throw new RunnerError("Could not reach ResumeFit.", 0);
    }
    const data = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new RunnerError(data.error ?? `ResumeFit answered ${response.status}.`, response.status);
    return data;
  }

  return {
    // the oldest queued application, or null when the queue is empty
    claim: async () => (await call<{ request: ClaimedRequest | null }>("/api/runner/claim", {})).request,
    // sends the claim stamp back unchanged. a 409 means the request was already finished or taken over, so it counts as done
    finish: async (id, claimedAt, status, message) => {
      try {
        await call("/api/runner/finish", { id, claimedAt, status, message });
      } catch (error) {
        if (error instanceof RunnerError && error.status === 409) return;
        throw error;
      }
    },
    me: () => call<Account>("/api/ext/me"),
    report: (report) => call<{ id: string }>("/api/ext/applications", report),
    source: {
      resumeFile: (id: string) => call<FileData>(`/api/ext/resumes/${encodeURIComponent(id)}/file`),
      coverLetterFile: (jobId: string) => call<FileData>(`/api/ext/cover-letter?jobId=${encodeURIComponent(jobId)}`),
      answer: (input) => call<{ answer: string; source: "saved" | "ai"; remaining?: number | null }>("/api/ext/answer", input),
      // only an answer the person gave before. null when there is none, and nothing is drafted
      savedAnswer: (input) => call<{ answer: string | null }>("/api/ext/answer", { ...input, jdText: "", savedOnly: true }),
    },
  };
}
