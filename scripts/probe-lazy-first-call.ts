// First-call latency probe for the lazy-loaded tools (li-perf T6 acceptance).
// Measures: dynamic import (lazy graph load) + real network call, per tool.
// Run: node scripts/run-ts.mjs scripts/probe-lazy-first-call.ts
import { performance } from "node:perf_hooks";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAccountStore, apiKeyFor } from "../src/auth/accounts.js";

const store = loadAccountStore();
const active = Object.values(store.accounts).find((a) => a.active) ?? Object.values(store.accounts)[0];
if (!active) throw new Error("No linked Antigravity account in store");
const apiKey = JSON.stringify({
  token: apiKeyFor(active).token,
  projectId: apiKeyFor(active).projectId,
});
console.log(`account=${active.email || active.accountId}`);

// --- google_search ---
{
  const t0 = performance.now();
  const { executeAntigravitySearch } = await import("../src/search/index.js");
  const tImport = Math.round(performance.now() - t0);
  const result = await executeAntigravitySearch({
    apiKey,
    query: "what is the current LTS version of Node.js",
  });
  const tCall = Math.round(performance.now() - t0);
  console.log(`google_search: import=${tImport}ms total=${tCall}ms resultBytes=${result.length} ok=${result.length > 100}`);
}

// --- read_url_content ---
{
  const t0 = performance.now();
  const { executeAntigravityWebFetch } = await import("../src/web-fetch/index.js");
  const tImport = Math.round(performance.now() - t0);
  const result = await executeAntigravityWebFetch({
    apiKey,
    url: "https://example.com",
  });
  const tCall = Math.round(performance.now() - t0);
  console.log(`read_url_content: import=${tImport}ms total=${tCall}ms resultBytes=${result.content.length} source=${result.source} ok=${result.content.length > 50}`);
}

// --- generate_image ---
{
  const cwd = mkdtempSync(join(tmpdir(), "antigravity-lazy-image-"));
  try {
    const t0 = performance.now();
    const { generateAntigravityImage } = await import("../src/image/index.js");
    const tImport = Math.round(performance.now() - t0);
    const result = await generateAntigravityImage({
      apiKey,
      cwd,
      prompt: "a single small red circle on a white background",
      path: "out.png",
    });
    const tCall = Math.round(performance.now() - t0);
    const bytes = result.savedPaths[0] ? readFileSync(result.savedPaths[0]).length : 0;
    console.log(`generate_image: import=${tImport}ms total=${tCall}ms saved=${result.savedPaths.length} bytes=${bytes} ok=${result.savedPaths.length > 0 && bytes > 1000}`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
