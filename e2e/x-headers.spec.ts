import { expect, test } from "./fixtures";

// every page and endpoint that shows one person's data
const PRIVATE = ["/dashboard", "/tracker", "/scans", "/scans/new", "/resumes", "/jobs", "/builder", "/optimize", "/cover-letter", "/linkedin", "/interview", "/extension", "/settings", "/api/export", "/api/ext/me"];

test("nothing that depends on who is signed in can be kept by a shared cache", async ({ request }) => {
  for (const path of PRIVATE) {
    const response = await request.get(path, { maxRedirects: 0 });
    const cache = response.headers()["cache-control"] ?? "";
    expect(cache, `${path} answered with cache-control "${cache}"`).toContain("private");
    expect(cache, `${path} answered with cache-control "${cache}"`).toContain("no-store");
    expect(cache).not.toContain("public");
    // and search engines are told to leave it out
    expect(response.headers()["x-robots-tag"] ?? "", path).toContain("noindex");
  }
  // the pages meant to be found carry no such mark
  for (const path of ["/sign-in", "/privacy", "/terms", "/scan", "/scans/sample"]) expect((await request.get(path)).headers()["x-robots-tag"], path).toBeUndefined();
});

// pages that load the most script: the board, the report, the builder and the forms
const PAGES = ["/sign-in", "/dashboard", "/tracker", "/scans", "/scan", "/scans/new", "/scans/sample", "/resumes", "/jobs", "/builder", "/optimize", "/cover-letter", "/linkedin", "/interview", "/extension", "/settings", "/help", "/privacy"];

test("scripts only run with this request's code, and no page trips the content policy", async ({ page, request }) => {
  // the policy names a code, never lets inline script through, and the code is new every time
  const policies = await Promise.all([request.get("/dashboard"), request.get("/dashboard")].map(async (response) => (await response).headers()["content-security-policy"] ?? ""));
  const scripts = (policy: string) => policy.split(";").find((part) => part.trim().startsWith("script-src")) ?? "";
  expect(scripts(policies[0] ?? "")).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
  expect(scripts(policies[0] ?? "")).not.toContain("unsafe-inline");
  expect(scripts(policies[0] ?? "")).not.toContain("unsafe-eval");
  expect(scripts(policies[0] ?? "")).not.toBe(scripts(policies[1] ?? ""));

  // anything the browser refuses to run or load shows up here
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) refused.push(`${page.url()}: ${message.text()}`);
  });
  for (const path of PAGES) {
    await page.goto(path);
    // the page has to come alive, not just arrive: a blocked script would leave it dead
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.waitForLoadState("networkidle");
  }
  // and the menu still works, which needs the page's own scripts to have run
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Scan History" }).first().click();
  await expect(page).toHaveURL(/\/scans$/);
  expect(refused).toEqual([]);
});

test("script written into the page without the code is refused", async ({ page }) => {
  await page.goto("/help");
  const result = await page.evaluate(async () => {
    const refused: string[] = [];
    document.addEventListener("securitypolicyviolation", (event) => refused.push(event.violatedDirective));
    // the ways injected markup tries to run: a handler written on an element, and a link that is really script
    const holder = document.createElement("div");
    holder.innerHTML = '<img src="/missing.png" onerror="window.__handler = true"><a id="trap" href="javascript:window.__link = true">x</a>';
    document.body.appendChild(holder);
    document.getElementById("trap")?.click();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const flags = window as unknown as { __handler?: boolean; __link?: boolean };
    return { handler: flags.__handler === true, link: flags.__link === true, refused };
  });
  expect(result.handler).toBe(false);
  expect(result.link).toBe(false);
  expect(result.refused.length).toBeGreaterThanOrEqual(2);
});

// the browser rules the live site sends with every page, the legal pages included
test("every page tells the browser to stay on https and stay out of frames", async ({ request }) => {
  for (const path of ["/sign-in", "/privacy", "/terms", "/dashboard"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["strict-transport-security"] ?? "", path).toMatch(/max-age=\d{8,}/);
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["content-security-policy"] ?? "", path).toContain("frame-ancestors 'none'");
  }
});

// with no turnstile site key set, nothing from cloudflare is let in or loaded on the sign in page
test("the cloudflare sign in check stays off without its key", async ({ request }) => {
  const response = await request.get("/sign-in");
  expect(response.headers()["content-security-policy"] ?? "").not.toContain("challenges.cloudflare.com");
  expect(response.headers()["content-security-policy"] ?? "").not.toContain("frame-src");
  expect(await response.text()).not.toContain("challenges.cloudflare.com");
});

// the file security researchers look for, served as plain text with where to report a problem
test("the security contact file is there for anyone", async ({ request }) => {
  const response = await request.get("/.well-known/security.txt", { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/plain");
  const text = await response.text();
  expect(text).toContain("Contact: https://github.com/joshuacortes195/resumefit/security/advisories/new");
  expect(text).toContain("Expires: 2027-11-22T00:00:00.000Z");
});
