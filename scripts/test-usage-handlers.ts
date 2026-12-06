/**
 * Usage handler fixture tests (T4): the /antigravity.usage handler path
 * (fetchMultiAccountUsage + formatMultiAccountUsage) must never crash on
 *   1. one account with quota data,
 *   2. several accounts (mixed states),
 *   3. empty quota (no groups, no model rows),
 *   4. a fetch error for one account.
 * All API access is injected through the fetchUsage/refreshAccount seams — no
 * network, no credentials.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const piDir = mkdtempSync(join(tmpdir(), "pi-antigravity-usage-"));
process.env.PI_CODING_AGENT_DIR = piDir;

const { saveAccountStore } = await import("../src/auth/accounts.ts");
const usageMod = await import("../src/usage/usage.ts");

const FRESH = Date.now() + 60 * 60 * 1000;
function fixtureAccount(id: string) {
  return {
    accountId: id,
    email: `${id}@fixture.invalid`,
    access: `token-${id}`,
    refresh: `refresh-${id}`,
    expires: FRESH,
    projectId: `proj-${id}`,
    addedAt: 1,
    lastUsedAt: 1,
  };
}

const usageWithGroups = (label: string) => ({
  planLabel: "Paid",
  groups: [
    {
      displayName: label,
      buckets: [
        { displayName: "Gemini Pro", remainingFraction: 0.42, resetTime: "2026-12-07T00:00:00Z" },
      ],
    },
  ],
  models: [],
  userQuotaModels: [],
});
const usageEmpty = { planLabel: "Free", groups: [], models: [], userQuotaModels: [] };

async function runScenario(name: string, body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } catch (error) {
    throw new Error(`${name} crashed: ${(error as Error).message}`);
  }
  console.log(`${name}: passed`);
}

// --- 1. one account with quota data ------------------------------------------
await runScenario("one account with quota", async () => {
  saveAccountStore({ version: 1, accounts: { "acc-1": fixtureAccount("acc-1") } } as never);
  const report = await usageMod.fetchMultiAccountUsage("active", {
    refreshAccount: async (account) => account,
    fetchUsage: async () => usageWithGroups("Gemini"),
  });
  assert.equal(report.totalAccounts, 1);
  const text = usageMod.formatMultiAccountUsage(report);
  assert.ok(text.includes("Gemini"), "group name renders");
  assert.ok(text.includes("42"), "remaining percent renders");
});

// --- 2. several accounts (mixed states) --------------------------------------
await runScenario("several accounts mixed states", async () => {
  saveAccountStore({
    version: 1,
    activeAccountId: "acc-a",
    accounts: {
      "acc-a": fixtureAccount("acc-a"),
      "acc-b": fixtureAccount("acc-b"),
      "acc-c": fixtureAccount("acc-c"),
    },
  } as never);
  const report = await usageMod.fetchMultiAccountUsage("active", {
    refreshAccount: async (account) => account,
    fetchUsage: async (creds) => {
      if (creds.token === "token-acc-b") throw new Error("boom");
      if (creds.token === "token-acc-c") return usageEmpty;
      return usageWithGroups("Claude");
    },
  });
  assert.equal(report.totalAccounts, 3);
  const text = usageMod.formatMultiAccountUsage(report);
  assert.ok(text.includes("unavailable"), "failed account surfaces as unavailable");
  assert.ok(!text.includes("token-acc-b"), "credentials never leak into the report");
  assert.ok(text.includes("acc-c"), "empty-quota account still renders");
});

// --- 3. empty quota renders without crashing ---------------------------------
await runScenario("empty quota", async () => {
  saveAccountStore({ version: 1, accounts: { "acc-e": fixtureAccount("acc-e") } } as never);
  const report = await usageMod.fetchMultiAccountUsage("active", {
    refreshAccount: async (account) => account,
    fetchUsage: async () => usageEmpty,
  });
  const text = usageMod.formatMultiAccountUsage(report);
  assert.equal(typeof text, "string");
});

// --- 4. fetch error surfaces without crashing --------------------------------
await runScenario("fetch error", async () => {
  saveAccountStore({ version: 1, accounts: { "acc-x": fixtureAccount("acc-x") } } as never);
  const report = await usageMod.fetchMultiAccountUsage("active", {
    refreshAccount: async (account) => account,
    fetchUsage: async () => {
      throw new Error("fetch failed");
    },
  });
  assert.equal(report.accounts[0].usage, undefined);
  assert.ok(report.accounts[0].error, "error field carries a redacted message");
  const text = usageMod.formatMultiAccountUsage(report);
  assert.ok(text.includes("unavailable: fetch failed"), "error renders in the block");
});

// formatUsageSummary / formatModelsList stay crash-safe on degenerate reports.
const degenerate = usageMod.formatUsageSummary({
  plan: undefined,
  tier: undefined,
  groups: [],
  models: [],
} as never);
assert.equal(typeof degenerate, "string");

console.log("usage handlers: 4 scenarios, no crashes, errors redacted — PASS");
