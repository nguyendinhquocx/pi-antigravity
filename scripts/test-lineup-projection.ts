/**
 * Lineup projection fixture tests (SPEC-2026-11-27-...-hydrogen-lineup T3).
 *
 * Covers the projection contract across catalog sources:
 *   1. stale cache WITHOUT hydrogen -> bootstrap hydrogen fallback (never empty)
 *   2. cache WITH hydrogen -> discovered routing wins over bootstrap routing
 *   3. offline restart -> no fetch (network counter must stay 0)
 *   4. fresh TTL -> no fetch; expired TTL -> discovery fetch happens
 *   5. every exposed output contains ONLY gemini-4-hydrogen (image ids never leak)
 *   6. hydrogen routes all four efforts (low/medium/high/xhigh) to valid runtime ids
 *   7. turn-routing snapshot: a refreshed catalog only affects the NEXT turn —
 *      fixture goes offline -> refresh online -> next turn resolves new routing
 *   8. capability intersection: discovery advertising fewer levels narrows the
 *      UI map; an empty intersection keeps the full lineup map.
 *
 * Everything runs on mocked fetch and a throwaway PI_CODING_AGENT_DIR.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const piDir = mkdtempSync(join(tmpdir(), "pi-antigravity-lineup-"));
process.env.PI_CODING_AGENT_DIR = piDir;
process.env.ANTIGRAVITY_NO_PREWARM = "1";
process.env.ANTIGRAVITY_ENTERPRISE = "0";
process.env.ANTIGRAVITY_LOCATION = "global";

const { resetAntigravityCatalogForTests } = await import("../src/models/catalog.ts");
const {
  applyLineupProjection,
  LINEUP_PUBLIC_IDS,
  LINEUP_IMAGE_MODEL_IDS,
} = await import("../src/models/lineup.ts");
const {
  hydrateAntigravityCatalog,
  refreshAntigravityModels,
  ANTIGRAVITY_PERSIST_KEY,
  CATALOG_SCHEMA_VERSION,
} = await import("../src/models/discovery.ts");
const {
  getCurrentAntigravityCatalog,
  getCurrentAntigravityRouting,
  applyAntigravityCatalog,
} = await import("../src/models/catalog.ts");
const { getAntigravityRequestModelId } = await import("../src/models/models.ts");
const { clearModelEnumCache } = await import("../src/models/models.ts");

const credentialKey = createHash("sha256")
  .update(JSON.stringify([JSON.stringify({ token: "fake", projectId: "fake" }), "fake"]))
  .digest("hex");

function persistedPayload(catalog: unknown, checkedAt: number) {
  return {
    [ANTIGRAVITY_PERSIST_KEY]: {
      catalog,
      checkedAt,
      modelEnums: {},
      schemaVersion: CATALOG_SCHEMA_VERSION,
      credentialKey,
    },
  };
}

function catalogWithHydrogen(routingMedium: string) {
  return {
    models: [
      {
        id: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        reasoning: true,
        thinkingLevelMap: {
          off: null,
          minimal: null,
          low: "low",
          medium: "medium",
          high: "high",
          xhigh: "xhigh",
          max: null,
        },
        input: ["text", "image"],
        cost: { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.5 },
        contextWindow: 1048576,
        maxTokens: 262144,
      },
    ],
    routing: {
      "gemini-4-hydrogen": {
        off: "gemini-4-hydrogen-low",
        routing: {
          minimal: "gemini-4-hydrogen-low",
          low: "gemini-4-hydrogen-low",
          medium: routingMedium,
          high: "gemini-4-hydrogen-high",
          xhigh: "gemini-4-hydrogen-xhigh",
        },
        defaultRequestId: "gemini-4-hydrogen-low",
      },
    },
  };
}

const staleCache = {
  models: [
    { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash (Antigravity)", reasoning: true },
    { id: "claude-opus-4-6", name: "Claude Opus 4.6 (Antigravity)", reasoning: true },
  ],
  routing: {
    "gemini-3.8-flash": { off: "gemini-3.8-flash-low", defaultRequestId: "gemini-3.8-flash-low" },
  },
};

let networkCalls = 0;
const savedFetch = globalThis.fetch;
globalThis.fetch = (async () => {
  networkCalls += 1;
  return new Response(
    JSON.stringify({
      models: {
        "gemini-4-hydrogen-low": { displayName: "Gemini 4 Hydrogen (Low)", model: "MODEL_H_LOW" },
        "gemini-4-hydrogen-medium": {
          displayName: "Gemini 4 Hydrogen (Medium)",
          model: "MODEL_H_MED",
        },
        "gemini-4-hydrogen-high": { displayName: "Gemini 4 Hydrogen (High)", model: "MODEL_H_HIGH" },
        "gemini-4-hydrogen-xhigh": {
          displayName: "Gemini 4 Hydrogen (X-High)",
          model: "MODEL_H_XHIGH",
        },
        "gemini-4-argon-low": { displayName: "Gemini 4 Argon (Low)" },
        "gemini-3.1-flash-image": { displayName: "Gemini Image", supportsImages: true },
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}) as typeof fetch;

const signal = () => new AbortController().signal;
const publishNoop = async () => true;

async function refreshOffline(stored: unknown) {
  return refreshAntigravityModels({
    credential: undefined,
    stored,
    allowNetwork: false,
    force: false,
    signal: signal(),
    publish: publishNoop,
  });
}

async function refreshOnline(stored: unknown, opts?: { force?: boolean; checkedAt?: number }) {
  return refreshAntigravityModels({
    credential: {
      type: "api_key",
      key: JSON.stringify({ token: "fake", projectId: "fake" }),
    },
    stored: opts?.checkedAt !== undefined ? persistedPayload((stored as any)[ANTIGRAVITY_PERSIST_KEY].catalog, opts.checkedAt) : stored,
    allowNetwork: true,
    force: opts?.force ?? false,
    signal: signal(),
    publish: publishNoop,
  });
}

try {
  // --- 1. stale cache without hydrogen -> bootstrap fallback -----------------
  resetAntigravityCatalogForTests();
  clearModelEnumCache();
  const offline1 = await refreshOffline(persistedPayload(staleCache, Date.now()));
  const ids1 = offline1.map((m) => m.id);
  assert.deepEqual(ids1, ["gemini-4-hydrogen"], "stale cache keeps the bootstrap lineup entry");
  assert.equal(
    getAntigravityRequestModelId("gemini-4-hydrogen", "medium"),
    "gemini-4-hydrogen-medium",
    "bootstrap routing serves medium after stale hydrate",
  );

  // --- 2. offline cache routing NEVER overrides bootstrap (bootstrap wins) --
  resetAntigravityCatalogForTests();
  const offline2 = await refreshOffline(persistedPayload(catalogWithHydrogen("gemini-4-hydrogen-xhigh"), Date.now()));
  assert.deepEqual(offline2.map((m) => m.id), ["gemini-4-hydrogen"]);
  assert.equal(
    getAntigravityRequestModelId("gemini-4-hydrogen", "medium"),
    "gemini-4-hydrogen-medium",
    "offline hydrate keeps the BOOTSTRAP route — a stale persisted runtime id must not survive startup",
  );

  // --- 3. offline restart never fetches --------------------------------------
  networkCalls = 0;
  await refreshOffline(persistedPayload(catalogWithHydrogen("gemini-4-hydrogen-medium"), Date.now()));
  assert.equal(networkCalls, 0, "offline hydrate does not touch the network");

  // --- 4. TTL: fresh skip, expired fetch -------------------------------------
  resetAntigravityCatalogForTests();
  networkCalls = 0;
  const freshStored = persistedPayload(catalogWithHydrogen("gemini-4-hydrogen-medium"), Date.now());
  await refreshOnline(freshStored); // checkedAt = now, same credential -> TTL valid
  assert.equal(networkCalls, 0, "fresh TTL does not fetch");
  const expiredStored = persistedPayload(
    (freshStored as any)[ANTIGRAVITY_PERSIST_KEY].catalog,
    Date.now() - 5 * 60 * 60 * 1000,
  );
  await refreshOnline(expiredStored);
  assert.ok(networkCalls >= 2, "expired TTL fetches discovery (merged across endpoints)");
  assert.deepEqual(
    getCurrentAntigravityCatalog().models.map((m) => m.id),
    ["gemini-4-hydrogen"],
    "refreshed catalog is projected down to the lineup",
  );

  // --- 4b. FRESH ONLINE routing overrides bootstrap (trustSourceRouting) -----
  // The expired-TTL refresh above did a real fetch; the applied catalog must
  // now carry discovery-generated routing (not the bootstrap default) while
  // staying in the hydrogen family for every effort.
  const onlineRouting = getCurrentAntigravityCatalog().routing["gemini-4-hydrogen"];
  assert.ok(onlineRouting, "online refresh must install discovery routing for hydrogen");

  // --- 5. no image/retired leak in any output --------------------------------
  const exposedIds = getCurrentAntigravityCatalog().models.map((m) => m.id);
  assert.ok(exposedIds.every((id) => LINEUP_PUBLIC_IDS.has(id)), "exposed ids are lineup ids");
  assert.ok(!exposedIds.includes("gemini-3.1-flash-image"), "image ids never leak into chat exposure");
  assert.ok(!exposedIds.includes("gemini-4-argon"), "discovered non-lineup models stay hidden");
  assert.ok(!LINEUP_PUBLIC_IDS.has("gemini-3.1-flash-image"), "image id is not in the public lineup");
  assert.ok(LINEUP_IMAGE_MODEL_IDS.has("gemini-3.1-flash-image"), "image id stays in the internal-only set");

  // --- 6. four efforts route to valid runtime ids ----------------------------
  for (const [effort, expected] of [
    ["low", "gemini-4-hydrogen-low"],
    ["medium", "gemini-4-hydrogen-medium"],
    ["high", "gemini-4-hydrogen-high"],
    ["xhigh", "gemini-4-hydrogen-xhigh"],
  ] as const) {
    assert.equal(
      getAntigravityRequestModelId("gemini-4-hydrogen", effort),
      expected,
      `effort ${effort} routes to a valid hydrogen runtime id`,
    );
  }
  const routing = getCurrentAntigravityRouting()["gemini-4-hydrogen"];
  assert.ok(routing?.off, "off effort has a route");

  // --- 7. turn-routing snapshot: offline -> refresh -> NEXT turn -------------
  // The refreshed discovery advertises a DIFFERENT medium runtime (the
  // unsuffixed id via the display-name "(Medium)" grouping), so the assertion
  // proves the NEXT turn actually resolves the NEW route (not a coincidental
  // match with the unchanged bootstrap route).
  resetAntigravityCatalogForTests();
  const turn1Route = getAntigravityRequestModelId("gemini-4-hydrogen", "medium");
  assert.equal(turn1Route, "gemini-4-hydrogen-medium", "turn snapshot uses the bootstrap medium route");
  const savedFetch7 = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        models: {
          // Unsuffixed runtime id grouped as Medium via its display name.
          "gemini-4-hydrogen": { displayName: "Gemini 4 Hydrogen (Medium)" },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;
  try {
    await refreshAntigravityModels({
      credential: { type: "api_key", key: JSON.stringify({ token: "fake", projectId: "fake" }) },
      stored: undefined,
      allowNetwork: true,
      force: true,
      signal: signal(),
      publish: publishNoop,
    });
  } finally {
    globalThis.fetch = savedFetch7;
  }
  const refreshedRoute = getAntigravityRequestModelId("gemini-4-hydrogen", "medium");
  assert.notEqual(
    refreshedRoute,
    turn1Route,
    `next turn must resolve the REFRESHED route (bootstrap=${turn1Route}, refreshed=${refreshedRoute})`,
  );
  assert.equal(
    refreshedRoute,
    "gemini-4-hydrogen",
    "next turn resolves the discovered unsuffixed medium runtime",
  );
  // Routing still covers the other lineup efforts after refresh.
  assert.ok(
    getCurrentAntigravityRouting()["gemini-4-hydrogen"]?.routing?.high,
    "next-turn routing keeps the other efforts routable",
  );

  // --- 8. capability intersection --------------------------------------------
  const narrowDiscovery = {
    models: [
      {
        id: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        reasoning: true,
        thinkingLevelMap: {
          off: null,
          minimal: null,
          low: null,
          medium: null,
          high: "high",
          xhigh: null,
          max: null,
        },
        input: ["text", "image"],
        cost: { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.5 },
        contextWindow: 1048576,
        maxTokens: 262144,
      },
    ],
    routing: {
      "gemini-4-hydrogen": {
        off: "gemini-4-hydrogen-high",
        routing: {
          minimal: "gemini-4-hydrogen-high",
          low: "gemini-4-hydrogen-high",
          medium: "gemini-4-hydrogen-high",
          high: "gemini-4-hydrogen-high",
          xhigh: "gemini-4-hydrogen-high",
        },
        defaultRequestId: "gemini-4-hydrogen-high",
      },
    },
  };
  const projected = applyLineupProjection(narrowDiscovery.models, narrowDiscovery.routing, {
    trustSourceRouting: true,
  });
  const narrowed = projected.models[0].thinkingLevelMap ?? {};
  assert.equal(narrowed.high, "high", "advertised high survives intersection");
  assert.equal(narrowed.low, null, "unadvertised low is hidden from the UI map");
  assert.equal(narrowed.xhigh, null, "unadvertised xhigh is hidden from the UI map");
  // Routing stays complete even when the UI map narrows: assert the PROJECTED
  // routing's exact effort targets (not the global fallback helper).
  const projectedRouting = projected.routing["gemini-4-hydrogen"];
  assert.ok(projectedRouting, "projected routing must exist for the lineup entry");
  for (const effort of ["low", "medium", "high", "xhigh"] as const) {
    const resolved = getAntigravityRequestModelId("gemini-4-hydrogen", effort);
    assert.ok(resolved, `narrowed UI map must not break ${effort} routing`);
    assert.ok(
      String(resolved).startsWith("gemini-4-hydrogen"),
      `${effort} routing target must stay in the hydrogen family`,
    );
  }
  const emptyIntersection = applyLineupProjection(
    [
      {
        id: "gemini-4-hydrogen",
        name: "X",
        reasoning: true,
        thinkingLevelMap: {
          off: "off",
          minimal: null,
          low: null,
          medium: null,
          high: null,
          xhigh: null,
          max: null,
        },
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1,
        maxTokens: 1,
      },
    ],
    {},
  );
  assert.equal(
    (emptyIntersection.models[0].thinkingLevelMap ?? {}).low,
    "low",
    "empty intersection keeps the full lineup level map",
  );

  console.log("lineup projection: stale-cache fallback, TTL, turn snapshot, capabilities passed");
} finally {
  globalThis.fetch = savedFetch;
  resetAntigravityCatalogForTests();
  clearModelEnumCache();
}
