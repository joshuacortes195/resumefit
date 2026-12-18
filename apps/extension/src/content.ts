import { answerMessage, createPageActions } from "./lib/page-actions";
import type { PageRequest } from "./lib/types";

// this file is put into the page only when the person asks for it. it reads the page and fills in answers.
// it presses the form's Submit button only when asked to, which only happens for a person who switched sending on. it never presses next or anything else

declare global {
  interface Window {
    __resumefitLoaded?: boolean;
  }
}

// the handlers live in lib/page-actions so the cloud runner can use the same ones
if (!window.__resumefitLoaded) {
  window.__resumefitLoaded = true;

  const actions = createPageActions();

  // hands each request from the side panel to the page handlers, and sends back what they answer with
  chrome.runtime.onMessage.addListener((request: PageRequest, _sender, respond) => answerMessage(actions, request, respond));
}
