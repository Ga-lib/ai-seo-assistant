/** Step 1: every check here is plain code. No AI is used. */
import { Fetcher, OverBudget, type Got } from "./fetcher.ts";
import { parsePage, type Page } from "./parse.ts";
import { Blocked } from "./safe-url.ts";

export type Status = "pass" | "warn" | "fail" | "info";

export interface Check {
  id: string;
  label: string;
  status: Status;
  detail: string;
  items?: string[];
}

export interface Audit {
  url: string;
  checks: Check[];
  page: Page;
}

export class PageError extends Error {
  override name = "PageError";
}

const MAX_LINKS = 20;
const check = (id: string, label: string, status: Status, detail: string, items?: string[]): Check => ({ id, label, status, detail, ...(items?.length ? { items: items.slice(0, 10) } : {}) });
const short = (s: string): string => (s.length > 120 ? s.slice(0, 117) + "..." : s);

function titleCheck(page: Page): Check {
  const title = page.titles[0] ?? "";
  if (!title) return check("title", "Title", "fail", "The page has no title.");
  if (page.titles.length > 1) return check("title", "Title", "warn", "The page has " + page.titles.length + " title tags. Keep one.", page.titles);
  const n = title.length;
  if (n < 30) return check("title", "Title", "warn", "Short title (" + n + " characters). Aim for 30 to 60.", [title]);
  if (n > 60) return check("title", "Title", "warn", "Long title (" + n + " characters). Search results may cut it after about 60.", [title]);
  return check("title", "Title", "pass", "Good length (" + n + " characters).", [title]);
}

function descriptionCheck(page: Page): Check {
  const text = page.descriptions[0] ?? "";
  const id = "description";
  if (!text) return check(id, "Meta description", "fail", "The page has no meta description.");
  if (page.descriptions.length > 1) return check(id, "Meta description", "warn", "More than one meta description. Keep one.", page.descriptions);
  const n = text.length;
  if (n < 70) return check(id, "Meta description", "warn", "Short description (" + n + " characters). Aim for 70 to 160.", [text]);
  if (n > 160) return check(id, "Meta description", "warn", "Long description (" + n + " characters). It may be cut after about 160.", [text]);
  return check(id, "Meta description", "pass", "Good length (" + n + " characters).", [text]);
}

function headingCheck(page: Page): Check {
  const problems: string[] = [];
  const ones = page.headings.filter((h) => h.level === 1).length;
  if (ones === 0) problems.push("No H1 heading.");
  if (ones > 1) problems.push(ones + " H1 headings. Use one.");
  let last = 0;
  for (const h of page.headings) {
    if (last && h.level > last + 1) {
      problems.push("Level jumps from H" + last + " to H" + h.level + " at: " + (short(h.text) || "(empty)"));
      break;
    }
    last = h.level;
  }
  const empty = page.headings.filter((h) => !h.text).length;
  if (empty) problems.push(empty + " empty heading(s).");
  const list = page.headings.slice(0, 8).map((h) => "H" + h.level + ": " + (short(h.text) || "(empty)"));
  if (!problems.length) return check("headings", "Headings", "pass", "One H1 and a clean order.", list);
  return check("headings", "Headings", ones === 0 ? "fail" : "warn", problems.join(" "), list);
}

function altCheck(page: Page): Check {
  const total = page.images.length;
  const missing = page.images.filter((i) => i.alt === null);
  if (!total) return check("alt", "Image alt text", "pass", "The page has no images.");
  if (!missing.length) return check("alt", "Image alt text", "pass", "All " + total + " images have an alt attribute.");
  return check("alt", "Image alt text", missing.length * 2 > total ? "fail" : "warn", missing.length + " of " + total + " images have no alt attribute.", missing.map((i) => short(i.src || "(no source)")));
}

