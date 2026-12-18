// the two settings that let a new run start the cloud runner right away. without them the runner's own schedule picks runs up
export type DispatchConfig = { token: string; repo: string };

// reads the dispatch settings, null unless both are there and the repo looks like owner/name
export function dispatchConfig(env: Record<string, string | undefined> = process.env): DispatchConfig | null {
  const token = env.RUNNER_DISPATCH_TOKEN?.trim();
  const repo = env.RUNNER_REPO?.trim();
  if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  return { token, repo };
}

// asks github to run the runner's workflow on main. the token only ever goes in the request header, and a failure is logged without it
export async function dispatchRunner(config: DispatchConfig, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher(`https://api.github.com/repos/${config.repo}/actions/workflows/run.yml/dispatches`, {
      method: "POST",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${config.token}`, "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main" }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.error(`apply runner dispatch answered ${response.status}`);
    return response.ok;
  } catch {
    // the error text is left out on purpose, so nothing from the request can end up in the log
    console.error("apply runner dispatch failed");
    return false;
  }
}
