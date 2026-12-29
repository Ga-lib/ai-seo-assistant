import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index.ts";

const env = (over: { minute?: boolean; day?: "ok" | "user" | "no-ai" } = {}): Env => ({
  AI: {
    run: async (_model, input) => {
      const system = (input as { messages: { content: string }[] }).messages[0]!.content;
      const content = system.startsWith("You suggest") ? { commercial: ["fresh bread"] } : { title: "Rahim's Bakery: Fresh Bread and Cakes in Tongi", description: "", h1: "Rahim's Bakery in Tongi", headings: [] };
      return { choices: [{ message: { content: JSON.stringify(content) } }] };
    },
  },
  LIMITER: { limit: async () => ({ success: over.minute ?? true }) },
  COUNTER: { idFromName: () => null, get: () => ({ take: async () => over.day ?? "ok" }) } as unknown as Env["COUNTER"],
});

const APP = "https://app.example.com";
const waits: Promise<unknown>[] = [];
const context = { waitUntil: (p: Promise<unknown>) => void waits.push(p) } as unknown as ExecutionContext;
const post = (url: unknown, e = env()) => worker.fetch(new Request(APP + "/api/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) }), e, context);
const lines = async (response: Response) => (await response.text()).trim().split("\n").map((l) => JSON.parse(l) as { type: string; message?: string });

afterEach(() => vi.unstubAllGlobals());

describe("the app", () => {
  it("serves the page with security headers", async () => {
    const response = await worker.fetch(new Request(APP + "/"), env(), context);
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(await response.text()).toContain("AI SEO Assistant");
  });

  it("refuses a local address, a large body and a plain GET", async () => {
    expect((await post("http://localhost/")).status).toBe(400);
    expect((await post("a".repeat(5000))).status).toBe(400);
    expect((await worker.fetch(new Request(APP + "/api/report"), env(), context)).status).toBe(405);
  });

  it("limits each user", async () => {
    expect((await post("example.com", env({ minute: false }))).status).toBe(429);
    expect((await post("example.com", env({ day: "user" }))).status).toBe(429);
  });

  it("streams all three steps for a sample page without using the internet", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("no internet in tests")));
    const out = await lines(await post(APP + "/samples/bakery"));
    expect(out.map((l) => l.type)).toEqual(["audit", "keywords", "suggestions", "done"]);
  });

  it("still audits when the shared AI share is used up", async () => {
    const out = await lines(await post(APP + "/samples/bakery", env({ day: "no-ai" })));
    expect(out.map((l) => l.type)).toEqual(["audit", "error", "done"]);
    expect(out[1]!.message).toContain("audit still works");
  });
});

describe("response time of a built-in sample", () => {
  it("is not counted as a pass, because nothing was measured", async () => {
    // A clock that moves on every read, as on a slow test machine.
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 5));
    const out = await lines(await post(APP + "/samples/bakery"));
    clock.mockRestore();
    const speed = (out[0] as unknown as { checks: { id: string; status: string }[] }).checks.find((c) => c.id === "speed")!;
    expect(speed.status).toBe("info");
  });
});
