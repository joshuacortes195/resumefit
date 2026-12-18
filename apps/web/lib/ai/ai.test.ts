import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { like } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { decrypt, encrypt } from "@/lib/ai/crypto";
import { jdHints } from "@/lib/ai/jd";
import { DAILY_CAPS, GLOBAL_DAILY_CAP, logUsage, remainingToday, usedToday, USER_DAILY_CAP, userCapReached } from "@/lib/ai/limits";
import { jdExtractionSchema, type JdExtraction } from "@/lib/ai/prompts/jd-extraction";
import { tidy } from "@/lib/ai/prompts/style";
import { errorDetail, groqCall, isModelProblem, ProviderError, type ProviderRequest } from "@/lib/ai/providers";
import { plainProblem } from "@/lib/ai/status";
import { redact, redactor } from "@/lib/ai/redact";
import { plainAnswer, plainPunctuation } from "@/lib/ai/clean";
import { AiBusyError, AiLimitError, AiUnavailableError, clearBreakers, generateJSON, generateText, type ReadyProvider } from "@/lib/ai/router";
import { getCurrentUser } from "@/lib/auth";
import { createScan } from "@/lib/data/scans";

const shape = z.object({ answer: z.string(), score: z.number() });

// each test starts with no model being rested, so one test's failures never change who the next one asks
beforeEach(async () => {
  await clearBreakers();
  // and with no burst counted against the test user, so a test that makes a few calls is not turned away for the ones before it
  const db = await getDb();
  await db.delete(schema.appSettings).where(like(schema.appSettings.key, "rate:%"));
});

// a fake provider that plays back a list of replies and remembers what it was asked
function fake(name: ReadyProvider["name"], replies: (string | Error)[]): ReadyProvider & { requests: ProviderRequest[] } {
  const requests: ProviderRequest[] = [];
  return {
    name,
    model: `${name}-main`,
    fastModel: `${name}-fast`,
    requests,
    call: async (request) => {
      requests.push(request);
      const reply = replies[requests.length - 1] ?? replies.at(-1) ?? "";
      if (reply instanceof Error) throw reply;
      return { text: reply, tokensIn: 10, tokensOut: 5 };
    },
  };
}

