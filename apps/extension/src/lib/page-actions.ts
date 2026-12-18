import { adapterFor } from "./adapters";
import { findApplyLink } from "./apply-link";
import { fillBlocked } from "./blocked";
import { fillDropdowns, setDropdown } from "./dropdowns";
import { findFields, labelFor, looksLikeApplication, type FormField } from "./fields";
import { currentValue, fillField, fillForm, highlight, optionsOf } from "./fill";
import { hasCaptcha, looksConfirmed, readJob } from "./job-page";
import { isLinkedinProfile, readLinkedinProfile } from "./linkedin-page";
import { pressSubmit } from "./submit";
import type { FieldReport, PageInfo, PageRequest } from "./types";

// every request type the page handles. anything else is not ours to answer
export const PAGE_REQUEST_TYPES: readonly PageRequest["type"][] = ["read-page", "autofill", "set-field", "focus-field", "find-apply", "submit", "read-linkedin", "selection"];

// everything the page does for the side panel: read it, fill it, set fields, press submit.
// the extension and the cloud runner both use this, so the two behave the same

// one set of page handlers, with its own list of fields and its own note of whether submit was pressed
export function createPageActions() {
  // the fields found on the last look at the page
  let fields: FormField[] = [];

  // true once submit was pressed here, so the form's complaints count
  let pressed = false;

  // what the side panel shows for a field right now
  function report(field: FormField, status: FieldReport["status"]): FieldReport {
    return { id: field.id, key: field.key, label: field.label, kind: field.kind, required: field.required, status, value: currentValue(field), options: optionsOf(field) };
  }

  // how the last fill left a field, skipped when it was never touched
  const statusOf = (field: FormField) => (field.elements[0]?.getAttribute("data-resumefit-status") as FieldReport["status"] | null) ?? "skipped";

  // the questions the form marks as wrong or empty, by their labels, after a send was refused
  function complaints(): string[] {
    const marked = [...document.querySelectorAll<HTMLElement>('[aria-invalid="true"], input:invalid, select:invalid, textarea:invalid')].filter((element) => !element.closest('[aria-hidden="true"], [hidden]') && (element as HTMLInputElement).type !== "hidden");
    const labels = marked.map((element) => labelFor(element, document).replace(/\s+/g, " ").trim()).filter((label) => label.length > 1);
    return [...new Set(labels)].slice(0, 8).map((label) => label.slice(0, 200));
  }

  // looks the page over: job posting or form, which applicant system, any captcha
  function readPage(): PageInfo {
    const adapter = adapterFor(location.hostname);
    const blocked = fillBlocked(location.hostname);
    // on a site that forbids tools the form is not even looked at
    fields = blocked ? [] : findFields(document, adapter);
    const hasForm = looksLikeApplication(fields);
    return {
      url: location.href,
      job: readJob(document, location.href),
      linkedinProfile: isLinkedinProfile(location.href),
      ats: adapter.id === "generic" ? null : { id: adapter.id, name: adapter.name },
      hasForm,
      multiPage: adapter.multiPage === true,
      fields: hasForm ? fields.map((field) => report(field, statusOf(field))) : [],
      captcha: hasCaptcha(document),
      confirmed: looksConfirmed(document),
      fillBlocked: blocked,
      // empty boxes only count as problems after a send was tried
      problems: pressed ? complaints() : [],
    };
  }

  // answers one request from the side panel, the result is what goes back
  async function run(request: PageRequest): Promise<unknown> {
    if (request.type === "read-page") {
      return readPage();
    }
    if (request.type === "autofill") {
      // never on a site whose rules forbid tools
      if (fillBlocked(location.hostname)) return [];
      // look again first, workday and friends swap fields between pages
      fields = findFields(document, adapterFor(location.hostname));
      // on a later step, what was already filled or fixed by hand is left alone
      const kept = request.onlyNew ? fields.filter((field) => field.elements[0]?.hasAttribute("data-resumefit-status")) : [];
      const results = fillForm(fields.filter((field) => !kept.includes(field)), request.values, request.resume, request.coverLetter);
      for (const result of results) {
        const field = fields.find((entry) => entry.id === result.id);
        if (field) highlight(field, result.status);
      }
      const before = kept.map((field) => ({ ...report(field, statusOf(field)), fresh: false }));
      // then the dropdowns that have to be clicked open, one at a time
      return fillDropdowns(document, request.values, request.onlyNew === true)
        .catch(() => [])
        .then((dropdowns) => [...before, ...results, ...dropdowns]);
    }
    if (request.type === "set-field") {
      // one answer edited in the side panel
      const field = fields.find((entry) => entry.id === request.id);
      if (field) {
        // a saved answer can say what kind of answer it is, so choices are picked right
        const result = fillField({ ...field, key: request.key ?? field.key }, request.value, null);
        const done = result === "filled" || result === "review";
        const status = done ? request.status : field.required ? "missing" : "skipped";
        highlight(field, status);
        return { ...report(field, status), value: currentValue(field) || (done ? request.value : "") };
      }
      // not a normal field, so it may be a dropdown that has to be clicked open
      return setDropdown(document, request.id, request.value, request.key ?? null, request.status).catch(() => null);
    }
    if (request.type === "focus-field") {
      // scrolls to a field and puts the cursor in it, for the jump buttons
      const element = fields.find((entry) => entry.id === request.id)?.elements[0] ?? document.querySelector<HTMLElement>(`[data-resumefit-field="${CSS.escape(request.id)}"]`);
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
      element?.focus({ preventScroll: true });
      return true;
    }
    if (request.type === "find-apply") {
      // where the posting's apply button leads, read only, never clicked
      return findApplyLink(document, location.href);
    }
    if (request.type === "submit") {
      // only when the person switched sending on, the one way a form gets sent from here
      const result = pressSubmit(document, location.hostname);
      pressed = pressed || result.pressed;
      return result;
    }
    if (request.type === "read-linkedin") {
      // the profile on screen, read only when the person presses import
      return readLinkedinProfile(document, location.href);
    }
    if (request.type === "selection") {
      return String(getSelection() ?? "");
    }
    return null;
  }

  return { run };
}

// the message listener's part: answers a request the page handles and says true so the reply can come later, or says false for anything else.
// a handler that throws still answers, with null, so the side panel never waits forever
export function answerMessage(actions: ReturnType<typeof createPageActions>, request: PageRequest, respond: (reply: unknown) => void): boolean {
  if (!PAGE_REQUEST_TYPES.includes(request?.type)) return false;
  void actions.run(request).catch(() => null).then(respond);
  return true;
}
