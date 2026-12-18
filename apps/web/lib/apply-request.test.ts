import { describe, expect, it } from "vitest";
import { applySchema, blockedApplyHost, finishSchema } from "@/lib/apply-request";
import { dispatchConfig, dispatchRunner } from "@/lib/runner-dispatch";

// a valid run as the dashboard sends it
const good = { url: "https://boards.greenhouse.io/acme/jobs/42", title: "Robotics Software Intern", company: "Acme", resumeId: "5b0c3a4e-9d1f-4c2a-8e7b-1a2b3c4d5e6f" };

describe("which job sites auto apply refuses", () => {
  it("refuses linkedin and indeed on any subdomain", () => {
    for (const url of ["https://www.linkedin.com/jobs/view/1", "https://linkedin.com/x", "https://uk.indeed.com/viewjob?jk=1", "https://www.indeed.com/a"]) expect(blockedApplyHost(url)).toBe(true);
  });

  it("allows other sites, including look alikes", () => {
    for (const url of ["https://boards.greenhouse.io/acme/jobs/1", "https://jobs.lever.co/acme/1", "https://notlinkedin.com/x", "https://linkedin.com.evil.example/x"]) expect(blockedApplyHost(url)).toBe(false);
  });

  it("refuses an address that does not parse", () => {
    expect(blockedApplyHost("not a url")).toBe(true);
  });

  it("only takes https, so plain http and other schemes are refused", () => {
    for (const url of ["http://boards.greenhouse.io/acme/jobs/1", "ftp://boards.greenhouse.io/x", "javascript:alert(1)", "file:///etc/passwd"]) expect(blockedApplyHost(url)).toBe(true);
  });

  it("refuses a login inside the address", () => {
    expect(blockedApplyHost("https://user:pass@boards.greenhouse.io/x")).toBe(true);
    expect(blockedApplyHost("https://user@boards.greenhouse.io/x")).toBe(true);
  });

  it("refuses local names and single word hosts", () => {
    for (const url of ["https://localhost/x", "https://app.localhost/x", "https://printer.local/x", "https://db.internal/x", "https://intranet/x", "https://metadata/x", "https://box.localdomain/x"]) expect(blockedApplyHost(url)).toBe(true);
  });

  it("refuses ip literals in loopback, private, link local, carrier nat, multicast and reserved ranges", () => {
    for (const url of [
      "https://127.0.0.1/x",
      "https://0.0.0.0/x",
      "https://10.0.0.5/x",
      "https://172.16.4.2/x",
      "https://172.31.255.255/x",
      "https://192.168.1.1/x",
      "https://169.254.169.254/latest/meta-data",
      "https://100.64.0.1/x",
      "https://100.127.255.255/x",
      "https://224.0.0.1/x",
      "https://255.255.255.255/x",
    ])
      expect(blockedApplyHost(url), url).toBe(true);
  });

  it("refuses the same internal addresses written as a plain number or a hex number", () => {
    expect(blockedApplyHost("https://2130706433/x")).toBe(true);
    expect(blockedApplyHost("https://0x7f000001/x")).toBe(true);
    expect(blockedApplyHost("https://0xa9fea9fe/x")).toBe(true);
  });

  it("refuses ipv6 literals, loopback, link local, unique local and mapped addresses", () => {
    for (const url of ["https://[::1]/x", "https://[::]/x", "https://[fe80::1]/x", "https://[fd00::1]/x", "https://[::ffff:127.0.0.1]/x", "https://[2606:4700::1111]/x"]) expect(blockedApplyHost(url), url).toBe(true);
  });

  it("allows public ip addresses, including ones next to the private ranges", () => {
    for (const url of ["https://8.8.8.8/x", "https://172.32.0.1/x", "https://100.128.0.1/x", "https://172.15.255.255/x"]) expect(blockedApplyHost(url), url).toBe(false);
  });

  it("refuses an address over 2000 characters", () => {
    expect(blockedApplyHost(`https://boards.greenhouse.io/${"a".repeat(2000)}`)).toBe(true);
    expect(blockedApplyHost(`https://boards.greenhouse.io/${"a".repeat(1900)}`)).toBe(false);
    expect(applySchema.safeParse({ ...good, url: `https://boards.greenhouse.io/${"a".repeat(2000)}` }).success).toBe(false);
  });
});