describe("provider router", () => {
  it("uses the first provider when it answers", async () => {
    const user = await getCurrentUser();
    const gemini = fake("gemini", ['{"answer":"hi","score":1}']);
    const groq = fake("groq", ['{"answer":"no","score":2}']);
    const result = await generateJSON("bullets", { system: "s", prompt: "p" }, shape, { userId: user.id, providers: [gemini, groq] });
    expect(result).toEqual({ answer: "hi", score: 1 });
    expect(groq.requests).toHaveLength(0);
    // the shape we want is spelled out for the model
    expect(gemini.requests[0]?.system).toContain('"answer"');
    expect(gemini.requests[0]?.json).toBe(true);
  });

  it("moves on in order when a provider is rate limited, down or times out", async () => {
    const user = await getCurrentUser();
    const gemini = fake("gemini", [new ProviderError("rate limited", 429)]);
    const groq = fake("groq", [new ProviderError("server error", 503)]);
    const cloudflare = fake("cloudflare", ['{"answer":"third","score":3}']);
    const result = await generateJSON("bullets", { system: "s", prompt: "p" }, shape, { userId: user.id, providers: [gemini, groq, cloudflare] });
    expect(result.answer).toBe("third");
    expect([gemini.requests.length, groq.requests.length, cloudflare.requests.length]).toEqual([1, 1, 1]);
  });

  it("gives a bad reply one chance to be fixed, then moves on", async () => {
    const user = await getCurrentUser();
    // fixed on the second try, wrapped in a code fence for good measure
    const fixer = fake("gemini", ['{"answer": 5}', '```json\n{"answer":"fixed","score":2}\n```']);
    expect(await generateJSON("bullets", { system: "s", prompt: "p" }, shape, { userId: user.id, providers: [fixer] })).toEqual({ answer: "fixed", score: 2 });
    expect(fixer.requests[1]?.prompt).toContain("could not be used");

    // still wrong after the retry, so the next provider gets asked
    const stubborn = fake("gemini", ["not json", "still not json"]);
    const backup = fake("groq", ['{"answer":"backup","score":1}']);
    expect((await generateJSON("bullets", { system: "s", prompt: "p" }, shape, { userId: user.id, providers: [stubborn, backup] })).answer).toBe("backup");
    expect(stubborn.requests).toHaveLength(2);
  });

  it("says it is busy when every provider fails, and unavailable when there are none", async () => {
    const user = await getCurrentUser();
    const down = [fake("gemini", [new ProviderError("x", 429)]), fake("groq", [new ProviderError("x", 500)])];
    await expect(generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: down })).rejects.toThrow(AiBusyError);
    await expect(generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [] })).rejects.toThrow(AiUnavailableError);
  });

  it("counts a request nobody answered toward the day's total, but not against that one feature", async () => {
    const db = await getDb();
    const id = randomUUID();
    await db.insert(schema.users).values({ id, email: `failing-${id}@example.com` });
    const down = [fake("gemini", [new ProviderError("x", 500)])];
    const featureBefore = await remainingToday(id, "bullets");
    const totalBefore = await usedToday(undefined, id);
    for (let round = 0; round < 3; round++) await expect(generateText("bullets", { system: "s", prompt: "p" }, { userId: id, providers: down })).rejects.toThrow(AiBusyError);
    // three failed tries used none of the thirty bullet rewrites, and three of the day's total
    expect(await remainingToday(id, "bullets")).toBe(featureBefore);
    expect(await usedToday(undefined, id)).toBe(totalBefore + 3);
  });

  it("tries a provider's smaller model when the main one wants billing or is gone", async () => {
    const user = await getCurrentUser();
    // the main model asks for payment, the small one answers
    const gemini = fake("gemini", [new ProviderError("billing required", 402), "from the small model"]);
    const groq = fake("groq", ["from groq"]);
    expect(await generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [gemini, groq] })).toBe("from the small model");
    expect(gemini.requests.map((request) => request.model)).toEqual(["gemini-main", "gemini-fast"]);
    expect(groq.requests).toHaveLength(0);

    // a rate limit is about the whole provider, so the small model is not tried
    const limited = fake("gemini", [new ProviderError("slow down", 429), "never asked"]);
    expect(await generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [limited, groq] })).toBe("from groq");
    expect(limited.requests).toHaveLength(1);

    // both models gone, on to the next provider
    const gone = fake("gemini", [new ProviderError("no such model", 404), new ProviderError("no such model", 404)]);
    expect(await generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [gone, groq] })).toBe("from groq");
    expect(gone.requests).toHaveLength(2);
  });

  it("picks the fast model when asked", async () => {
    const user = await getCurrentUser();
    const gemini = fake("gemini", ["plain text"]);
    await generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [gemini], fast: true });
    expect(gemini.requests[0]?.model).toBe("gemini-fast");
  });
});

describe("resting a model that keeps failing", () => {
  it("skips a model after two failures in a row, so nobody waits on it again", async () => {
    const user = await getCurrentUser();
    const gemini = fake("gemini", [new ProviderError("This operation was aborted")]);
    const groq = fake("groq", ["fine"]);
    const options = { userId: user.id, providers: [gemini, groq] };
    await generateText("bullets", { system: "s", prompt: "p" }, options);
    await generateText("bullets", { system: "s", prompt: "p" }, options);
    expect(gemini.requests).toHaveLength(2);
    // the third request goes straight to the one that works
    expect(await generateText("bullets", { system: "s", prompt: "p" }, options)).toBe("fine");
    expect(gemini.requests).toHaveLength(2);
    expect(groq.requests).toHaveLength(3);
  });

  it("does not rest a model for being rate limited, and a good answer clears the count", async () => {
    const user = await getCurrentUser();
    const limited = fake("gemini", [new ProviderError("rate limited", 429)]);
    const groq = fake("groq", ["fine"]);
    for (let i = 0; i < 3; i += 1) await generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [limited, groq] });
    expect(limited.requests).toHaveLength(3);

    const flaky = fake("cloudflare", [new ProviderError("down", 503), "back", new ProviderError("down", 503), "back again"]);
    for (let i = 0; i < 4; i += 1) await generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [flaky, groq] });
    expect(flaky.requests).toHaveLength(4);
  });

  it("still asks a rested model when it is the only one there is", async () => {
    const user = await getCurrentUser();
    const only = fake("gemini", [new ProviderError("down", 503), new ProviderError("down", 503), "back"]);
    const options = { userId: user.id, providers: [only] };
    await expect(generateText("bullets", { system: "s", prompt: "p" }, options)).rejects.toBeInstanceOf(AiBusyError);
    await expect(generateText("bullets", { system: "s", prompt: "p" }, options)).rejects.toBeInstanceOf(AiBusyError);
    expect(await generateText("bullets", { system: "s", prompt: "p" }, options)).toBe("back");
  });
});

