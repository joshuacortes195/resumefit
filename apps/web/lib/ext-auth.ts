import type { CurrentUser } from "@/lib/auth";
import { userForToken } from "@/lib/data/extension";
import { userForRunnerToken } from "@/lib/data/runner-token";
import { safeErrorText } from "@/lib/log";
import { SHIPPED_EXTENSION_ID } from "@/lib/extension-client";
import { BAD_KEY_MESSAGE, countBadKey, RateLimitError, tooManyBadKeys } from "@/lib/rate-limit";

// headers that let our extension, and only ours, call these endpoints from its own pages. the live site only answers
// the one extension id, the set one or the one the download carries. on your own machine any extension may, for testing builds
export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  const pinned = `chrome-extension://${process.env.NEXT_PUBLIC_EXTENSION_ID || SHIPPED_EXTENSION_ID}`;
  const allowed = origin === pinned || (process.env.NODE_ENV !== "production" && origin.startsWith("chrome-extension://"));
  return allowed ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", Vary: "Origin" } : {};
}

// the answer to the browser's "may I call this" check
export function preflight(request: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

// a json answer with the cors headers on it
export function extJson(request: Request, body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: corsHeaders(request) });
}

// works out who the extension is acting for from its connection key. the cloud runner's key is only taken when a route asks for it,
// so the runner can read the resumes, answers and cover letters it needs and nothing else. each key only opens its own kind
export async function extUser(request: Request, runner = false): Promise<CurrentUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  return (await userForToken(token)) ?? (runner ? await userForRunnerToken(token) : null);
}

// which extension routes take the runner key too. off unless a route turns it on, so only the five the runner needs
export type ExtRouteOptions = { runner?: boolean };

// wraps an extension endpoint: checks the key, catches errors, adds the headers
export function extRoute(handler: (request: Request, user: CurrentUser, context: { params: Promise<Record<string, string>> }) => Promise<unknown>, options: ExtRouteOptions = {}) {
  return async (request: Request, context: { params: Promise<Record<string, string>> }): Promise<Response> => {
    try {
      // a connection that has sent too many wrong keys is turned away before any key is looked up, so keys can't be guessed
      if (await tooManyBadKeys(request.headers)) return extJson(request, { error: BAD_KEY_MESSAGE }, 429);
      const user = await extUser(request, options.runner === true);
      if (!user) {
        // a key that was sent and didn't work counts against the connection
        if (request.headers.get("authorization")) await countBadKey(request.headers);
        return extJson(request, { error: "The extension is not connected. Open ResumeFit and connect it again." }, 401);
      }
      const result = await handler(request, user, context);
      return result instanceof Response ? result : extJson(request, result);
    } catch (error) {
      // our own messages are safe to show, anything else gets a plain one
      const known = error instanceof ExtError || error instanceof RateLimitError;
      if (!known) console.error(safeErrorText(error, "extension request failed"));
      return extJson(request, { error: known ? error.message : "Something went wrong on our side. Try again in a moment." }, known ? error.status : 500);
    }
  };
}

// a problem we can explain to the person using the extension
export class ExtError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
