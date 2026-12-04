import { z } from "zod";
import type { CurrentUser } from "@/lib/auth";
import { userForDashboardToken } from "@/lib/data/dashboard-token";
import { safeErrorText } from "@/lib/log";
import { RateLimitError, rateLimit, type RateBucket } from "@/lib/rate-limit";

// these addresses are only called server to server, from the person's own dashboard backend. so no browser is ever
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

// works out whose job hunt is being read from the dashboard key, null without a valid one
export async function dashboardUser(request: Request): Promise<CurrentUser | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return token ? userForDashboardToken(token) : null;
}

// wraps a dashboard endpoint: checks the key, counts the request against its rate limit, catches errors
export function dashboardRoute(bucket: RateBucket, handler: (request: Request, user: CurrentUser) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    try {
      const user = await dashboardUser(request);
      if (!user) return Response.json({ error: "Missing or unknown dashboard key." }, { status: 401 });
      await rateLimit(user.id, bucket);
      const result = await handler(request, user);
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      // our own messages are safe to send back, anything else gets a plain one
      const known = error instanceof DashboardError || error instanceof RateLimitError;
      if (!known) console.error(safeErrorText(error, "dashboard request failed"));
      return Response.json({ error: known ? error.message : "Something went wrong on our side. Try again in a moment." }, { status: known ? error.status : 500 });
    }
  };
}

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