describe("plain punctuation", () => {
  it("swaps the characters applicant systems trip on for keyboard ones", () => {
    expect(plainPunctuation("end\u2011to\u2011end and 5\u2011person")).toBe("end-to-end and 5-person");
    expect(plainPunctuation("\u201Cquoted\u201D and it\u2019s")).toBe("\"quoted\" and it's");
    expect(plainPunctuation("non\u00A0breaking\u200B space")).toBe("non breaking space");
    expect(plainPunctuation("2023 \u2013 2025")).toBe("2023-2025");
    expect(plainPunctuation("built it \u2014 then shipped it")).toBe("built it, then shipped it");
  });

  it("cleans every piece of text inside a json answer", () => {
    expect(plainAnswer({ options: ["work\u2011order"], nested: { note: "data\u2011leakage" }, count: 2 })).toEqual({ options: ["work-order"], nested: { note: "data-leakage" }, count: 2 });
  });

  it("is applied to what the router hands back", async () => {
    const user = await getCurrentUser();
    const groq = fake("groq", ["a machine\u2011learning model"]);
    expect(await generateText("bullets", { system: "s", prompt: "p" }, { userId: user.id, providers: [groq] })).toBe("a machine-learning model");
  });
});

describe("provider errors", () => {
  it("never shows a provider's own words on the settings page", () => {
    // the two that were showing up as they came
    const gemini = '503: {"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}';
    expect(plainProblem(gemini)).toBe("It was busy or down for a moment.");
    expect(plainProblem("400: Request failed with status 400")).toBe("It would not take the request.");
    expect(plainProblem("429: Request failed with status 429 (rate_limit_exceeded: Rate limit reached for model)")).toMatch(/free limit/);
    expect(plainProblem("The operation was aborted due to timeout")).toBe("It took too long to answer.");
    expect(plainProblem("Reply did not match the expected shape: score: expected number")).toBe("It sent back an answer we could not use.");
    expect(plainProblem(null)).toBeNull();
    for (const raw of [gemini, "400: Request failed with status 400 (model_decommissioned: The model `llama-3.3-70b-versatile` has been decommissioned)", "401: API key not valid"]) {
      expect(plainProblem(raw)).not.toMatch(/[{}"`]|\d{3}|model_|llama|UNAVAILABLE/);
    }
  });

  it("reads the reason out of a provider's answer for the server log", () => {
    expect(errorDetail('{"error":{"message":"Failed to generate JSON. Please adjust your prompt.","type":"invalid_request_error","code":"json_validate_failed"}}')).toEqual({ code: "json_validate_failed", message: "Failed to generate JSON. Please adjust your prompt." });
    expect(errorDetail('{"success":false,"errors":[{"code":5007,"message":"No such model"}]}')).toEqual({ code: "5007", message: "No such model" });
    expect(errorDetail("<html>bad gateway</html>")).toEqual({});
    expect(isModelProblem(new ProviderError("Request failed with status 400 (model_decommissioned: gone)", 400, "model_decommissioned"))).toBe(true);
    expect(isModelProblem(new ProviderError("Request failed with status 400 (json_validate_failed: bad json)", 400, "json_validate_failed"))).toBe(false);
    expect(isModelProblem(new ProviderError("Request failed with status 429", 429))).toBe(false);
  });

  it("asks groq again without strict json when it turns the first try down with a 400", async () => {
    const bodies: { response_format?: unknown }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? "{}") as { response_format?: unknown };
      bodies.push(body);
      if (body.response_format) return new Response('{"error":{"message":"Failed to generate JSON","code":"json_validate_failed"}}', { status: 400 });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"answer":"yes","score":3}' } }], usage: { prompt_tokens: 4, completion_tokens: 2 } }), { status: 200 });
    }) as typeof fetch;
    try {
      const reply = await groqCall("key")({ system: "s", prompt: "p", json: true, model: "m", signal: AbortSignal.timeout(5000) });
      expect(reply.text).toBe('{"answer":"yes","score":3}');
      expect(bodies.map((body) => Boolean(body.response_format))).toEqual([true, false]);

      // a retired model is not worth a second try on the same model, and the reason travels with the error
      globalThis.fetch = (async () => new Response('{"error":{"message":"The model has been decommissioned","code":"model_decommissioned"}}', { status: 400 })) as typeof fetch;
      const failed = await groqCall("key")({ system: "s", prompt: "p", json: true, model: "old", signal: AbortSignal.timeout(5000) }).catch((error: unknown) => error);
      expect(failed).toMatchObject({ status: 400, code: "model_decommissioned" });
      expect((failed as Error).message).toContain("decommissioned");
    } finally {
      globalThis.fetch = real;
    }
  });

  it("moves to the smaller model when a provider says the main one is retired, even with a 400", async () => {
    const groq = fake("groq", [new ProviderError("Request failed with status 400 (model_decommissioned: gone)", 400, "model_decommissioned"), "from the smaller model"]);
    // untracked, so this one does not count against anyone's limits
    expect(await generateText("bullets", { system: "s", prompt: "p" }, { userId: "nobody", untracked: true, providers: [groq] })).toBe("from the smaller model");
    expect(groq.requests.map((request) => request.model)).toEqual(["groq-main", "groq-fast"]);
  });
});

