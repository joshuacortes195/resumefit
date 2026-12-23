import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { fromAnotherSite } from "@/lib/same-origin";
// the same settings the server side sign in client uses, so the session cookies cannot be read by scripts in the page and last 90 days
import { SESSION_COOKIE, withSessionAge } from "@/lib/supabase/session-cookie";

// pages anyone can open without signing in, the security contact file included. single pages have to match whole,
// so a look alike like /sign-in-x or /scans/sample-x still needs a sign in, and only the folders below take anything under them
const PUBLIC = /^\/(?:(?:sign-in|privacy|terms|robots\.txt|\.well-known\/security\.txt|api\/health|api\/cron\/feed|scan|scans\/sample)$|(?:auth|api\/ext|api\/dashboard|api\/email|api\/runner)\/)/;

// pages that are the same for everyone, so a shared cache may keep them. everything else is one person's own
const SAME_FOR_EVERYONE = /^\/(sign-in|privacy|terms|scan|scans\/sample|\.well-known\/security\.txt)?$/;

// the last touches on every answer: the content policy, and a private mark on anything that depends on who is signed in,
// so it is never kept by a cache that other people share
function finish(request: NextRequest, response: NextResponse): NextResponse {
  response.headers.set("Content-Security-Policy", request.headers.get("Content-Security-Policy") ?? "");
  if (!SAME_FOR_EVERYONE.test(request.nextUrl.pathname)) {
    response.headers.set("Cache-Control", "private, no-store");
    // and search engines are told to leave it out, in case a link to it ever turns up somewhere public
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

// what the browser is allowed to load and where it may send things. scripts only run when they carry this request's code,
// or were loaded by one that does, so a script someone manages to inject is refused. the dev server needs eval for hot reloading
function contentPolicy(nonce: string): string {
  const dev = process.env.NODE_ENV !== "production";
  // the sign in check from cloudflare, only let in when its site key is set. without the key the policy is exactly as before
  const captcha = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? " https://challenges.cloudflare.com" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}${captcha}`,
    // styles written on an element, like the fill of a score ring, cannot carry a code
    "style-src 'self' 'unsafe-inline'",
    // the only pictures from somewhere else are the little company logos on the job pages
    "img-src 'self' data: blob: https://icons.duckduckgo.com",
    "font-src 'self' data:",
    // the pages only ever talk to the app itself, and to the sign in check when it is on
    `connect-src 'self'${dev ? " ws: http://localhost:*" : ""}${captcha}`,
    // the sign in check draws itself in a little frame
    ...(captcha ? [`frame-src 'self'${captcha}`] : []),
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join("; ");
}

// the names this computer goes by
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// runs before every page: keeps the sign in session fresh and sends signed out visitors to the sign in page
export async function proxy(request: NextRequest) {
  // a new code for every request. it rides on the request so the page can put it on its own scripts
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  request.headers.set("x-nonce", nonce);
  request.headers.set("Content-Security-Policy", contentPolicy(nonce));
  if (fromAnotherSite(request)) return finish(request, NextResponse.json({ error: "That request did not come from ResumeFit." }, { status: 403 }));

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  // on your own machine there is no sign in, so the app must only ever answer this computer.
  // without this, anyone on the same wifi could open it and read everything
  if (!url || !key) {
    const host = (request.headers.get("host") ?? "").replace(/:\d+$/, "");
    if (!LOCAL_HOSTS.has(host)) return new NextResponse("ResumeFit is running in local mode and only answers on this computer.", { status: 403 });
    return finish(request, NextResponse.next({ request }));
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookieOptions: SESSION_COOKIE,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items) => {
        // refreshed session cookies go onto both the request and the answer
        for (const { name, value } of items) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of items) response.cookies.set(name, value, withSessionAge(options));
      },
    },
  });
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  if (!user && !PUBLIC.test(pathname) && pathname !== "/") {
    // api calls get a plain "not signed in", pages get sent to sign in
    if (pathname.startsWith("/api/")) return finish(request, NextResponse.json({ error: "Sign in first." }, { status: 401 }));
    const signIn = request.nextUrl.clone();
    signIn.pathname = "/sign-in";
    signIn.search = "";
    return finish(request, NextResponse.redirect(signIn));
  }
  return finish(request, response);
}

// skip only the framework's own assets and the few real picture files. an address that merely ends in .png still gets
// the policy and the sign in check like any other page
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|landing/).*)"] };
