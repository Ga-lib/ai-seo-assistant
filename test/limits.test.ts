import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { PER_DAY, PER_USER, type Counter } from "../src/limits.ts";

const counter = (name: string) => {
  const ns = (env as unknown as { COUNTER: DurableObjectNamespace<Counter> }).COUNTER;
  return ns.get(ns.idFromName(name));
};

describe("daily limits", () => {
  it("stops one visitor after their share and starts again the next day", async () => {
    const c = counter("one");
    for (let i = 0; i < PER_USER; i++) expect(await c.take("a", "2026-01-01")).toBe("ok");
    expect(await c.take("a", "2026-01-01")).toBe("user");
    expect(await c.take("b", "2026-01-01")).toBe("ok");
    expect(await c.take("a", "2026-01-02")).toBe("ok");
  });

  it("stops the AI for everyone after the shared limit", async () => {
    const c = counter("all");
    for (let i = 0; i < PER_DAY; i++) expect(await c.take("v" + i, "2026-01-01")).toBe("ok");
    expect(await c.take("new", "2026-01-01")).toBe("no-ai");
  });
});
