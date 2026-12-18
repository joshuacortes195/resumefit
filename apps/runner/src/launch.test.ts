import { describe, expect, it } from "vitest";
import { browserEnv } from "./launch";

describe("what the browser process is given", () => {
  it("keeps the runner key and other settings out of the browser", () => {
    const env = browserEnv({ PATH: "/usr/bin", HOME: "/home/runner", RF_RUNNER_KEY: "rfr_secret", RF_URL: "https://example.com", GITHUB_TOKEN: "x" });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/runner" });
    expect(JSON.stringify(env)).not.toContain("rfr_secret");
  });
});
