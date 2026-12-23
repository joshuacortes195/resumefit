import AxeBuilder from "@axe-core/playwright";
import type { Page, Request } from "@playwright/test";
import { heavyPdf, plainDocx, singleColumnPdf } from "../apps/web/lib/files/fixtures";
import { SAMPLE_JD, SAMPLE_RESUME } from "../apps/web/lib/sample-scan";
import { expect, test } from "./fixtures";

// this file runs after the tests that count saved scans and resumes, since comparing with a signed in scan saves a few of its own

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// words that are nowhere in the app, so finding one in a request means someone's text got out
const SECRET_NAME = "Zebediah Quillfeather";
const SECRET_JOB = "Marmalade Orbital Works";
const RESUME = SAMPLE_RESUME.replace("Jordan Lee", SECRET_NAME);
const JD = SAMPLE_JD.replace("for our customers", `for the customers of ${SECRET_JOB}`);

const scanButton = (page: Page) => page.getByRole("button", { name: "Scan", exact: true });
const meter = (page: Page) => page.getByRole("meter", { name: "Match rate" });

// picks a file in the drop box
async function drop(page: Page, name: string, mimeType: string, bytes: Uint8Array) {
  await page.getByLabel("Upload your resume").setInputFiles({ name, mimeType, buffer: Buffer.from(bytes) });
}

// the score and every finding on the report, to compare one page with another
async function findings(page: Page) {
  await expect(meter(page)).toBeVisible();
  const parts = ["searchability", "hardSkills", "softSkills", "recruiterTips", "formatting"];
  return { score: await meter(page).getAttribute("aria-valuenow"), title: await page.getByRole("heading", { level: 1 }).innerText(), parts: await Promise.all(parts.map((part) => page.locator(`#${part} :is(table, dl, ul)`).allInnerTexts())) };
}

test("one tap shows the example, a refresh keeps it and clear forgets it", async ({ page }) => {
  await page.goto("/scans/sample");
  const sample = await meter(page).getAttribute("aria-valuenow");

  await page.goto("/scan");
  await expect(page.getByText("Your resume never leaves this browser.")).toBeVisible();
  await page.getByRole("button", { name: "Try an example" }).click();
  await expect(page.getByText("Example scan, made up data")).toBeVisible();
  // the same number the sample page shows for the same resume and job
  expect(await meter(page).getAttribute("aria-valuenow")).toBe(sample);

  // what needs an account is listed as that, with no buttons that pretend to work
  await expect(page.getByRole("heading", { name: "What needs an invite" })).toBeVisible();
  for (const name of ["Track", "Add skill", "Edit job description", "Upload and rescan"]) await expect(page.getByRole("button", { name })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "AI Optimize" })).toHaveCount(0);

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByText("Example scan, made up data")).toBeVisible();
  expect(await meter(page).getAttribute("aria-valuenow")).toBe(sample);

  // clearing takes it off the page and out of the browser
  await page.getByRole("button", { name: "Scan my resume" }).click();
  await expect(page.getByLabel("1. Paste the job description")).toHaveValue("");
  expect(await page.evaluate(() => [sessionStorage.length, localStorage.length])).toEqual([0, 0]);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Scan your resume" })).toBeVisible();
});

test("nothing about the resume or the job leaves the browser", async ({ page, context }) => {
  await page.goto("/scan");
  const refused: string[] = [];
  page.on("console", (message) => refused.push(message.text()));
  // from here on, everything the page or its worker asks for is written down, and only the app's own script files are let through
  const asked: Request[] = [];
  const blocked: string[] = [];
  context.on("request", (request) => asked.push(request));
  await context.route("**/*", (route) => {
    const request = route.request();
    if (request.method() === "GET" && new URL(request.url()).pathname.startsWith("/_next/static/")) return route.continue();
    blocked.push(`${request.method()} ${request.url()}`);
    return route.abort();
  });
  const sockets: string[] = [];
  page.on("websocket", (socket) => sockets.push(socket.url()));

  // pasted text
  await page.getByLabel("1. Paste the job description").fill(JD);
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByLabel("Resume text").fill(RESUME);
  await scanButton(page).click();
  await expect(meter(page)).toBeVisible();
  await page.getByRole("tab", { name: "What the ATS sees" }).click();
  await expect(page.getByText(SECRET_NAME)).toBeVisible();

  // then a pdf and a word file
  for (const [name, type, bytes] of [
    [`${SECRET_NAME}.pdf`, PDF, await singleColumnPdf()],
    [`${SECRET_NAME}.docx`, DOCX, await plainDocx()],
  ] as const) {
    await page.getByRole("button", { name: "Edit and rescan" }).click();
    await page.getByRole("tab", { name: "Upload" }).click();
    const remove = page.getByRole("button", { name: "Remove" });
    if (await remove.count()) await remove.click();
    await drop(page, name, type, bytes);
    await scanButton(page).click();
    await expect(page.getByText("Your resume uses a single column")).toBeVisible();
  }
  await page.waitForTimeout(500);

  // the scanner was fetched, so the watching works, and there was nothing else
  expect(asked.length).toBeGreaterThan(3);
  expect(blocked).toEqual([]);
  expect(sockets).toEqual([]);
  for (const request of asked) {
    expect(request.method(), request.url()).toBe("GET");
    expect(request.postData(), request.url()).toBeNull();
    const sent = decodeURIComponent(request.url()) + JSON.stringify(request.headers());
    for (const word of ["Quillfeather", "Marmalade", "jordan.lee"]) expect(sent).not.toContain(word);
  }
  // and nothing was written to the console, by the scan or by the content policy
  expect(refused).toEqual([]);
  expect((await context.cookies()).map((cookie) => cookie.value).join()).not.toContain("Quillfeather");
});

