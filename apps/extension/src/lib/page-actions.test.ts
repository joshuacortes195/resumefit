// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { answerMessage, createPageActions, PAGE_REQUEST_TYPES } from "./page-actions";
import type { PageRequest } from "./types";

describe("answering the side panel", () => {
  it("says false and never replies for a type the page does not handle", () => {
    const actions = createPageActions();
    const respond = vi.fn();
    const handled = answerMessage(actions, { type: "not-a-real-type" } as unknown as PageRequest, respond);
    expect(handled).toBe(false);
    expect(respond).not.toHaveBeenCalled();
  });

  it("answers a handled type with its result and says true", async () => {
    const actions = createPageActions();
    const respond = vi.fn();
    expect(answerMessage(actions, { type: "selection" }, respond)).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
    expect(respond).toHaveBeenCalledWith("");
  });

  it("still answers with null when a handler throws, so the side panel does not wait forever", async () => {
    const actions = createPageActions();
    const respond = vi.fn();
    // a request whose values can not be read makes the autofill handler throw
    const broken = {
      type: "autofill",
      get values(): never {
        throw new Error("boom");
      },
      resume: null,
      coverLetter: null,
    } as unknown as PageRequest;
    expect(answerMessage(actions, broken, respond)).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
    expect(respond).toHaveBeenCalledWith(null);
  });

  it("lists every type the page answers", () => {
    expect(PAGE_REQUEST_TYPES).toContain("autofill");
    expect(PAGE_REQUEST_TYPES).toContain("submit");
    expect(PAGE_REQUEST_TYPES).not.toContain("not-a-real-type" as never);
  });
});
