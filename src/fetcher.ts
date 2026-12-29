/** Fetches pages with limits on redirects, size, time and the number of requests. */
import { Blocked, isPublicIp, parseTarget } from "./safe-url.ts";

export const MAX_REDIRECTS = 4;
export const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 8000;
const AGENT = "AI-SEO-Assistant/1.0 (+https://github.com/Ga-lib/ai-seo-assistant)";

export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

/** Answers the app gave itself, so there was no network time to measure. */
export const fromMemory = new WeakSet<Response>();

export interface Got {
  url: string;
  status: number;
  headers: Headers;
  body: string;
  redirects: string[];
  ms: number;
  local: boolean;
  truncated: boolean;
}

export class OverBudget extends Error {
  override name = "OverBudget";
}

async function readCapped(response: Response, max: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body || max === 0) {
    await response.body?.cancel();
    return { text: "", truncated: false };
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
    if (size > max) truncated = true;
  }
  if (size >= max) truncated = true;
  await reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const part of parts) {
    const piece = part.subarray(0, all.length - at);
    all.set(piece, at);
    at += piece.length;
  }
  const charset = /charset=["']?([\w-]+)/i.exec(response.headers.get("content-type") ?? "")?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder();
  }
  return { text: decoder.decode(all), truncated };
}

export class Fetcher {
  private hosts = new Map<string, Promise<void>>();
  used = 0;

  constructor(
    private fetchImpl: FetchImpl,
    /** Looks up the addresses of a host. Each lookup counts against the budget. */
    private resolve: (host: string) => Promise<string[]>,
    /** Workers on the free plan allow 50 outgoing requests for one visit. */
    private budget = 44,
  ) {}

  private spend(n = 1): void {
    if (this.used + n > this.budget) throw new OverBudget("This page needs more requests than one report allows.");
    this.used += n;
  }

  private check(host: string): Promise<void> {
    let known = this.hosts.get(host);
    if (!known) {
      this.spend(2);
      known = this.resolve(host).then((ips) => {
        if (!ips.length) throw new Blocked("The domain " + host + " does not resolve.");
        if (!ips.every(isPublicIp)) throw new Blocked("The domain " + host + " points to a private address.");
      });
      this.hosts.set(host, known);
    }
    return known;
  }

  /** Opens an address. Every redirect target is checked again before it is followed. */
  async get(address: string, maxBytes = MAX_BYTES): Promise<Got> {
    let url = parseTarget(address);
    const redirects: string[] = [];
    const start = Date.now();
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (;;) {
      await this.check(url.hostname);
      this.spend();
      const response = await this.fetchImpl(url.href, {
        redirect: "manual",
        signal,
        headers: { "user-agent": AGENT, accept: "text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.5" },
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        if (redirects.length >= MAX_REDIRECTS) throw new Blocked("Too many redirects.");
        url = parseTarget(new URL(location, url).href);
        redirects.push(url.href);
        continue;
      }
      const { text, truncated } = await readCapped(response, maxBytes);
      return { url: url.href, status: response.status, headers: response.headers, body: text, redirects, ms: Date.now() - start, local: fromMemory.has(response), truncated };
    }
  }
}

/** DNS over HTTPS, so that names pointing at private addresses are caught. */
export function dohResolver(fetchImpl: FetchImpl): (host: string) => Promise<string[]> {
  return async (host) => {
    const lookups = [1, 28].map(async (type) => {
      const response = await fetchImpl("https://cloudflare-dns.com/dns-query?type=" + type + "&name=" + encodeURIComponent(host), {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("The domain lookup failed. Try again.");
      const data = (await response.json()) as { Answer?: { type: number; data: string }[] };
      return (data.Answer ?? []).filter((a) => a.type === type).map((a) => a.data);
    });
    return (await Promise.all(lookups)).flat();
  };
}
