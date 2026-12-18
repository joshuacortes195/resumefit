// which addresses the runner's browser may open. checked on the address text before anything connects, and again for every request the page makes
// known limits: this is a text check only, so a public name that resolves to a private address is not caught here, and websocket connections are not routed through the check
// sites whose rules forbid tools. a document is never loaded there, even through a redirect from a shortener
const BLOCKED_DOCUMENT_HOSTS = /(^|\.)(linkedin|indeed)\.com$/;

// true for an ip version 4 address in a range that only this machine or its network can reach
function privateV4(parts: number[]): boolean {
  const [a = -1, b = -1] = parts;
  return (
    a === 0 || // this network, 0.0.0.0 lands on this machine
    a === 10 || // private
    a === 127 || // loopback
    (a === 169 && b === 254) || // link local, cloud metadata lives here
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 168) || // private
    (a === 100 && b >= 64 && b <= 127) // carrier grade nat
  );
}

// true for an ip version 6 address that only this machine or its network can reach
function privateV6(host: string): boolean {
  // the loopback, the unspecified address, and anything written with a leading :: (including mapped ipv4) are refused
  if (host.startsWith("::")) return true;
  const first = parseInt(host.split(":")[0] ?? "", 16);
  // unique local fc00::/7 and link local fe80::/10
  return (first >= 0xfc00 && first <= 0xfdff) || (first >= 0xfe80 && first <= 0xfebf);
}

// true when the address is one the runner may open. documents must be https. subresources may be http or https.
// allowPrivate is for the tests only, it lets the local fake server stand in for a job site
export function isSafeTarget(raw: string, kind: "document" | "subresource", allowPrivate = false): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && (kind === "subresource" || allowPrivate))) return false;
  // a login inside the address is never used
  if (url.username || url.password) return false;
  if (kind === "document" && BLOCKED_DOCUMENT_HOSTS.test(url.hostname)) return false;
  if (allowPrivate) return true;

  const host = url.hostname;
  // ipv6 literals come in brackets
  if (host.startsWith("[")) return !privateV6(host.slice(1, -1));
  // ipv4 literals have been normalised by the url parser, so 0x7f.1 and 2130706433 both show up as dotted numbers here
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return !privateV4(host.split(".").map(Number));
  // names with no dot (localhost, intranet), and the local and internal suffixes, are never a public job site
  const name = host.replace(/\.$/, "");
  if (!name.includes(".")) return false;
  return !/\.(local|internal|localhost)$/.test(name);
}
