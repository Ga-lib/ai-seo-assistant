/**
 * Evaluation of step 1: pages with known problems, and which of them the checks find.
 * A "problem" is any check marked warn or fail.
 */
import { expect, it } from "vitest";
import { runAudit } from "../src/audit.ts";
import { web, type Files } from "./helpers.ts";

const SITE = "https://shop.example.com";
const TITLE = "<title>Handmade Jute Bags from Dhaka | Jute House</title>";
const DESC = '<meta name="description" content="Strong handmade jute bags from a small Dhaka workshop, with sizes for shopping, school and office use every day.">';
const VIEW = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const CANON = '<link rel="canonical" href="' + SITE + '/">';
const BODY = '<h1>Handmade jute bags</h1><h2>Sizes</h2><p>Three sizes.</p><img src="/a.jpg" alt="Jute bag"><a href="/about">About</a>';
const html = (head = TITLE + DESC + VIEW + CANON, body = BODY): string => "<!doctype html><html><head>" + head + "</head><body>" + body + "</body></html>";

const base: Files = {
  [SITE + "/"]: { body: html() },
  [SITE + "/about"]: {},
  [SITE + "/robots.txt"]: { body: "User-agent: *\nAllow: /\n", type: "text/plain" },
  [SITE + "/sitemap.xml"]: { body: "<urlset></urlset>", type: "application/xml" },
};
const page = (body: string): Files => ({ [SITE + "/"]: { body } });

const cases: { name: string; files: Files; expected: string[] }[] = [
  { name: "clean page", files: {}, expected: [] },
  { name: "no title or description", files: page(html(VIEW + CANON)), expected: ["title", "description"] },
  { name: "long title, short description", files: page(html("<title>" + "Very long title ".repeat(6) + '</title><meta name="description" content="Bags.">' + VIEW + CANON)), expected: ["title", "description"] },
  { name: "two H1 and a skipped level", files: page(html(undefined, "<h1>A</h1><h1>B</h1><h4>C</h4>")), expected: ["headings"] },
  { name: "images without alt", files: page(html(undefined, BODY + '<img src="/b.jpg"><img src="/c.jpg">')), expected: ["alt"] },
  { name: "two broken links", files: page(html(undefined, BODY + '<a href="/gone">x</a><a href="/also-gone">y</a>')), expected: ["links"] },
  { name: "no viewport, wrong canonical", files: page(html(TITLE + DESC + '<link rel="canonical" href="' + SITE + '/other">')), expected: ["mobile", "canonical"] },
  { name: "blocked by robots.txt", files: { [SITE + "/robots.txt"]: { body: "User-agent: *\nDisallow: /\n", type: "text/plain" } }, expected: ["robots"] },
  { name: "noindex page", files: page(html(TITLE + DESC + VIEW + CANON + '<meta name="robots" content="noindex">')), expected: ["robots"] },
  { name: "no robots.txt or sitemap", files: { [SITE + "/robots.txt"]: { status: 404 }, [SITE + "/sitemap.xml"]: { status: 404 } }, expected: ["robots", "sitemap"] },
];

it("finds the planted problems and raises no false alarms", async () => {
  let planted = 0;
  let found = 0;
  let extra = 0;
  const rows: string[] = [];
  for (const c of cases) {
    const audit = await runAudit(web({ ...base, ...c.files }).fetcher, SITE + "/");
    const flagged = audit.checks.filter((x) => x.status === "warn" || x.status === "fail").map((x) => x.id);
    const hit = c.expected.filter((id) => flagged.includes(id)).length;
    const alarms = flagged.filter((id) => !c.expected.includes(id));
    planted += c.expected.length;
    found += hit;
    extra += alarms.length;
    rows.push(c.name + ": " + hit + "/" + c.expected.length + (alarms.length ? " (extra: " + alarms.join(",") + ")" : ""));
  }
  console.log(rows.join("\n") + "\nTOTAL " + cases.length + " pages, found " + found + " of " + planted + ", false alarms " + extra);
  expect({ found, extra }).toEqual({ found: planted, extra: 0 });
});
