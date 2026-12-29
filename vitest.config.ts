import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// The page, style and script are imported as text, the same way wrangler bundles them.
const uiAsText = {
  name: "ui-as-text",
  enforce: "pre" as const,
  load(id: string) {
    if (/\/src\/ui\/[^/]+\.(html|css|js)$/.test(id)) return "export default " + JSON.stringify(readFileSync(id, "utf8")) + ";";
    return null;
  },
};

export default defineConfig({
  plugins: [uiAsText, cloudflareTest({ main: "./src/index.ts", miniflare: { compatibilityDate: "2026-12-01", durableObjects: { COUNTER: { className: "Counter", useSQLite: true } } } })],
  test: { include: ["test/**/*.test.ts"] },
});