test("the same input scores the same with and without an account", async ({ page }) => {
  test.setTimeout(120_000);
  const pdf = await singleColumnPdf();
  const docx = await plainDocx();
  // the same three resumes go through both pages
  const bring: [string, () => Promise<void>][] = [
    ["pasted text", async () => {
      await page.getByRole("tab", { name: "Paste text" }).click();
      await page.getByLabel("Resume text").fill(SAMPLE_RESUME);
    }],
    ["a pdf", () => drop(page, "Jordan-Lee-Resume.pdf", PDF, pdf)],
    ["a word file", () => drop(page, "Jordan-Lee-Resume.docx", DOCX, docx)],
  ];
  for (const [what, add] of bring) {
    await page.goto("/scans/new");
    await add();
    await page.getByLabel("2. Paste the job description").fill(SAMPLE_JD);
    await scanButton(page).click();
    await expect(page).toHaveURL(/\/scans\/[0-9a-f-]{36}$/);
    const account = await findings(page);

    // each one starts from an empty form
    await page.evaluate(() => sessionStorage.clear());
    await page.goto("/scan");
    await add();
    await page.getByLabel("1. Paste the job description").fill(SAMPLE_JD);
    await scanButton(page).click();
    await expect(meter(page)).toBeVisible();
    const guest = await findings(page);
    // the owner's own buttons are the only difference in the text
    const plain = (text: string) => text.split("\n").filter((line) => line.trim() && !/^(Update scan information|Update required education level)$/.test(line.trim()));
    expect({ ...guest, parts: guest.parts.map((part) => part.map(plain)) }, what).toEqual({ ...account, parts: account.parts.map((part) => part.map(plain)) });

    // a file keeps its layout checks through a refresh
    await page.reload({ waitUntil: "networkidle" });
    expect((await findings(page)).score, `${what} after a refresh`).toBe(account.score);
  }
});

test("bad files and empty boxes get a clear answer, and a file built to hang never freezes the page", async ({ page }) => {
  await page.goto("/scan");
  // nothing in the boxes: the button is off and says why
  await expect(scanButton(page)).toBeDisabled();
  await expect(page.getByText("Paste the job description to start")).toBeVisible();
  await page.getByLabel("1. Paste the job description").fill("   ".repeat(40));
  await expect(scanButton(page)).toBeDisabled();
  await page.getByLabel("1. Paste the job description").fill(JD);
  await expect(page.getByText("Add your resume to start.")).toBeVisible();
  await expect(scanButton(page)).toBeDisabled();

  // the wrong kind of file, by name, by size and by what is really in it
  const alert = page.locator("form [role=alert]");
  await drop(page, "resume.txt", "text/plain", new TextEncoder().encode("hello"));
  await expect(alert).toHaveText("We can only read PDF and DOCX files.");
  await drop(page, "resume.pdf", PDF, new Uint8Array(5 * 1024 * 1024));
  await expect(alert).toContainText("over 4 MB");
  await drop(page, "resume.pdf", PDF, new TextEncoder().encode("this is not a pdf at all"));
  await scanButton(page).click();
  await expect(alert).toContainText("We can only read PDF and DOCX files. Old .doc files");
  await page.getByRole("button", { name: "Remove" }).click();
  await drop(page, "resume.docx", DOCX, (await plainDocx()).slice(0, 3000));
  await scanButton(page).click();
  await expect(alert).toContainText("Make sure it is a .docx saved from Word");

  // a few KB that unpack into megabytes of work. the page keeps answering while it is dealt with
  await page.getByRole("button", { name: "Remove" }).click();
  await drop(page, "resume.pdf", PDF, heavyPdf(20));
  await scanButton(page).click();
  let answered = 0;
  while (!(await alert.count()) && answered < 200) {
    const took = await page.evaluate(() => {
      const from = performance.now();
      return new Promise<number>((resolve) => setTimeout(() => resolve(performance.now() - from), 50));
    });
    expect(took).toBeLessThan(2000);
    answered++;
  }
  await expect(alert).toContainText("far more work to read");
  expect(answered).toBeGreaterThan(3);

  // and the page is still good for a real one
  await page.getByRole("button", { name: "Remove" }).click();
  await drop(page, "resume.pdf", PDF, await singleColumnPdf());
  await scanButton(page).click();
  await expect(meter(page)).toBeVisible();
});