describe("daily limits", () => {
  it("counts each call and stops at the cap", async () => {
    const user = await getCurrentUser();
    const cap = DAILY_CAPS.linkedin ?? 0;
    const before = (await remainingToday(user.id, "linkedin")) ?? 0;
    const gemini = fake("gemini", ["ok"]);
    await generateText("linkedin", { system: "s", prompt: "p" }, { userId: user.id, providers: [gemini] });
    expect(await remainingToday(user.id, "linkedin")).toBe(before - 1);

    // use up the rest, then the next call is turned away before any provider is asked
    for (let used = cap - before + 1; used < cap; used++) await logUsage({ userId: user.id, feature: "linkedin", provider: "gemini", model: "m", tokensIn: 0, tokensOut: 0 });
    expect(await remainingToday(user.id, "linkedin")).toBe(0);
    const asked = gemini.requests.length;
    await expect(generateText("linkedin", { system: "s", prompt: "p" }, { userId: user.id, providers: [gemini] })).rejects.toThrow(AiLimitError);
    expect(gemini.requests).toHaveLength(asked);
  });

  it("stops one person at their share of the day, whatever they spend it on", async () => {
    const { randomUUID } = await import("node:crypto");
    const { getDb, schema } = await import("@/db");
    const db = await getDb();
    const [heavy, other] = [randomUUID(), randomUUID()];
    await db.insert(schema.users).values([
      { id: heavy, email: `heavy-${heavy}@example.com` },
      { id: other, email: `other-${other}@example.com` },
    ]);
    // spread over features so no single feature's cap is reached, job description reads included
    const spread = ["jd-extraction", "bullets", "builder", "interview", "optimize"] as const;
    await db.insert(schema.aiUsage).values(Array.from({ length: USER_DAILY_CAP }, (_, index) => ({ userId: heavy, feature: index < 120 ? "jd-extraction" : (spread[index % spread.length] ?? "bullets"), provider: "gemini", model: "m" })));
    expect(await userCapReached(heavy)).toBe(true);

    const gemini = fake("gemini", ["ok", "ok"]);
    await expect(generateText("cover-letter", { system: "s", prompt: "p" }, { userId: heavy, providers: [gemini] })).rejects.toThrow("all of your AI actions for today");
    expect(gemini.requests).toHaveLength(0);
    // everyone else carries on, the shared allowance is nowhere near used
    expect(USER_DAILY_CAP * 8).toBeLessThanOrEqual(GLOBAL_DAILY_CAP);
    expect(await generateText("cover-letter", { system: "s", prompt: "p" }, { userId: other, providers: [gemini] })).toBe("ok");
  });

  it("turns away a burst of requests from one person", async () => {
    const { randomUUID } = await import("node:crypto");
    const { getDb, schema } = await import("@/db");
    const { RATE_LIMITS } = await import("@/lib/rate-limit");
    const id = randomUUID();
    await (await getDb()).insert(schema.users).values({ id, email: `burst-${id}@example.com` });
    const gemini = fake("gemini", Array.from({ length: 40 }, () => "ok"));
    const results = await Promise.allSettled(Array.from({ length: RATE_LIMITS.ai + 5 }, () => generateText("interview", { system: "s", prompt: "p" }, { userId: id, providers: [gemini] })));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(RATE_LIMITS.ai);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(5);
  });

  it("never caps reading a job description", async () => {
    const user = await getCurrentUser();
    expect(await remainingToday(user.id, "jd-extraction")).toBeNull();
  });
});

