// the runner's entry point: reads the settings, claims up to five requests, works through them in headless chromium and exits
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { createClient } from "./client";
import { browserEnv } from "./launch";
import { runQueue } from "./queue";

// the address of the resumefit copy to work for, with no trailing slash
const baseUrl = (process.env.RF_URL ?? "").replace(/\/+$/, "");
// the cloud runner key from resumefit settings. only ever sent to the address above
const key = process.env.RF_RUNNER_KEY ?? "";

// stops with a short message, never printing the key
function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main(): Promise<void> {
  // plain http is only fine on this machine, so a local fake server can be used
  if (!/^https:\/\//.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl)) fail("RF_URL is missing or is not an https address.");
  if (!key.startsWith("rfr_")) fail("RF_RUNNER_KEY is missing or is not a cloud runner key.");

  // the content handlers, built next to this file by build.mjs
  const pageScript = readFileSync(new URL("./page-script.js", import.meta.url), "utf8");
  const worked = await runQueue({
    client: createClient(baseUrl, key),
    // the browser only gets the variables it needs, so the key never reaches it
    launch: () => chromium.launch({ headless: true, env: browserEnv() }),
    pageScript,
    log: (line) => console.log(line),
  });
  console.log(worked === 0 ? "queue empty, nothing to do" : `done, ${worked} request(s) worked`);
}

main().catch((error: unknown) => {
  // only the message of the error, never the settings
  fail(`runner stopped: ${error instanceof Error ? error.message : "unknown error"}`);
});