test("the whole scan works from the keyboard, and the reader lands on the report", async ({ page }) => {
  await page.goto("/scan");
  // tabs until the element with this name has the focus
  const tabTo = async (name: string) => {
    const seen: string[] = [];
    for (let presses = 0; presses < 60; presses++) {
      await page.keyboard.press("Tab");
      const here = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement & { labels?: NodeListOf<HTMLElement> };
        return (element.getAttribute("aria-label") ?? element.labels?.[0]?.innerText ?? element.innerText ?? "").trim();
      });
      if (here === name) return;
      seen.push(here);
    }
    throw new Error(`never reached ${name}, only ${seen.join(", ")}`);
  };
  await tabTo("1. Paste the job description");
  await page.keyboard.insertText(JD);
  await tabTo("Paste text");
  await page.keyboard.press("Enter");
  await tabTo("Resume text");
  await page.keyboard.insertText(RESUME);
  await tabTo("Scan");
  await page.keyboard.press("Enter");
  await expect(meter(page)).toBeVisible();
  await expect(page.getByRole("region", { name: "Your match report" })).toBeFocused();
  await tabTo("Edit and rescan");
  await page.keyboard.press("Enter");
  // back on the form with everything still there
  await expect(page.getByRole("region", { name: "New scan" })).toBeFocused();
  await expect(page.getByLabel("Resume text")).toHaveValue(RESUME);
});

test("it fits a phone, and the form, an error and the report pass the accessibility checks", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const check = async (what: string) => {
    // let the entrance animations settle
    await page.waitForTimeout(700);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical").map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(" | ")}`), what).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${what} is ${overflow}px wider than the screen`).toBeLessThanOrEqual(1);
  };
  await page.goto("/scan");
  await check("the form");
  await page.getByLabel("1. Paste the job description").fill(JD);
  await drop(page, "resume.pdf", PDF, new TextEncoder().encode("nope"));
  await scanButton(page).click();
  await expect(page.locator("form [role=alert]")).toBeVisible();
  await check("the error");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByLabel("Resume text").fill(RESUME);
  await scanButton(page).click();
  await expect(meter(page)).toBeVisible();
  await check("the report");
});

test("the page ships no server code, and the file readers only come down for a file", async ({ page, context, request }) => {
  const scripts = new Set<string>();
  context.on("request", (asked) => {
    if (/\.js$/.test(new URL(asked.url()).pathname)) scripts.add(new URL(asked.url()).pathname);
  });
  // what the scripts fetched so far hold, all in one string
  const code = async () => (await Promise.all([...scripts].map(async (path) => (await request.get(path)).text()))).join("\n");
  const pdfReader = /getOperatorList/;
  const wordReader = /word\/document\.xml/;

  await page.goto("/scan");
  await page.getByRole("button", { name: "Try an example" }).click();
  await expect(meter(page)).toBeVisible();
  const light = await code();
  expect(light).not.toMatch(pdfReader);
  expect(light).not.toMatch(wordReader);

  await page.getByRole("button", { name: "Scan my resume" }).click();
  for (const [name, type, bytes] of [["a.pdf", PDF, await singleColumnPdf()], ["b.docx", DOCX, await plainDocx()]] as const) {
    await page.getByLabel("1. Paste the job description").fill(JD);
    await drop(page, name, type, bytes);
    await scanButton(page).click();
    await expect(meter(page)).toBeVisible();
    await page.getByRole("button", { name: "Clear" }).click();
  }
  const all = await code();
  expect(all).toMatch(pdfReader);
  expect(all).toMatch(wordReader);
  // names of secrets, the database, the model providers and the app's own server actions
  for (const word of ["SERVICE_ROLE", "DATABASE_URL", "POSTGRES_URL", "ENCRYPTION_KEY", "CRON_SECRET", "GEMINI_API_KEY", "GROQ_API_KEY", "CF_API_TOKEN", "drizzle", "pglite", "generativelanguage", "setRequiredEducation", "jd_analysis_cache"]) expect(all, word).not.toContain(word);
});
