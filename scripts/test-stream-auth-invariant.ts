/**
 * Stream-level auth invariant test (SPEC-2026-11-27-...-hydrogen-lineup T2).
 *
 * Upstream 0.16 `failoverToNextAccount` persists the new selection into auth.json
 * (writeActiveCredential + activeAccountId). The fork replaces that call with the
 * in-memory balancer pair (`markAccountRateLimited` + `failoverToNextAccountInMemory`),
 * so 429 failover must NEVER rewrite auth.json. This test would catch a port
 * regression that reintroduces the persist-selection path.
 *
 * Cases:
 *   A. generic RESOURCE_EXHAUSTED 429 -> upstream backoff ladder (CAPACITY_ATTEMPTS=1
 *      => exhausted immediately) -> bench + rotate to the next account in memory.
 *   B. "Quota reached." 429 -> bench + rotate in memory, failover note on exhaustion.
 *   C. caller token pre-emptively benched -> balancer pre-selects the other account;
 *      after its own 429 the rotation must NOT rotate back to the caller's original
 *      token (triedAccessTokens init includes the caller token).
 *
 * auth.json must stay byte-identical across all three cases.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const piDir = mkdtempSync(join(tmpdir(), "pi-antigravity-auth-inv-"));
process.env.PI_CODING_AGENT_DIR = piDir;
process.env.ANTIGRAVITY_NO_PREWARM = "1";
// Ladder-truoc-rotate: one ladder attempt means the ladder is exhausted after the
// first generic-429 pass, so rotation happens on the next outer pass immediately.
process.env.CAPACITY_ATTEMPTS = "1";
process.env.ANTIGRAVITY_ENTERPRISE = "0";
process.env.ANTIGRAVITY_LOCATION = "global";

const { resetBalancerState, markAccountRateLimited } = await import("../src/auth/balancer.ts");
const { loadAccountStore, saveAccountStore } = await import("../src/auth/accounts.ts");
const { streamAntigravity } = await import("../src/stream/stream.ts");
const { ANTIGRAVITY_MODELS } = await import("../src/models/index.ts");

const authPath = join(piDir, "auth.json");
const accountsPath = join(piDir, "antigravity-accounts.json");
const FRESH = Date.now() + 60 * 60 * 1000;

function fixtureAccount(id: string, access: string) {
  return {
    accountId: id,
    email: `${id}@fixture.invalid`,
    access,
    refresh: `refresh-${id}`,
    expires: FRESH,
    projectId: `proj-${id}`,
    addedAt: 1,
    lastUsedAt: 1,
  };
}

saveAccountStore({
  version: 1,
  accounts: {
    "account-a": fixtureAccount("account-a", "token-a"),
    "account-b": fixtureAccount("account-b", "token-b"),
  },
} as never);
assert.ok(Object.keys(loadAccountStore().accounts).length === 2, "fixture store seeded");

const AUTH_SELECTION = {
  antigravity: {
    type: "oauth",
    email: "account-a@fixture.invalid",
    access: "token-a",
    refresh: "refresh-account-a",
    expires: FRESH,
    projectId: "proj-account-a",
  },
};
writeFileSync(authPath, `${JSON.stringify(AUTH_SELECTION, null, 2)}\n`, "utf8");
const authBytesBefore = readFileSync(authPath, "utf8");
const accountsBytesBefore = readFileSync(accountsPath, "utf8");

const model = { ...ANTIGRAVITY_MODELS[0], api: "antigravity", provider: "antigravity" } as never;
const callerKey = JSON.stringify({ token: "token-a", projectId: "proj-account-a" });
const options = { apiKey: callerKey, sessionId: "auth-invariant-test" };

const SSE_OK =
  'data: {"response":{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}}\n\ndata: [DONE]\n\n';

const calls: { auth: string; status: number }[] = [];
let scripted: (auth: string) => Response;
const savedFetch = globalThis.fetch;
globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
  const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization ?? "");
  const res = scripted(auth);
  calls.push({ auth, status: res.status });
  return res;
}) as typeof fetch;

function auth429(message: string): Response {
  return new Response(
    JSON.stringify({ error: { code: 429, message, status: "RESOURCE_EXHAUSTED" } }),
    { status: 429 },
  );
}

async function runCase(name: string, body: () => Promise<void>): Promise<void> {
  resetBalancerState();
  calls.length = 0;
  try {
    await body();
  } finally {
    // Assert the invariant AFTER every case (and on failure paths too).
    assert.equal(
      existsSync(authPath) ? readFileSync(authPath, "utf8") : "<absent>",
      authBytesBefore,
      `${name}: auth.json must stay byte-identical (no selection/activeAccountId persist)`,
    );
    assert.equal(
      readFileSync(accountsPath, "utf8"),
      accountsBytesBefore,
      `${name}: antigravity-accounts.json must stay byte-identical (fresh tokens, no refresh write)`,
    );
  }
  console.log(`${name}: passed`);
}

// --- Case A: generic 429 -> ladder exhausted -> rotate in memory -------------
await runCase("case A (generic 429 rotates in memory)", async () => {
  // Every candidate/endpoint pass on token-a answers generic RESOURCE_EXHAUSTED;
  // once the ladder is exhausted the rotation switches to account-b which serves.
  scripted = (auth: string) => {
    if (auth.includes("token-b")) return new Response(SSE_OK);
    return auth429("Resource has been exhausted (e.g. check quota).");
  };
  const result = await streamAntigravity(model, { messages: [] }, options).result();
  assert.equal(result.stopReason, "stop", `expected stop, got ${result.stopReason}: ${result.errorMessage}`);
  const tokenBCalls = calls.filter((c) => c.auth.includes("token-b"));
  assert.ok(tokenBCalls.length >= 1, "rotation must switch to account-b");
  assert.ok(tokenBCalls.every((c) => c.status === 200), "account-b requests succeed");
  const tokenAOk = calls.filter((c) => c.auth.includes("token-a") && c.status === 200);
  assert.ok(tokenAOk.length === 0, "account-a must never serve in this scenario");
  const firstBIdx = calls.findIndex((c) => c.auth.includes("token-b"));
  assert.ok(
    calls.slice(0, firstBIdx).length >= 2,
    "ladder/candidate passes run on account-a BEFORE rotation (ladder-truoc-rotate)",
  );
});

// --- Case B: "Quota reached." wall -> bench + rotate -------------------------
await runCase("case B (quota wall rotates in memory)", async () => {
  scripted = (auth: string) => {
    if (auth.includes("token-b")) return new Response(SSE_OK);
    return auth429("Quota reached. Please retry after 60s.");
  };
  const result = await streamAntigravity(model, { messages: [] }, options).result();
  assert.equal(result.stopReason, "stop", `expected stop, got ${result.stopReason}: ${result.errorMessage}`);
  const tokenBCalls = calls.filter((c) => c.auth.includes("token-b"));
  assert.ok(tokenBCalls.length >= 1, "rotation must switch to account-b");
  assert.ok(tokenBCalls.every((c) => c.status === 200), "account-b requests succeed");
});

// --- Case C: caller account benched -> pre-select switch, never rotate back --
await runCase("case C (pre-select switch, caller token stays tried)", async () => {
  // Bench account-a BEFORE the turn: the balancer must pre-select account-b and
  // the original caller token must already be in triedAccessTokens, so a later
  // rotation can never fall back to it.
  markAccountRateLimited("account-a");
  scripted = () => auth429("Resource has been exhausted (e.g. check quota).");
  const result = await streamAntigravity(model, { messages: [] }, options).result();
  assert.equal(result.stopReason, "error", "pool exhausted + caller benched -> terminal error");
  assert.ok(calls.length > 0, "at least one request attempted");
  assert.ok(
    calls.every((c) => c.auth.includes("token-b")),
    `every request must use account-b (got: ${calls.map((c) => c.auth).join(", ")})`,
  );
  assert.ok(
    !calls.some((c) => c.auth.includes("token-a")),
    "caller token must never be retried after the pre-select switch",
  );
});

globalThis.fetch = savedFetch;
console.log("stream auth invariant: all cases passed — auth.json never rewritten by failover");
