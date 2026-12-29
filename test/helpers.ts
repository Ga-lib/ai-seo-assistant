import { Fetcher, type FetchImpl } from "../src/fetcher.ts";

export type Files = Record<string, { body?: string; status?: number; type?: string; headers?: Record<string, string> }>;

/** A pretend internet. Addresses that are not listed answer 404. */
export function web(files: Files): { fetcher: Fetcher; asked: string[] } {
  const asked: string[] = [];
  const impl: FetchImpl = async (url) => {
    asked.push(url);
    const file = files[url];
    if (!file) return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
    return new Response(file.body ?? "", { status: file.status ?? 200, headers: { "content-type": file.type ?? "text/html", ...file.headers } });
  };
  return { fetcher: new Fetcher(impl, async () => ["93.184.215.14"]), asked };
}
