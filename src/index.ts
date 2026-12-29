import { OutOfAllowance, suggestImprovements, suggestKeywords, type ModelRunner } from "./ai.ts";
import { PageError, runAudit } from "./audit.ts";
import { dohResolver, Fetcher, OverBudget, type FetchImpl, fromMemory } from "./fetcher.ts";
import { Counter, PER_USER } from "./limits.ts";
import { Blocked, parseTarget } from "./safe-url.ts";
import { sample } from "./samples.ts";
import client from "./ui/client.js";
import page from "./ui/index.html";
import style from "./ui/style.css";

export { Counter };

export interface Env {
  AI: ModelRunner;
  LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  COUNTER: DurableObjectNamespace<Counter>;
}

const SECURITY = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const file = (body: string, type: string): Response => new Response(body, { headers: { ...SECURITY, "content-type": type + "; charset=utf-8", "cache-control": "no-cache" } });
const json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: { ...SECURITY, "cache-control": "no-store" } });

/** The app's own sample pages are answered here. Every other address goes to the internet. */
export function router(origin: string, outside: FetchImpl): { fetch: FetchImpl; resolve: (host: string) => Promise<string[]> } {
  const self = new URL(origin).hostname;
  const doh = dohResolver(outside);
  return {
    resolve: (host) => (host === self ? Promise.resolve(["104.16.0.1"]) : doh(host)),
    fetch: async (address, init) => {
      const url = new URL(address);
      if (url.hostname !== self) return outside(address, init);
      const answer = own(url.pathname, origin) ?? sample(url.pathname, origin) ?? new Response("Not found", { status: 404 });
      fromMemory.add(answer);
      return answer;
    },
  };
}

function own(path: string, origin: string): Response | null {
  if (path === "/") return file(page, "text/html");
  if (path === "/app.js") return file(client, "text/javascript");
  if (path === "/style.css") return file(style, "text/css");
  if (path === "/robots.txt") return file("User-agent: *\nAllow: /\nSitemap: " + origin + "/sitemap.xml\n", "text/plain");
  if (path === "/sitemap.xml") return file('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' + origin + "/</loc></url></urlset>", "application/xml");
  return null;
}

async function address(request: Request): Promise<URL> {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) throw new Blocked("Send the request as JSON.");
  // Read at most 4 KB, whatever the headers claim.
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > 4000) {
      await reader.cancel();
      throw new Blocked("This request is too large.");
    }
  }
  let body: { url?: unknown };
  try {
    body = JSON.parse(text) as { url?: unknown };
  } catch {
    throw new Blocked("Send the request as JSON.");
  }
  if (typeof body?.url !== "string") throw new Blocked("Enter one page link.");
  return parseTarget(body.url);
}

async function report(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
  const origin = new URL(request.url).origin;
  const user = request.headers.get("cf-connecting-ip") ?? "local";
  const target = await address(request);
  if (!(await env.LIMITER.limit({ key: user })).success) return json({ error: "Too many reports in a minute. Wait a moment and try again." }, 429);
  const share = await env.COUNTER.get(env.COUNTER.idFromName("all")).take(user, new Date().toISOString().slice(0, 10));
  if (share === "user") return json({ error: "You have used your " + PER_USER + " reports for today. They return at 00:00 UTC." }, 429);

  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  const send = (data: unknown): Promise<void> => writer.write(new TextEncoder().encode(JSON.stringify(data) + "\n")).catch(() => {});

  const work = async (): Promise<void> => {
    let stage = "audit";
    try {
      const net = router(origin, (url, init) => fetch(url, init));
      const audit = await runAudit(new Fetcher(net.fetch, net.resolve), target.href);
      await send({ type: "audit", url: audit.url, checks: audit.checks });
      stage = "keywords";
      if (share === "no-ai") throw new OutOfAllowance("Today's shared AI reports are used up. The audit still works. AI returns at 00:00 UTC.");
      if (audit.page.text.length < 40) throw new PageError("The page has too little readable text for AI. Pages drawn by JavaScript can look empty.");
      const groups = await suggestKeywords(env.AI, audit.page);
      await send({ type: "keywords", groups });
      stage = "suggestions";
      await send({ type: "suggestions", items: await suggestImprovements(env.AI, audit, groups) });
    } catch (error) {
      const known = error instanceof Error && (error instanceof Blocked || error instanceof PageError || error instanceof OverBudget || error instanceof OutOfAllowance || /^The (AI|model)/.test(error.message));
      if (!known) console.error(error);
      await send({ type: "error", stage, message: known ? (error as Error).message : "Something went wrong. Please try again." });
    } finally {
      await send({ type: "done" });
      await writer.close().catch(() => {});
    }
  };
  context.waitUntil(work());
  return new Response(stream.readable, { headers: { ...SECURITY, "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "content-encoding": "identity" } });
}

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/report") {
        return request.method === "POST" ? await report(request, env, context) : json({ error: "Use POST." }, 405);
      }
      if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Use GET." }, 405);
      if (url.pathname === "/api/health") return json({ ok: true });
      return own(url.pathname, url.origin) ?? sample(url.pathname, url.origin) ?? json({ error: "There is no such address." }, 404);
    } catch (error) {
      if (error instanceof Blocked) return json({ error: error.message }, 400);
      console.error(error);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  },
};
