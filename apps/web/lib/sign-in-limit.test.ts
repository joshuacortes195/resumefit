import { afterEach, describe, expect, it, vi } from "vitest";

// the sign in service, so the test can count the emails that really went out
const otp = vi.hoisted(() => vi.fn(async () => ({ error: null })));

// the sign in action with everything around it faked except the real rate limit counter
async function loadSignIn() {
  vi.resetModules();
  vi.doMock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "198.51.100.7" }), cookies: async () => ({ set: () => undefined }) }));
  vi.doMock("@/lib/auth", () => ({ authMode: () => "hosted" }));
  vi.doMock("@/lib/data/users", () => ({ emailKnown: async () => true, inviteProblem: async () => null, isOwnerEmail: () => false, noUsersYet: async () => false }));
  vi.doMock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { signInWithOtp: otp } }) }));
  return (await import("@/app/actions/auth")).signInWithEmail;
}

// a filled in sign in form
function formFor(email: string) {
  const form = new FormData();
  form.set("email", email);
  form.set("invite", "");
  return form;
}

afterEach(() => {
  vi.useRealTimers();
  otp.mockClear();
});

describe("sign in emails to one address", () => {
  it("sends at most 3 an hour, then lets more through once the hour is up", async () => {
    const signIn = await loadSignIn();
    const start = new Date("2026-12-06T10:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(start);
    for (let i = 0; i < 3; i += 1) expect(await signIn({}, formFor("flood@example.com"))).toEqual({ sent: "flood@example.com" });
    // the fourth one in the hour sends nothing, even 40 minutes later. while invites are on the form still says "sent", so it can't be used to find members
    vi.setSystemTime(new Date(start.getTime() + 40 * 60_000));
    await signIn({}, formFor("flood@example.com"));
    expect(otp).toHaveBeenCalledTimes(3);
    // another address is counted on its own
    expect(await signIn({}, formFor("other@example.com"))).toEqual({ sent: "other@example.com" });
    expect(otp).toHaveBeenCalledTimes(4);
    // after the hour it works again
    vi.setSystemTime(new Date(start.getTime() + 61 * 60_000));
    expect(await signIn({}, formFor("flood@example.com"))).toEqual({ sent: "flood@example.com" });
    expect(otp).toHaveBeenCalledTimes(5);
  });
});
