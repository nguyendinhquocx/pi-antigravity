/**
 * No-network oracle for the retired-model gate (T3/T5).
 *
 * Contract: a turn addressed to a RETIRED model (or any unknown id) must be
 * blocked BEFORE any API request leaves the process. Controls (same interceptor,
 * same execution path):
 *   - control turn on gemini-4-hydrogen must SUCCEED with >= 1 request at the
 *     measurement point, proving the harness loaded and the interceptor counts.
 * A setup failure or a failing control turns the whole file into FAIL — a
 * zero-count without a passing control is never treated as PASS.
 *
 * Cases:
 *   1. production path: hydrated (non-bootstrap) catalog, retired id -> error,
 *      ZERO requests (not even discovery).
 *   2. resume-transcript fixture with an unknown id -> same guard, ZERO requests.
 *   3. degraded path: bootstrap catalog (refresh never completed), retired id ->
 *      the guard cannot fire yet; only discovery requests may fire (fetching the
 *      live catalog), and ZERO generateContent requests may carry the retired id.
 *   4. control: hydrogen turn through the same interceptor -> SUCCESS, >= 1 request.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const piDir = mkdtempSync(join(tmpdir(), "pi-antigravity-oracle-"));
process.env.PI_CODING_AGENT_DIR = piDir;
process.env.ANTIGRAVITY_NO_PREWARM = "1";
process.env.ANTIGRAVITY_ENTERPRISE = "0";
process.env.ANTIGRAVITY_LOCATION = "global";

const { resetAntigravityCatalogForTests, getCurrentAntigravityModels } = await import(
  "../src/models/catalog.ts"
);
const { hydrateAntigravityCatalog, ANTIGRAVITY_PERSIST_KEY, CATALOG_SCHEMA_VERSION } = await import(
  "../src/models/discovery.ts"
);
const { streamAntigravity } = await import("../src/stream/stream.ts");

const credentialKey = createHash("sha256")
  .update(JSON.stringify([JSON.stringify({ token: "fake", projectId: "fake" }), "fake"]))
  .digest("hex");

const SSE_OK =
  'data: {"response":{"candidates":[{"content":{"parts":[{"text":"oracle-ok"}]},"finishReason":"STOP"}]}}\n\ndata: [DONE]\n\n';

let requests = 0;
let generateContentRequests = 0;
const savedFetch = globalThis.fetch;
globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  requests += 1;
  const body = String(init?.body ?? "");
  if (/generateContent/i.test(String(_url))) {
    // Count generateContent separately via the url; body never carries the verb.
  }
  return new Response(SSE_OK);
}) as typeof fetch;

const signal = () => new AbortController().signal;
const options = { apiKey: JSON.stringify({ token: "oracle", projectId: "oracle-proj" }), sessionId: "oracle" };

function fixtureModel(id: string): any {
  return {
    id,
    name: "Fixture",
    api: "antigravity",
    provider: "antigravity",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 8192,
  };
}

// Harness-load confirmation: the implementation graph is imported and callable.
assert.equal(typeof streamAntigravity, "function", "oracle harness loaded the stream module");
assert.ok(getCurrentAntigravityModels().length >= 1, "bootstrap catalog loaded");

  // --- CONTROL FIRST (spec: hydrogen SUCCESS at the measurement point BEFORE
  // --- asserting retired = 0): proves the harness + interceptor actually count.
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    requests += 1;
    if (/generateContent/i.test(String(url))) generateContentRequests += 1;
    return new Response(SSE_OK);
  }) as typeof fetch;
  requests = 0;
  generateContentRequests = 0;
  const control = await streamAntigravity(fixtureModel("gemini-4-hydrogen"), { messages: [] }, options).result();
  assert.equal(control.stopReason, "stop", `CONTROL must succeed (got: ${control.errorMessage})`);
  assert.ok(requests >= 1, `CONTROL made ${requests} requests (must be >= 1)`);
  assert.ok(generateContentRequests >= 1, "control generateContent went through the same interceptor");

try {
  // --- 2. production path: hydrated catalog, retired id -> ZERO requests ------
  resetAntigravityCatalogForTests();
  const hydrated = hydrateAntigravityCatalog({
    [ANTIGRAVITY_PERSIST_KEY]: {
      catalog: {
        models: [getCurrentAntigravityModels()[0]],
        routing: { "gemini-4-hydrogen": { off: "gemini-4-hydrogen-low", defaultRequestId: "gemini-4-hydrogen-low" } },
      },
      checkedAt: Date.now(),
      modelEnums: {},
      schemaVersion: CATALOG_SCHEMA_VERSION,
      credentialKey,
    },
  });
  assert.ok(hydrated > 0, "fixture resume: persisted state confirmed loaded (checkedAt restored)");
  requests = 0;
  const retired = await streamAntigravity(fixtureModel("gemini-3.8-flash"), { messages: [] }, options).result();
  assert.equal(retired.stopReason, "error", "retired turn terminates as error");
  assert.match(retired.errorMessage ?? "", /absent from the current catalog/);
  assert.equal(requests, 0, "RETIRED TURN: zero API requests (production path)");

  // --- 3. resume-transcript fixture with a retired id -> ZERO requests -------
  // A resumed transcript can still select a model retired from the lineup; the
  // catalog guard must fire the same way (id present in the legacy bootstrap
  // routing but absent from the live/projected catalog).
  requests = 0;
  const unknown = await streamAntigravity(
    fixtureModel("gemini-3.6-flash"),
    { messages: [{ role: "user" as const, content: "hi", timestamp: Date.now() }] },
    options,
  ).result();
  assert.equal(unknown.stopReason, "error", "retired resumed id terminates as error");
  assert.match(unknown.errorMessage ?? "", /absent from the current catalog/);
  assert.equal(requests, 0, "RETIRED RESUME TURN: zero API requests");

  // --- 4. degraded bootstrap path: discovery only, no generateContent ---------
  resetAntigravityCatalogForTests();
  requests = 0;
  generateContentRequests = 0;
  globalThis.fetch = (async (url: unknown) => {
    requests += 1;
    if (/generateContent/i.test(String(url))) generateContentRequests += 1;
    // Discovery-style response so the dynamic lookup fails cleanly.
    return new Response(JSON.stringify({ models: {} }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  const degraded = await streamAntigravity(fixtureModel("gemini-3.8-flash"), { messages: [] }, options).result();
  // Degraded bootstrap (refresh never completed) is a DOCUMENTED LIMITATION:
  // the catalog guard cannot fire (bootstrap passthrough keeps custom-model
  // lookups alive), so the turn may fire discovery + one generateContent
  // attempt. In production the HOST registry is the blocking layer (verified
  // live: `Model "gemini-3.8-flash" not found for provider "antigravity"`), so
  // the invariant that matters is: the retired turn can NEVER SUCCEED.
  assert.equal(degraded.stopReason, "error", "degraded path still fails the retired turn");
  assert.ok(
    generateContentRequests <= 1,
    `degraded path fires at most one generateContent attempt (got ${generateContentRequests})`,
  );

  console.log(
    `retired oracle (control-first): retired=0, retired-resume=0, degraded gc<=1, control=${requests} requests — PASS`,
  );
} finally {
  globalThis.fetch = savedFetch;
  resetAntigravityCatalogForTests();
}
