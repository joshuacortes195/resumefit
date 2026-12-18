import { describe, expect, it } from "vitest";
import { isSafeTarget } from "./target";

describe("which addresses the runner may open", () => {
  it("documents must be https on a public name", () => {
    expect(isSafeTarget("https://job-boards.greenhouse.io/acme/jobs/1", "document")).toBe(true);
    expect(isSafeTarget("http://job-boards.greenhouse.io/acme/jobs/1", "document")).toBe(false);
    expect(isSafeTarget("file:///etc/passwd", "document")).toBe(false);
    expect(isSafeTarget("data:text/html,hi", "subresource")).toBe(false);
  });

  it("subresources may be http or https on a public name", () => {
    expect(isSafeTarget("http://cdn.example.com/app.js", "subresource")).toBe(true);
    expect(isSafeTarget("https://cdn.example.com/app.js", "subresource")).toBe(true);
  });

  it("refuses an address with a login in it", () => {
    expect(isSafeTarget("https://user:pass@example.com/", "document")).toBe(false);
    expect(isSafeTarget("https://user@example.com/", "document")).toBe(false);
  });

  it("refuses ipv4 in loopback, private, link local, carrier nat and metadata ranges", () => {
    for (const host of ["127.0.0.1", "127.255.0.9", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.255.255", "0.0.0.0"]) {
      expect(isSafeTarget(`https://${host}/`, "document"), host).toBe(false);
    }
  });

  it("allows ipv4 just outside those ranges", () => {
    for (const host of ["172.15.0.1", "172.32.0.1", "192.169.0.1", "100.128.0.1", "8.8.8.8"]) {
      expect(isSafeTarget(`https://${host}/`, "document"), host).toBe(true);
    }
  });

  it("refuses ipv4 written in other forms, which the url parser turns into dotted numbers", () => {
    expect(isSafeTarget("https://0x7f.0.0.1/", "document")).toBe(false);
    expect(isSafeTarget("https://2130706433/", "document")).toBe(false);
    expect(isSafeTarget("https://127.1/", "document")).toBe(false);
  });

  it("refuses ipv6 loopback, unique local, link local and mapped ipv4", () => {
    for (const host of ["[::1]", "[::]", "[fc00::1]", "[fd12:3456::1]", "[fe80::1]", "[febf::1]", "[::ffff:127.0.0.1]"]) {
      expect(isSafeTarget(`https://${host}/`, "document"), host).toBe(false);
    }
  });

  it("allows public ipv6", () => {
    expect(isSafeTarget("https://[2001:db8::1]/", "document")).toBe(true);
  });

  it("refuses localhost, local and internal names, and single label hosts", () => {
    for (const host of ["localhost", "localhost.", "api.localhost", "printer.local", "db.internal", "intranet"]) {
      expect(isSafeTarget(`https://${host}/`, "document"), host).toBe(false);
    }
  });

  it("never loads linkedin or indeed as a document, subdomains included, even when the tests allow local targets", () => {
    for (const host of ["www.linkedin.com", "linkedin.com", "uk.indeed.com", "indeed.com"]) {
      expect(isSafeTarget(`https://${host}/jobs/view/1`, "document"), host).toBe(false);
      expect(isSafeTarget(`https://${host}/jobs/view/1`, "document", true), host).toBe(false);
    }
    // a look-alike name is not blocked
    expect(isSafeTarget("https://notlinkedin.com/", "document")).toBe(true);
  });

  it("allows plain http to a local address only when the tests allow it", () => {
    expect(isSafeTarget("http://127.0.0.1:4000/brightside/jobs/1", "document")).toBe(false);
    expect(isSafeTarget("http://127.0.0.1:4000/brightside/jobs/1", "document", true)).toBe(true);
  });
});
