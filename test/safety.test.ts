import { describe, expect, it } from "vitest";
import { Fetcher, MAX_BYTES, OverBudget } from "../src/fetcher.ts";
import { Blocked, isPublicIp, parseTarget } from "../src/safe-url.ts";
import { web } from "./helpers.ts";

describe("addresses", () => {
  it("adds https and drops the fragment", () => {
    expect(parseTarget(" example.com/a#b ").href).toBe("https://example.com/a");
  });

  it.each([
    "http://localhost", "http://127.0.0.1", "http://2130706433", "http://0x7f.1", "http://[::1]", "http://10.0.0.5", "http://169.254.169.254/latest",
    "http://router.local", "http://metadata.google.internal", "http://intranet", "http://localhost.", "ftp://example.com", "file:///etc/passwd",
    "javascript:alert(1)", "http://user:pw@example.com", "http://example.com:8080", "",
  ])("refuses %s", (address) => {
    expect(() => parseTarget(address)).toThrow(Blocked);
  });

  it.each(["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "100.64.0.1", "169.254.169.254", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "2002:7f00:1::", "2001:db8::1", "64:ff9b::a00:1"])(
    "treats %s as private", (ip) => expect(isPublicIp(ip)).toBe(false),
  );

  it.each(["93.184.215.14", "8.8.8.8", "172.32.0.1", "2606:4700::6810:1", "2001:4860:4860::8888"])("treats %s as public", (ip) => expect(isPublicIp(ip)).toBe(true));
});

describe("fetching", () => {
  it("refuses a name that resolves to a private address", async () => {
    let fetched = 0;
    const fetcher = new Fetcher(async () => (fetched++, new Response("x")), async () => ["93.184.215.14", "127.0.0.1"]);
    await expect(fetcher.get("https://rebind.example.com")).rejects.toThrow("private address");
    expect(fetched).toBe(0);
  });

  it("checks every redirect before following it", async () => {
    const { fetcher, asked } = web({ "https://a.example.com/": { status: 302, headers: { location: "http://127.0.0.1/admin" } } });
    await expect(fetcher.get("https://a.example.com/")).rejects.toThrow(Blocked);
    expect(asked).toEqual(["https://a.example.com/"]);
  });

  it("stops a redirect loop", async () => {
    const { fetcher, asked } = web({ "https://a.example.com/": { status: 301, headers: { location: "/" } } });
    await expect(fetcher.get("https://a.example.com/")).rejects.toThrow("Too many redirects");
    expect(asked).toHaveLength(5);
  });

  it("cuts off a page that is too large", async () => {
    const { fetcher } = web({ "https://big.example.com/": { body: "a".repeat(MAX_BYTES + 5000) } });
    const got = await fetcher.get("https://big.example.com/");
    expect(got.truncated).toBe(true);
    expect(got.body).toHaveLength(MAX_BYTES);
  });

  it("stops when one report has used its requests", async () => {
    const fetcher = new Fetcher(async () => new Response("ok"), async () => ["8.8.8.8"], 3);
    await fetcher.get("https://a.example.com/");
    await expect(fetcher.get("https://a.example.com/two")).rejects.toThrow(OverBudget);
  });
});