describe("what the dashboard can queue", () => {
  it("takes a full job link and trims the text", () => {
    const parsed = applySchema.parse({ ...good, title: "  Robotics Software Intern  ", company: "" });
    expect(parsed.title).toBe("Robotics Software Intern");
    expect(parsed.company).toBeNull();
  });

  it("only takes http and https links", () => {
    for (const url of ["ftp://example.com/job", "javascript:alert(1)", "example.com/job", ""]) expect(applySchema.safeParse({ ...good, url }).success).toBe(false);
  });

  it("caps the title and company length", () => {
    expect(applySchema.safeParse({ ...good, title: "x".repeat(201) }).success).toBe(false);
    expect(applySchema.safeParse({ ...good, title: "" }).success).toBe(false);
    expect(applySchema.safeParse({ ...good, company: "x".repeat(201) }).success).toBe(false);
    expect(applySchema.safeParse({ ...good, title: "x".repeat(200) }).success).toBe(true);
  });

  it("needs a real resume id and no extra fields", () => {
    expect(applySchema.safeParse({ ...good, resumeId: "not-an-id" }).success).toBe(false);
    expect(applySchema.safeParse({ ...good, status: "applied" }).success).toBe(false);
  });
});

describe("what the runner reports back", () => {
  it("takes applied, needs_review and failed only", () => {
    const stamp = "2026-12-18T10:00:00.000Z";
    for (const status of ["applied", "needs_review", "failed"]) expect(finishSchema.safeParse({ id: "5b0c3a4e-9d1f-4c2a-8e7b-1a2b3c4d5e6f", claimedAt: stamp, status }).success).toBe(true);
    expect(finishSchema.safeParse({ id: "5b0c3a4e-9d1f-4c2a-8e7b-1a2b3c4d5e6f", claimedAt: stamp, status: "canceled" }).success).toBe(false);
  });

  it("shortens a long message rather than refusing it", () => {
    const parsed = finishSchema.parse({ id: "5b0c3a4e-9d1f-4c2a-8e7b-1a2b3c4d5e6f", claimedAt: "2026-12-18T10:00:00.000Z", status: "failed", message: "m".repeat(900) });
    expect(parsed.message?.length).toBe(500);
  });

  it("needs the claim stamp, and reads it as a moment in time", () => {
    const base = { id: "5b0c3a4e-9d1f-4c2a-8e7b-1a2b3c4d5e6f", status: "failed" };
    expect(finishSchema.safeParse(base).success).toBe(false);
    expect(finishSchema.safeParse({ ...base, claimedAt: "not a time" }).success).toBe(false);
    expect(finishSchema.parse({ ...base, claimedAt: "2026-12-18T10:00:00.000Z" }).claimedAt).toEqual(new Date("2026-12-18T10:00:00.000Z"));
  });
});

describe("the dispatch settings", () => {
  it("is off unless both the token and an owner/name repo are set", () => {
    expect(dispatchConfig({})).toBeNull();
    expect(dispatchConfig({ RUNNER_DISPATCH_TOKEN: "github_pat_x" })).toBeNull();
    expect(dispatchConfig({ RUNNER_REPO: "owner/apply-runner" })).toBeNull();
    expect(dispatchConfig({ RUNNER_DISPATCH_TOKEN: "github_pat_x", RUNNER_REPO: "not a repo" })).toBeNull();
    expect(dispatchConfig({ RUNNER_DISPATCH_TOKEN: "github_pat_x", RUNNER_REPO: "owner/apply-runner" })).toEqual({ token: "github_pat_x", repo: "owner/apply-runner" });
  });

  it("asks github to run the workflow on main, and logs no token when it fails", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(...args);
    try {
      const ok = await dispatchRunner({ token: "github_pat_secret", repo: "owner/apply-runner" }, (async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response("nope", { status: 500 }))) as typeof fetch);
      expect(ok).toBe(false);
      expect(calls[0]?.url).toBe("https://api.github.com/repos/owner/apply-runner/actions/workflows/run.yml/dispatches");
      expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ ref: "main" });
      expect(JSON.stringify(logged)).not.toContain("github_pat_secret");
    } finally {
      console.error = original;
    }
  });

  it("gives false instead of throwing when github cannot be reached", async () => {
    const original = console.error;
    console.error = () => undefined;
    try {
      expect(await dispatchRunner({ token: "t", repo: "o/r" }, (async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch)).toBe(false);
    } finally {
      console.error = original;
    }
  });
});
