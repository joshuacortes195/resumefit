import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as trackerGet } from "@/app/api/dashboard/tracker/route";
import { POST as ingestPost } from "@/app/api/email/ingest/route";
import { GET as meGet } from "@/app/api/ext/me/route";
import { getDb, schema } from "@/db";
import { createDashboardToken } from "@/lib/data/dashboard-token";
import { createExtensionToken } from "@/lib/data/extension";
import { RATE_LIMITS } from "@/lib/rate-limit";

const since = () => encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString());

// a dashboard read, an email sent in and an extension call, each from a given connection with a given key
const dashboardRead = (ip: string, token: string) => trackerGet(new Request(`https://resumefit.test/api/dashboard/tracker?since=${since()}`, { headers: { authorization: `Bearer ${token}`, "x-real-ip": ip } }));
const emailSend = (ip: string, token: string) => ingestPost(new Request("https://resumefit.test/api/email/ingest", { method: "POST", headers: { authorization: `Bearer ${token}`, "x-real-ip": ip }, body: "{}" }));
const extCall = (ip: string, token: string) => meGet(new Request("https://resumefit.test/api/ext/me", { headers: { authorization: `Bearer ${token}`, "x-real-ip": ip } }), { params: Promise.resolve({}) });

// a person with a dashboard key and an extension key
async function person() {
  const db = await getDb();
  const id = randomUUID();
  await db.insert(schema.users).values({ id, email: `badkey-${id}@example.com` });
  return { dashboard: await createDashboardToken(id), extension: await createExtensionToken(id) };
}

afterEach(() => vi.useRealTimers());

describe("wrong keys from one connection", () => {
  it("are let through as plain refusals up to the limit, then the connection is turned away for 15 minutes, right key or not", async () => {
    const pat = await person();
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const ip = "203.0.113.50";
    // the dashboard and email addresses share one count per connection
    for (let i = 0; i < RATE_LIMITS["bad-key"] / 2; i += 1) expect((await dashboardRead(ip, `rfd_guess-${i}`)).status).toBe(401);
    for (let i = 0; i < RATE_LIMITS["bad-key"] / 2; i += 1) expect((await emailSend(ip, `rfe_guess-${i}`)).status).toBe(401);
    const blocked = await dashboardRead(ip, pat.dashboard);
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toMatch(/Too many wrong keys/);
    // another connection is not slowed down
    expect((await dashboardRead("203.0.113.51", pat.dashboard)).status).toBe(200);
    // after the window the right key works again
    vi.setSystemTime(start + 15 * 60_000 + 1000);
    expect((await dashboardRead(ip, pat.dashboard)).status).toBe(200);
  });

  it("are counted on the extension's addresses too", async () => {
    const pat = await person();
    const ip = "203.0.113.60";
    for (let i = 0; i < RATE_LIMITS["bad-key"]; i += 1) expect((await extCall(ip, `rf_guess-${i}`)).status).toBe(401);
    expect((await extCall(ip, pat.extension)).status).toBe(429);
    expect((await extCall("203.0.113.61", pat.extension)).status).toBe(200);
  });

  it("does not count a request that sent no key at all", async () => {
    const ip = "203.0.113.70";
    for (let i = 0; i < RATE_LIMITS["bad-key"] + 5; i += 1) expect((await dashboardRead(ip, "")).status).toBe(401);
    const pat = await person();
    expect((await dashboardRead(ip, pat.dashboard)).status).toBe(200);
  });
});
