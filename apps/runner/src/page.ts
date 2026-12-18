// the page script the runner puts into every page it opens. it gives the runner one function to ask the page things
import { createPageActions } from "../../extension/src/lib/page-actions";
import type { PageRequest } from "../../extension/src/lib/types";

// only the top frame is asked, the same as the extension's content script
if (window.top === window) {
  // the same handlers the extension uses, so a run fills and sends exactly the way the extension would
  const actions = createPageActions();
  (window as unknown as { __rfRun: (request: PageRequest) => Promise<unknown> }).__rfRun = (request) => actions.run(request);
}
