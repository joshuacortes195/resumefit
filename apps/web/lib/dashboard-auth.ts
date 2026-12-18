import { z } from "zod";
import type { CurrentUser } from "@/lib/auth";
import { userForDashboardToken } from "@/lib/data/dashboard-token";
import { userForEmailToken } from "@/lib/data/email-token";
import { userForRunnerToken } from "@/lib/data/runner-token";
import { safeErrorText } from "@/lib/log";
import { BAD_KEY_MESSAGE, countBadKey, RateLimitError, rateLimit, tooManyBadKeys, type RateBucket } from "@/lib/rate-limit";

// these addresses are only called server to server, from the person's own dashboard backend or mail script. so no browser is ever
// told it may call them: there are no cors headers here at all, and the extension's rules in ext-auth are left alone

// a problem we can explain to the dashboard
export class DashboardError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

// the bearer key a request carries, empty without one
function bearer(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

// works out whose job hunt is being read from the dashboard key, null without a valid one
export async function dashboardUser(request: Request): Promise<CurrentUser | null> {
  const token = bearer(request);
  return token ? userForDashboardToken(token) : null;
}

// wraps an endpoint behind one kind of key: checks it, counts the request against its rate limit, catches errors
function keyedRoute(findUser: (token: string) => Promise<CurrentUser | null>, missing: string, bucket: RateBucket, handler: (request: Request, user: CurrentUser) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    try {
      // a connection that has sent too many wrong keys is turned away before any key is looked up, so keys can't be guessed
      if (await tooManyBadKeys(request.headers)) return Response.json({ error: BAD_KEY_MESSAGE }, { status: 429 });
      const token = bearer(request);
      const user = token ? await findUser(token) : null;
      if (!user) {
        // a key that was sent and didn't work counts against the connection
        if (token) await countBadKey(request.headers);
        return Response.json({ error: missing }, { status: 401 });
      }
      await rateLimit(user.id, bucket);
      const result = await handler(request, user);
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      // our own messages are safe to send back, anything else gets a plain one
      const known = error instanceof DashboardError || error instanceof RateLimitError;
      if (!known) console.error(safeErrorText(error, "keyed request failed"));
      return Response.json({ error: known ? error.message : "Something went wrong on our side. Try again in a moment." }, { status: known ? error.status : 500 });
    }
  };
}

// a dashboard endpoint, behind the rfd_ dashboard key
export const dashboardRoute = (bucket: RateBucket, handler: (request: Request, user: CurrentUser) => Promise<unknown>) =>
  keyedRoute(userForDashboardToken, "Missing or unknown dashboard key.", bucket, handler);

// the email intake, behind the rfe_ email key and nothing else
export const emailRoute = (bucket: RateBucket, handler: (request: Request, user: CurrentUser) => Promise<unknown>) =>
  keyedRoute(userForEmailToken, "Missing or unknown email key.", bucket, handler);

// the cloud runner's routes, behind the rfr_ runner key and nothing else. no cors here either, a browser never calls them
export const runnerRoute = (bucket: RateBucket, handler: (request: Request, user: CurrentUser) => Promise<unknown>) =>
  keyedRoute(userForRunnerToken, "Missing or unknown runner key.", bucket, handler);

// how far back "since" may reach
const SINCE_DAYS = 90;

// the "since" every read takes: a full date and time like 2026-12-01T00:00:00Z, no further back than 90 days and not in the future
export const sinceSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .refine((date) => date.getTime() <= Date.now() + 60_000, "since is in the future")
  .refine((date) => date.getTime() >= Date.now() - SINCE_DAYS * 86_400_000, `since is more than ${SINCE_DAYS} days back`);

// reads the query string of a dashboard read with a schema, or explains what is wrong with it
export function readQuery<T extends z.ZodType>(request: Request, schema: T): z.infer<T> {
  const parsed = schema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw new DashboardError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "query"}: ${issue.message}`).join("; "));
  return parsed.data;
}
