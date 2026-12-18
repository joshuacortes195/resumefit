import type { BrowserContext, Page } from "playwright";

// the name of the isolated world the page script lives in. the page's own scripts cannot see anything in it
export const WORLD_NAME = "rfrunner";
// how long a request waits for the page script to show up after a navigation
const CONTEXT_WAIT_MS = 15_000;

// asks the page script, which runs in its own world, one request at a time
export type PageBridge = {
  ask: <T>(request: unknown) => Promise<T>;
  close: () => Promise<void>;
};

// sets up the page script in an isolated world on this page, the same model as the extension's content script.
// nothing is put on the page's own window, so a hostile page cannot wrap the function or see what is sent to it
export async function openBridge(context: BrowserContext, page: Page, source: string): Promise<PageBridge> {
  const session = await context.newCDPSession(page);
  // the top frame is the only one the page script is used in
  const tree = (await session.send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
  const mainFrame = tree.frameTree.frame.id;

  // the id of the isolated world for the current document, null between navigations
  let contextId: number | null = null;
  const waiters: ((id: number) => void)[] = [];

  session.on("Runtime.executionContextCreated", (event: { context: { id: number; name?: string; auxData?: { frameId?: string; type?: string } } }) => {
    const created = event.context;
    if (created.name !== WORLD_NAME || created.auxData?.type !== "isolated" || created.auxData?.frameId !== mainFrame) return;
    contextId = created.id;
    for (const wake of waiters.splice(0)) wake(created.id);
  });
  session.on("Runtime.executionContextDestroyed", (event: { executionContextId: number }) => {
    if (event.executionContextId === contextId) contextId = null;
  });
  session.on("Runtime.executionContextsCleared", () => {
    contextId = null;
  });

  await session.send("Runtime.enable");
  await session.send("Page.enable");
  // the page script goes into the isolated world of every new document on this page
  await session.send("Page.addScriptToEvaluateOnNewDocument", { source, worldName: WORLD_NAME, runImmediately: true });

  // waits for the page script of the current document, which comes back after each navigation
  const world = (): Promise<number> => {
    if (contextId !== null) return Promise.resolve(contextId);
    return new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the page script did not load on this page")), CONTEXT_WAIT_MS);
      waiters.push((id) => {
        clearTimeout(timer);
        resolve(id);
      });
    });
  };

  return {
    ask: async <T>(request: unknown): Promise<T> => {
      const id = await world();
      // the request is plain data, so putting it in as a json literal is safe
      const result = (await session.send("Runtime.evaluate", {
        expression: `globalThis.__rfRun(${JSON.stringify(request)})`,
        contextId: id,
        awaitPromise: true,
        returnByValue: true,
      })) as { result: { value?: unknown }; exceptionDetails?: unknown };
      if (result.exceptionDetails) throw new Error("the page script could not answer");
      return result.result.value as T;
    },
    close: async () => {
      await session.detach().catch(() => undefined);
    },
  };
}
