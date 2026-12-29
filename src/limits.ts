/** Daily limits, kept in one Durable Object so that they hold everywhere. */
import { DurableObject } from "cloudflare:workers";

export const PER_USER = 15;
export const PER_DAY = 80;

export class Counter extends DurableObject {
  /** Counts one report. Returns why it is refused, or "ok". "no-ai" means the shared AI share is used up. */
  take(user: string, day: string): "ok" | "user" | "no-ai" {
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS used (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))");
    sql.exec("DELETE FROM used WHERE day <> ?", day);
    const count = (who: string): number => Number(sql.exec("SELECT n FROM used WHERE day = ? AND who = ?", day, who).toArray()[0]?.["n"] ?? 0);
    const add = (who: string): void => void sql.exec("INSERT INTO used VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1", day, who);
    if (count(user) >= PER_USER) return "user";
    add(user);
    if (count("*ai") >= PER_DAY) return "no-ai";
    add("*ai");
    return "ok";
  }
}
