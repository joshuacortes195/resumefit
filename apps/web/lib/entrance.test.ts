// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENTRANCE_KEY, ENTRANCE_MS, ENTRANCE_SCRIPT, WAY_IN_KEY, WAY_IN_MS } from "./entrance";

const html = document.documentElement;
const state = () => html.dataset.entrance;
// runs the script the way the page does
const run = () => new Function(ENTRANCE_SCRIPT)();
// what the browser says about less motion
let less = false;

// every listener that is still on, to see that none are left behind
let listening: string[] = [];

// a fresh page at an address, in the same browser session
function open(path: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(`https://resumefit.test${path}`);
  delete html.dataset.entrance;
  html.removeAttribute("style");
  document.body.innerHTML = `<a id="scan" href="#scan">Scan my resume</a><figure data-sheet></figure>`;
  run();
}

beforeEach(() => {
  vi.useFakeTimers();
  less = false;
  listening = [];
  sessionStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: less }));
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target) as typeof window.addEventListener;
    const remove = target.removeEventListener.bind(target) as typeof window.removeEventListener;
    vi.spyOn(target, "addEventListener").mockImplementation(((type: string, ...rest: [never]) => {
      listening.push(type);
      add(type, ...rest);
    }) as never);
    vi.spyOn(target, "removeEventListener").mockImplementation(((type: string, ...rest: [never]) => {
      listening.splice(listening.indexOf(type), 1);
      remove(type, ...rest);
    }) as never);
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the landing page entrance", () => {
  it("plays once, and a refresh gets the finished drawing", () => {
    open("/");
    expect(state()).toBe("on");
    open("/");
    expect(state()).toBe("done");
  });

  it("takes itself away at the time limit and leaves nothing running", () => {
    open("/");
    expect(html.style.getPropertyValue("--sheet-from")).toContain("translate");
    vi.advanceTimersByTime(ENTRANCE_MS);
    expect(state()).toBe("done");
    expect(html.style.length).toBe(0);
    expect(listening).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["pointerdown", "keydown", "wheel", "touchmove", "scroll", "focusin"])("ends at once on %s", (type) => {
    open("/");
    window.dispatchEvent(new Event(type));
    expect(state()).toBe("done");
    expect(listening).toEqual([]);
  });

  it.each(["/scan", "/sign-in", "/tracker", "/scans/sample", "/privacy"])("never touches %s", (path) => {
    open(path);
    expect(state()).toBeUndefined();
    expect(sessionStorage.getItem(ENTRANCE_KEY)).toBeNull();
    expect(listening).toEqual([]);
  });

  it.each(["/?invite=abc", "/?code=abc", "/#revisions"])("skips %s", (path) => {
    open(path);
    expect(state()).toBeUndefined();
  });

  it("stays off for less motion and when storage is blocked", () => {
    less = true;
    open("/");
    expect(state()).toBeUndefined();
    less = false;
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("blocked"); } });
    open("/");
    expect(state()).toBeUndefined();
  });

  it("gives the finished page when something in it throws", () => {
    vi.spyOn(document, "querySelector").mockImplementation(() => {
      throw new Error("broken");
    });
    open("/");
    expect(state()).toBe("done");
    expect(listening).toEqual([]);
  });

  it("a tap on a button that is still hidden doesn't press it, the next one does", () => {
    open("/");
    const link = document.querySelector<HTMLElement>("#scan")!;
    link.style.opacity = "0";
    const press = () => {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      window.dispatchEvent(new PointerEvent("pointercancel"));
      return click;
    };
    // the click right after the press that ended it
    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    const first = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(first);
    expect(first.defaultPrevented).toBe(true);
    window.dispatchEvent(new PointerEvent("pointercancel"));
    const second = press();
    link.dispatchEvent(second);
    expect(second.defaultPrevented).toBe(false);
  });
});

describe("the way into the dashboard", () => {
  it("plays once for someone signed in, even right after the landing page's own", () => {
    open("/");
    open("/dashboard");
    expect(state()).toBe("in");
    expect(sessionStorage.getItem(WAY_IN_KEY)).toBe("1");
    open("/dashboard");
    expect(state()).toBe("done");
  });

  it("takes itself away at the time limit and leaves nothing running", () => {
    open("/dashboard");
    vi.advanceTimersByTime(WAY_IN_MS);
    expect(state()).toBe("done");
    expect(listening).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the tap that ends it never presses what was behind it", () => {
    open("/dashboard");
    const link = document.querySelector<HTMLElement>("#scan")!;
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(state()).toBe("done");
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    window.dispatchEvent(new PointerEvent("pointercancel"));
  });

  it("stays off for less motion", () => {
    less = true;
    open("/dashboard");
    expect(state()).toBeUndefined();
  });
});
