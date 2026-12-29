import { describe, expect, it } from "vitest";
import { readRobots, robotsMatch, runAudit } from "../src/audit.ts";
import { decode, parsePage } from "../src/parse.ts";
import { web } from "./helpers.ts";

describe("reading a page", () => {
  it("takes text, but not scripts or styles", async () => {
    const page = await parsePage('<html lang="bn"><head><title>A &amp; B</title><style>p{}</style></head><body><h1>Big <em>news</em></h1><script>secret()</script><p>Body</p><svg><title>icon</title></svg></body></html>');
    expect(page.titles).toEqual(["A & B"]);
    expect(page.headings).toEqual([{ level: 1, text: "Big news" }]);
    expect(page.text).toBe("Big news Body");
    expect(page.lang).toBe("bn");
  });

  it("tells a missing alt from an empty one", async () => {
    const page = await parsePage('<img src="a"><img src="b" alt=""><img src="c" alt="Cat">');
    expect(page.images.map((i) => i.alt)).toEqual([null, "", "Cat"]);
  });

  it("decodes entities", () => expect(decode("&#65;&#x42;&lt;&unknown;")).toBe("AB<&unknown;"));
});

describe("robots.txt", () => {
  it("matches wildcards and the end sign", () => {
    expect(robotsMatch("/a*/c", "/abc/c/d")).toBe(true);
    expect(robotsMatch("/*.pdf$", "/x/y.pdf")).toBe(true);
    expect(robotsMatch("/*.pdf$", "/x/y.pdf?1")).toBe(false);
    expect(robotsMatch("/a$", "/ab")).toBe(false);
  });

  it("lets the longest rule win and ignores other crawlers", () => {
    const text = "User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nAllow: /private/ok\nSitemap: https://a.example.com/s.xml";
    expect(readRobots(text, "/page").blocked).toBe(false);
    expect(readRobots(text, "/private/x").blocked).toBe(true);
    expect(readRobots(text, "/private/ok").blocked).toBe(false);
    expect(readRobots(text, "/").sitemaps).toEqual(["https://a.example.com/s.xml"]);
  });
});

describe("audit", () => {
  it("reports broken links, and does not call a refused link broken", async () => {
    const { fetcher } = web({
      "https://a.example.com/": { body: '<a href="/gone">1</a><a href="/shy">2</a><a href="/ok">3</a><a href="mailto:x@y.z">4</a>' },
      "https://a.example.com/shy": { status: 403 },
      "https://a.example.com/ok": {},
    });
    const links = (await runAudit(fetcher, "https://a.example.com/")).checks.find((c) => c.id === "links")!;
    expect(links.status).toBe("fail");
    expect(links.items).toEqual(["404 https://a.example.com/gone"]);
    expect(links.detail).toContain("Checked 2 of 3 links; 1 could not be verified");
  });

  it("never opens a private link found on a page", async () => {
    const { fetcher, asked } = web({ "https://a.example.com/": { body: '<a href="http://127.0.0.1/">x</a><a href="http://localhost/">y</a>' } });
    await runAudit(fetcher, "https://a.example.com/");
    expect(asked.some((u) => u.includes("127.0.0.1") || u.includes("localhost"))).toBe(false);
  });

  it("reports an error page", async () => {
    await expect(runAudit(web({}).fetcher, "https://a.example.com/")).rejects.toThrow("error 404");
  });
});