describe("redaction", () => {
  const resume = `Jordan Lee
123 Main Street, Apt 4
Austin, TX | jordan.lee@example.com | (512) 555-0142
https://linkedin.com/in/jordanlee | github.com/jordanlee

Jordan Lee built 12 dashboards in 2023.`;

  it("hides every personal detail and puts each one back", () => {
    const redacted = redact(resume, { name: "Jordan Lee", location: "Austin, TX" });
    for (const secret of ["Jordan", "jordan.lee@example.com", "555-0142", "linkedin.com", "github.com/jordanlee", "Main Street", "Austin"]) {
      expect(redacted.text).not.toContain(secret);
    }
    // the work itself is untouched
    expect(redacted.text).toContain("built 12 dashboards in 2023");
    expect(redacted.restore(redacted.text)).toBe(resume);
  });

  it("uses the same placeholder for a repeated detail and restores text the model rewrote", () => {
    const redacted = redact(resume, { name: "Jordan Lee" });
    const name = redacted.text.split("\n")[0] ?? "";
    expect(redacted.text.split(name)).toHaveLength(3);
    expect(redacted.restore(`Dear team, ${name} here.`)).toBe("Dear team, Jordan Lee here.");
  });

  it("hides details written the way other countries and other people write them", () => {
    const tricky = `MARIA GARCIA-LOPEZ
1428 W. Elm Street, Apt 4B | 22 baker street | P.O. Box 4471 | 742 Evergreen Terrace
+44 20 7946 0958 | 07911 123456 | +91 98765 43210 | +61 412 345 678
mariagarcia.dev | maria-garcia.com/work | github: @mariagl
Date of birth: 12 March 1990 | SSN 123-45-6789

Maria Garcia-Lopez led a team of 8 from 2019 - 2023. Maria shipped 3 apps.`;
    const redacted = redact(tricky, { name: "MARIA GARCIA-LOPEZ", links: ["mariagarcia.dev", "maria-garcia.com/work"] });
    for (const secret of ["Maria", "MARIA", "Garcia", "Elm Street", "baker street", "Box 4471", "Evergreen", "7946", "07911", "98765", "412 345", "mariagarcia.dev", "maria-garcia.com", "mariagl", "1990", "123-45-6789"]) {
      expect(redacted.text, secret).not.toContain(secret);
    }
    // years of work and plain numbers are not mistaken for phone numbers
    expect(redacted.text).toContain("led a team of 8 from 2019 - 2023");
    expect(redacted.text).toContain("shipped 3 apps");
    expect(redacted.restore(redacted.text)).toBe(tricky);
  });

  // phones with dashes or hard spaces from a word processor, spelled out emails and a birthday all stay out of the prompt
  it("hides details written with dashes, spelled out or with a wide at sign", () => {
    const tricky = `Sam Rivera
sam [at] rivera-mail [dot] com | sam＠rivera.example | 415–555–0199 | 415‑555‑0123 | 212/555/0147
Birthday: May 12, 1990

Led 4 launches from 2019 – 2023.`;
    const redacted = redact(tricky, { name: "Sam Rivera" });
    for (const secret of ["rivera-mail", "rivera.example", "0199", "0123", "0147", "1990"]) expect(redacted.text, secret).not.toContain(secret);
    // a span of years written with a dash is still left alone
    expect(redacted.text).toContain("Led 4 launches from 2019 – 2023.");
    // dates written with slashes stay, they are the job's dates and not a phone
    expect(redact("Held from 01/15/2023 - 05/20/2024 at Acme").text).toBe("Held from 01/15/2023 - 05/20/2024 at Acme");
    expect(redacted.restore(redacted.text)).toBe(tricky);
  });

  // an email written out in plain words, with no brackets around at and dot
  it("hides an email written as name at site dot com, and puts it back", () => {
    const hits = [
      "joshua at secretmail dot com",
      "Email: joshua.cortes at secretmail dot co dot uk",
      "Sam Rivera | sam_r at rivera-mail dot io | Austin",
      "Write to JOSHUA AT SECRETMAIL DOT COM.",
      "(sam at rivera dot dev)",
    ];
    for (const text of hits) {
      const redacted = redact(text);
      expect(redacted.text, text).toContain("[EMAIL_1]");
      expect(redacted.text, text).not.toMatch(/secretmail|rivera-mail|rivera dot/i);
      expect(redacted.restore(redacted.text)).toBe(text);
    }
  });

  it("leaves ordinary sentences with at and dot in them alone", () => {
    const plain = [
      "I worked at Google dot com scale.",
      "I worked at Google dot com.",
      "We met at the office.",
      "Shipped at Acme dot com, then moved to infra.",
      "Arrived at noon and left at five.",
      "Led growth at Acme dot com for three years",
      "Grew it at a dot com startup",
    ];
    for (const text of plain) expect(redact(text).text, text).toBe(text);
  });

  it("hides the email and phone the resume reader found, whatever shape they are in", () => {
    const redacted = redact("Call 555.0142.77 or write jo-at-home", { name: "Jo Park", email: "jo-at-home", phone: "555.0142.77" });
    expect(redacted.text).toBe("Call [PHONE_2] or write [EMAIL_1]");
  });

  it("leaves ordinary sentences that only look a bit like an address or a number alone", () => {
    const plain = "Led 5 engineers along the way. Cut costs 20 percent in the first place. Jan 2020 - Mar 2023. GPA 3.85 (2019 - 2023). Grew revenue to 1,200,000.";
    expect(redact(plain, { name: "Sam Hill" }).text).toBe(plain);
  });

  it("does not mistake a skill with a dot in it for one of the person's links", () => {
    const resume = `Jordan Lee
pixelcraft.io | Austin
${"\n• Built things".repeat(8)}
Skills: Node.js, ASP.NET, Vue.js, socket.io. B.Sc Computer Science. Portfolio at jordanlee.dev and pixelcraft.io`;
    const redacted = redact(resume, { name: "Jordan Lee", links: ["Node.js", "ASP.NET", "Vue.js", "socket.io", "B.Sc", "jordanlee.dev", "pixelcraft.io"] });
    // the site in the contact lines and the one with the name in it are hidden, the skills are not
    expect(redacted.text).toContain("Skills: Node.js, ASP.NET, Vue.js, socket.io. B.Sc Computer Science. Portfolio at [LINK_");
    expect(redacted.text).not.toContain("jordanlee.dev");
    expect(redacted.text).not.toContain("pixelcraft.io");
  });

  it("shares one set of stand ins across several pieces of text", () => {
    const hidden = redactor({ name: "Jordan Lee" });
    const resume = hidden.hide("Jordan Lee, jordan@example.com");
    const answer = hidden.hide("Reach me at jordan@example.com or other@example.com");
    expect(resume).toBe("[NAME_2], [EMAIL_1]");
    expect(answer).toBe("Reach me at [EMAIL_1] or [EMAIL_3]");
    expect(hidden.restore("[NAME_2] can be reached at [EMAIL_3]")).toBe("Jordan Lee can be reached at other@example.com");
  });

  it("stays quick on one very long run of letters", () => {
    const started = Date.now();
    redact(`${"a".repeat(60_000)} ${"1".repeat(60_000)} ${"a.".repeat(30_000)}`, { name: "Jordan Lee" });
    // budget is 5x the old one. it guards against a blowup and not against a busy machine
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("key encryption", () => {
  it("round trips and fails closed", () => {
    const secret = "a".repeat(40);
    const sealed = encrypt("my-api-key", secret);
    expect(sealed).not.toContain("my-api-key");
    expect(decrypt(sealed, secret)).toBe("my-api-key");
    expect(decrypt(sealed, "b".repeat(40))).toBeNull();
    expect(decrypt("garbage", secret)).toBeNull();
    // the same value never encrypts to the same text twice
    expect(encrypt("my-api-key", secret)).not.toBe(sealed);
  });
});

describe("style tidy up", () => {
  it("swaps long dashes for commas", () => {
    expect(tidy("Built the checkout flow — cutting drop off by 18%")).toBe("Built the checkout flow, cutting drop off by 18%");
  });
});

describe("job description hints", () => {
  const extraction: JdExtraction = {
    job_title: "Platform Engineer",
    company: "Northwind",
    seniority: "senior",
    years_required_min: 6,
    years_required_max: null,
    education_required: "Bachelor's",
    education_preferred: null,
    hard_skills: [{ name: "Backstage", importance: "required", count: 2 }],
    soft_skills: [],
    certifications: [],
    tools: ["ArgoCD"],
    responsibilities_summary: "Run the platform.",
    detected_ats_hint: null,
  };
  const jd = "Join our platform group.\nYou will run Backstage and ArgoCD for forty teams and keep Backstage plugins healthy.";

  it("checks the model's reply against the schema", () => {
    expect(jdExtractionSchema.safeParse(extraction).success).toBe(true);
    expect(jdExtractionSchema.safeParse({ ...extraction, hard_skills: [{ name: "x", importance: "maybe", count: 1 }] }).success).toBe(false);
  });

  it("reads a posting once, then answers from the saved copy for everyone", async () => {
    const user = await getCurrentUser();
    const gemini = fake("gemini", [JSON.stringify(extraction)]);
    const first = await jdHints(user.id, jd, { providers: [gemini] });
    expect(first?.hardSkills).toEqual(["Backstage", "ArgoCD"]);
    // same posting with different spacing, no second call
    const again = await jdHints(user.id, jd.replace(/\n/g, "  \n"), { providers: [gemini] });
    expect(again?.jobTitle).toBe("Platform Engineer");
    expect(gemini.requests).toHaveLength(1);

    // the scan picks the hinted skills and title up
    const scan = await createScan(user.id, { resumeId: null, resumeText: "Summary\nPlatform person who runs ArgoCD.\n".repeat(3), layout: null, jdText: jd, hints: first });
    expect(scan.jobTitle).toBe("Platform Engineer");
    expect(scan.report.hardSkills.map((skill) => [skill.name, skill.match])).toEqual([
      ["Backstage", "missing"],
      ["ArgoCD", "exact"],
    ]);
    expect(scan.report.jd.yearsRequired).toBe(6);
  });

  it("returns nothing, without failing, when no provider is set up or all are down", async () => {
    const user = await getCurrentUser();
    expect(await jdHints(user.id, "A posting nobody has read yet, about welding and fabrication.", { providers: [] })).toBeNull();
    expect(await jdHints(user.id, "Another unread posting, about nursing on a night shift.", { providers: [fake("gemini", [new ProviderError("x", 429)])] })).toBeNull();
  });
});