function mobileCheck(page: Page): Check {
  const v = (page.viewport ?? "").toLowerCase().replace(/\s+/g, "");
  if (!v) return check("mobile", "Mobile tag", "fail", "No viewport tag. The page will look tiny on phones.");
  if (!v.includes("width=device-width")) return check("mobile", "Mobile tag", "warn", "The viewport tag does not use width=device-width.", [v]);
  if (/user-scalable=(no|0)|maximum-scale=1(\.0)?(,|$)/.test(v)) return check("mobile", "Mobile tag", "warn", "The viewport tag stops people from zooming.", [v]);
  return check("mobile", "Mobile tag", "pass", "The viewport tag is set for phones.");
}

function absolute(href: string, base: string): URL | null {
  try {
    const url = new URL(href, base);
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

function canonicalCheck(page: Page, url: string, base: string): Check {
  const id = "canonical";
  if (!page.canonicals.length) return check(id, "Canonical link", "warn", "No canonical link.");
  const all = [...new Set(page.canonicals.map((c) => absolute(c, base)?.href ?? c))];
  if (all.length > 1) return check(id, "Canonical link", "fail", "Different canonical links conflict.", all);
  const target = absolute(page.canonicals[0]!, base);
  if (!page.canonicals[0] || !target || !/^https?:$/.test(target.protocol)) return check(id, "Canonical link", "fail", "The canonical link is empty or not a web address.");
  if (target.href !== url) return check(id, "Canonical link", "warn", "It points to a different address. Check that this is on purpose.", [target.href]);
  return check(id, "Canonical link", "pass", "It points to this page.");
}

/** Matches a robots.txt pattern, where * is any text and $ is the end. No regular expressions. */
export function robotsMatch(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i]!;
    if (anchored && i === parts.length - 1) return path.length - part.length >= at && path.endsWith(part);
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !anchored || at === path.length;
}

/** Reads the rules for all crawlers and the listed sitemaps. */
export function readRobots(text: string, path: string): { blocked: boolean; sitemaps: string[] } {
  const sitemaps: string[] = [];
  let forAll = false;
  let agentLine = false;
  let best = { length: -1, allow: true };
  for (const raw of text.split(/\r?\n/).slice(0, 2000)) {
    const line = raw.replace(/#.*/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "sitemap") sitemaps.push(value);
    else if (key === "user-agent") {
      forAll = (agentLine && forAll) || value === "*";
      agentLine = true;
      continue;
    } else if ((key === "allow" || key === "disallow") && forAll && value && value.length <= 500) {
      const allow = key === "allow";
      if (robotsMatch(value, path) && (value.length > best.length || (value.length === best.length && allow))) best = { length: value.length, allow };
    }
    agentLine = false;
  }
  return { blocked: !best.allow, sitemaps };
}

async function crawlChecks(fetcher: Fetcher, got: Got, page: Page): Promise<Check[]> {
  const url = new URL(got.url);
  const noindex = /noindex|\bnone\b/.test(page.robotsMeta + " " + (got.headers.get("x-robots-tag") ?? "").toLowerCase());
  let robots: Check;
  let listed: string[] = [];
  try {
    const file = await fetcher.get(url.origin + "/robots.txt", 200_000);
    const plain = !(file.headers.get("content-type") ?? "").includes("text/html");
    if (file.status === 200 && plain) {
      const rules = readRobots(file.body, url.pathname + url.search);
      listed = rules.sitemaps;
      robots = rules.blocked
        ? check("robots", "robots.txt", "fail", "robots.txt stops crawlers from reading this page.")
        : check("robots", "robots.txt", "pass", "Found, and this page is allowed.");
    } else {
      robots = check("robots", "robots.txt", "warn", file.status >= 500 ? "robots.txt returns a server error (" + file.status + ")." : "No robots.txt file.");
    }
  } catch {
    robots = check("robots", "robots.txt", "warn", "robots.txt could not be read.");
  }
  if (noindex) robots = check("robots", "Indexing", "fail", "The page says noindex, so search engines are told to leave it out.");

  const address = listed[0] ?? url.origin + "/sitemap.xml";
  let sitemap: Check;
  try {
    const file = await fetcher.get(address, 100_000);
    const looksRight = /<(\w+:)?(urlset|sitemapindex)[\s>]/.test(file.body) || /\.gz($|\?)/.test(file.url);
    sitemap = file.status === 200 && looksRight
      ? check("sitemap", "Sitemap", "pass", listed.length ? "Listed in robots.txt and readable." : "Found at /sitemap.xml.", [short(file.url)])
      : check("sitemap", "Sitemap", "warn", listed.length ? "The sitemap listed in robots.txt could not be read." : "No sitemap found.", [short(address)]);
  } catch {
    sitemap = check("sitemap", "Sitemap", "warn", "The sitemap could not be read.", [short(address)]);
  }
  return [robots, sitemap];
}

async function linkCheck(fetcher: Fetcher, page: Page, url: string, base: string): Promise<Check> {
  const self = new URL(url);
  const all = new Set<string>();
  for (const href of page.links) {
    if (!href || href.startsWith("#")) continue;
    const link = absolute(href, base);
    if (link && /^https?:$/.test(link.protocol) && link.href !== url) all.add(link.href);
  }
  // Links on the same site come first.
  const picked = [...all].sort((a, b) => Number(new URL(b).host === self.host) - Number(new URL(a).host === self.host)).slice(0, MAX_LINKS);
  const broken: string[] = [];
  let checked = 0;
  let unknown = 0;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < picked.length) {
      const link = picked[next++]!;
      try {
        const { status } = await fetcher.get(link, 0);
        if (status === 404 || status === 410 || status >= 500) broken.push(status + " " + short(link));
        // 401, 403, 429 and the like often mean a site refuses robots, not that the link is dead.
        if (status >= 400 && ![404, 410].includes(status) && status < 500) unknown++;
        else checked++;
      } catch (error) {
        if (error instanceof OverBudget) return;
        unknown++;
        if (error instanceof Blocked && error.message.includes("does not resolve")) {
          broken.push("No such domain: " + short(link));
          checked++;
          unknown--;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  const note = "Checked " + checked + " of " + all.size + " links" + (unknown ? "; " + unknown + " could not be verified" : "") + ".";
  if (broken.length) return check("links", "Broken links", "fail", broken.length + " broken. " + note, broken.sort());
  return check("links", "Broken links", "pass", all.size ? "No broken links found. " + note : "The page has no links to check.");
}

function timeCheck(got: Got): Check {
  const hops = got.redirects.length ? " after " + got.redirects.length + " redirect(s)" : "";
  // A built-in sample is answered from memory, so there is no network time to report.
  if (got.ms === 0) return check("speed", "Response time", "info", "Not measured: this page is answered from the app's own memory.");
  const detail = "The HTML arrived in " + got.ms + " ms" + hops + ", measured from a Cloudflare server.";
  return check("speed", "Response time", got.ms < 800 ? "pass" : got.ms < 2000 ? "warn" : "fail", detail);
}

export async function runAudit(fetcher: Fetcher, address: string): Promise<Audit> {
  let got: Got;
  try {
    got = await fetcher.get(address);
  } catch (error) {
    if (error instanceof Blocked || error instanceof OverBudget) throw error;
    const late = error instanceof Error && error.name === "TimeoutError";
    throw new PageError(late ? "The page took longer than 8 seconds to answer." : "The page could not be opened.");
  }
  if (got.status >= 400) throw new PageError("The page answered with error " + got.status + ". Some sites refuse automated visitors.");
  const type = got.headers.get("content-type") ?? "";
  if (type && !/text\/html|application\/xhtml/.test(type)) throw new PageError("That link is not an HTML page.");
  const page = await parsePage(got.body);
  const base = (page.base && absolute(page.base, got.url)?.href) || got.url;
  const crawl = await crawlChecks(fetcher, got, page);
  const links = await linkCheck(fetcher, page, got.url, base);
  const checks = [titleCheck(page), descriptionCheck(page), headingCheck(page), altCheck(page), links, canonicalCheck(page, got.url, base), ...crawl, mobileCheck(page), timeCheck(got)];
  if (got.truncated) checks.push(check("size", "Page size", "warn", "The page is larger than 1.5 MB. Only the first part was checked."));
  return { url: got.url, checks, page };
}
