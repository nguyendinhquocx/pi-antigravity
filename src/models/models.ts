import type { ThinkingWire } from "../types/types.js";
import { ThinkingEffort } from "../types/enums.js";
import { PROVIDER_ID, PROVIDER_NAME } from "../constants.js";
import {
  ANTIGRAVITY_DISCOVERED_MODEL_COSTS as BOOTSTRAP_DISCOVERED_MODEL_COSTS,
  ANTIGRAVITY_MODELS as BOOTSTRAP_MODELS,
  ANTIGRAVITY_ROUTING as BOOTSTRAP_ROUTING,
  getCurrentAntigravityModels,
  getCurrentAntigravityRouting,
  isBootstrapCatalog,
} from "./catalog.js";
import { sharedState } from "../runtime-state.js";

export { PROVIDER_ID, PROVIDER_NAME };

// Bootstrap catalog + mutable last-known-good state live in catalog.ts so
// extension start can register without pulling this (logic-bearing) module in.
export {
  ANTIGRAVITY_MODELS,
  ANTIGRAVITY_ROUTING,
  applyAntigravityCatalog,
  getCurrentAntigravityCatalog,
  getCurrentAntigravityModels,
  getCurrentAntigravityRouting,
  resetAntigravityCatalogForTests,
} from "./catalog.js";

/**
 * Verified maximum output tokens accepted by the Cloud Code Assist backend per model/runtime ID.
 * Requesting more than these limits returns a 400 Bad Request from the API.
 */
export const RUNTIME_MAX_OUTPUT_TOKENS: Record<string, number> = {
  "gemini-4-neon": 262144,
  "gemini-4-neon-low": 262144,
  "gemini-4-neon-medium": 262144,
  "gemini-4-neon-high": 262144,
  "gemini-4-neon-xhigh": 262144,
  "gemini-4-argon": 65536,
  "gemini-4-argon-low": 65536,
  "gemini-4-argon-medium": 65536,
  "gemini-4-argon-high": 65536,
  "gemini-4-hydrogen": 262144,
  "gemini-4-hydrogen-low": 262144,
  "gemini-4-hydrogen-medium": 262144,
  "gemini-4-hydrogen-high": 262144,
  "gemini-4-hydrogen-xhigh": 262144,
  "claude-opus-5-5": 128000,
  "claude-opus-5-5-low": 128000,
  "claude-opus-5-5-medium": 128000,
  "claude-opus-5-5-high": 128000,
  "claude-sonnet-5-5": 128000,
  "claude-sonnet-5-5-low": 128000,
  "claude-sonnet-5-5-medium": 128000,
  "claude-sonnet-5-5-high": 128000,
  "gemini-3.8-flash": 65536,
  "gemini-3.8-flash-low": 65536,
  "gemini-3.8-flash-medium": 65536,
  "gemini-3.8-flash-high": 65536,
  "gemini-3.7-flash": 65536,
  "gemini-3.7-flash-tiered": 65536,
  // Retain rollout-era IDs for compatibility with pinned runtime overrides.
  "gemini-3.7-flash-low": 65536,
  "gemini-3.7-flash-medium": 65536,
  "gemini-3.7-flash-high": 65536,
  "gemini-3.6-flash": 65536,
  "gemini-3.6-flash-low": 65536,
  "gemini-3.6-flash-medium": 65536,
  "gemini-3.6-flash-high": 65536,
  "gemini-3.5-flash": 65536,
  "gemini-3.5-flash-extra-low": 65536,
  "gemini-3.5-flash-low": 65536,
  "gemini-3-flash-agent": 65536,
  "gemini-3.1-pro": 65535,
  "gemini-3.1-pro-low": 65535,
  "gemini-3.1-pro-high": 65535,
  "gemini-pro-agent": 65535,
  "claude-opus-4-6": 64000,
  "claude-opus-4-6-thinking": 64000,
  "claude-sonnet-4-6": 64000,
  "gpt-oss-120b": 32768,
  "gpt-oss-120b-medium": 32768,
};

export function getMaxOutputTokens(modelId: string, runtimeModel?: string): number {
  const currentModels = getCurrentAntigravityModels();
  // Refreshed (and restored) catalog limits take precedence over static defaults.
  const discovered = currentModels.find((model) => model.id === modelId);
  if (!isBootstrapCatalog() && discovered) return discovered.maxTokens;
  if (runtimeModel && RUNTIME_MAX_OUTPUT_TOKENS[runtimeModel] !== undefined) {
    return RUNTIME_MAX_OUTPUT_TOKENS[runtimeModel];
  }
  if (RUNTIME_MAX_OUTPUT_TOKENS[modelId] !== undefined) {
    return RUNTIME_MAX_OUTPUT_TOKENS[modelId];
  }
  if (runtimeModel) {
    if (/^claude-(?:opus|sonnet)-5-/i.test(runtimeModel)) return 128000;
    if (runtimeModel.startsWith("claude-")) return 64000;
    if (runtimeModel.startsWith("gpt-oss-")) return 32768;
    if (runtimeModel.startsWith("gemini-4-neon") || runtimeModel.startsWith("gemini-4-hydrogen"))
      return 262144;
    if (runtimeModel.startsWith("gemini-3.1-pro") || runtimeModel === "gemini-pro-agent")
      return 65535;
    if (runtimeModel.startsWith("gemini-")) return 65536;
  }
  return 8192;
}

export { BOOTSTRAP_DISCOVERED_MODEL_COSTS as ANTIGRAVITY_DISCOVERED_MODEL_COSTS };

/**
 * Look up a model's list price by public id. Returns undefined when the model
 * is not priced here, so callers can fall back rather than publish a guess.
 */
export function getAntigravityModelCost(
  publicId: string,
): { input: number; output: number; cacheRead: number; cacheWrite: number } | undefined {
  const discovered = BOOTSTRAP_DISCOVERED_MODEL_COSTS[publicId];
  if (discovered) return discovered;
  const staticModel = BOOTSTRAP_MODELS.find((model) => model.id === publicId);
  return staticModel?.cost;
}

/** Resolve public model id + thinking effort to Antigravity runtime model id. */
export function getAntigravityRequestModelId(modelId: string, effort: string | undefined): string {
  const currentRouting = getCurrentAntigravityRouting();
  // A selected model can outlive a catalog refresh (for example in a resumed
  // session). Do not resurrect a retired route from the bootstrap catalog.
  if (!isBootstrapCatalog() && !currentRouting[modelId] && BOOTSTRAP_ROUTING[modelId]) {
    throw new Error(
      `Antigravity model ${modelId} is absent from the current catalog. Next: run /antigravity.refresh and select an available model.`,
    );
  }
  const r = currentRouting[modelId];
  if (!r) return modelId;

  if (effort === undefined || effort === "off") {
    return r.off ?? r.routing?.minimal ?? r.routing?.low ?? r.defaultRequestId ?? modelId;
  }

  const effortKey = effort as ThinkingEffort;
  if (effortKey === ThinkingEffort.Xhigh) {
    return (
      r.routing?.xhigh ??
      r.routing?.high ??
      r.routing?.low ??
      r.routing?.minimal ??
      r.off ??
      r.defaultRequestId ??
      modelId
    );
  }

  return (
    r.routing?.[effortKey] ??
    r.routing?.low ??
    r.routing?.minimal ??
    r.off ??
    r.defaultRequestId ??
    modelId
  );
}

/**
 * If a next-gen model (e.g. Gemini 3.8 Flash) is not yet available on the backend,
 * provide a fallback runtime model ID (e.g. Gemini 3.7 Flash) to maintain availability.
 */
export function getFallbackRuntimeModel(runtimeModel: string, effort?: string): string | undefined {
  const fallback = legacyFallbackRuntimeModel(runtimeModel, effort);
  if (!fallback || isBootstrapCatalog()) return fallback;
  // Compatibility fallbacks are only valid while the backend still advertises
  // their runtime ID. Never downgrade into a retired Flash generation.
  return Object.values(getCurrentAntigravityRouting()).some((route) =>
    [route.off, route.defaultRequestId, ...Object.values(route.routing ?? {})].includes(fallback),
  )
    ? fallback
    : undefined;
}

/**
 * Same-generation lower-effort variants for capacity pressure. Generic
 * RESOURCE_EXHAUSTED 429s often throttle only the high-thinking variant while
 * -medium/-low still serve. Google also retires whole generations per account
 * (gemini-3.7/3.6 now 404), so degrading must stay within the same generation.
 */
export function getCapacityFallbackRuntimeModels(runtimeModel: string): string[] {
  if (runtimeModel.endsWith("-high")) {
    const base = runtimeModel.slice(0, -"-high".length);
    return [`${base}-medium`, `${base}-low`];
  }
  if (runtimeModel.endsWith("-medium")) {
    return [`${runtimeModel.slice(0, -"-medium".length)}-low`];
  }
  return [];
}

/** Return the legacy Flash downgrade candidate before checking current catalog availability. */
function legacyFallbackRuntimeModel(runtimeModel: string, effort?: string): string | undefined {
  if (runtimeModel.startsWith("gemini-3.8-flash-")) {
    return runtimeModel.replace("gemini-3.8-flash-", "gemini-3.7-flash-");
  }
  if (runtimeModel === "gemini-3.8-flash") {
    return "gemini-3.7-flash-low";
  }
  if (runtimeModel === "gemini-3.7-flash-tiered") {
    const route = getCurrentAntigravityRouting()["gemini-3.6-flash"];
    return route ? getAntigravityRequestModelId("gemini-3.6-flash", effort) : undefined;
  }
  if (runtimeModel.startsWith("gemini-3.7-flash-")) {
    return runtimeModel.replace("gemini-3.7-flash-", "gemini-3.6-flash-");
  }
  if (runtimeModel === "gemini-3.7-flash") {
    return "gemini-3.6-flash-low";
  }
  return undefined;
}

const RUNTIME_TIER_SUFFIXES = ["-extra-low", "-low", "-medium", "-high", "-max", "-xhigh"] as const;

/** Split `gemini-3.8-flash-low` into its family and tier. Thinking-only ids are not tiers. */
export function runtimeTier(runtimeModel: string): { base: string; suffix: string } | undefined {
  for (const suffix of RUNTIME_TIER_SUFFIXES) {
    if (runtimeModel.endsWith(suffix) && runtimeModel.length > suffix.length) {
      return { base: runtimeModel.slice(0, -suffix.length), suffix };
    }
  }
  return undefined;
}

/**
 * Same-generation tiers to try after one tier answers with a generic
 * RESOURCE_EXHAUSTED. Highest remaining tier first, so a dead `-low` route
 * (Gemini 3.8 Flash with reasoning off, #125) moves to `-high` / `-medium`,
 * and `gemini-4-argon-high` can step down to `-medium` (#122).
 */
export function siblingRuntimeModels(runtimeModel: string): string[] {
  const tier = runtimeTier(runtimeModel);
  if (!tier) return [];
  const preferred = ["-high", "-medium", "-xhigh", "-low", "-extra-low", "-max"];
  return preferred.filter((suffix) => suffix !== tier.suffix).map((suffix) => tier.base + suffix);
}

/** Sibling tiers this process already knows how to route, capped for dynamic families. */
export function advertisedSiblingRuntimes(runtimeModel: string): string[] {
  const candidates = siblingRuntimeModels(runtimeModel);
  if (!candidates.length) return [];
  const known = new Set<string>();
  for (const route of Object.values(getCurrentAntigravityRouting())) {
    if (route.off) known.add(route.off);
    if (route.defaultRequestId) known.add(route.defaultRequestId);
    for (const id of Object.values(route.routing ?? {})) {
      if (id) known.add(id);
    }
  }
  const routed = candidates.filter((id) => known.has(id));
  if (routed.length) return routed;
  const tier = runtimeTier(runtimeModel);
  if (!tier) return [];
  if (tier.base.startsWith("gemini-") || tier.base.startsWith("claude-")) {
    return candidates.slice(0, 2);
  }
  return [];
}

export type { ThinkingWire };

export const ANTIGRAVITY_MODEL_ENUM: Record<string, string> = {
  // Gemini 4 Neon
  "gemini-4-neon": "MODEL_PLACEHOLDER_M534",
  "gemini-4-neon-high": "MODEL_PLACEHOLDER_M532",
  "gemini-4-neon-xhigh": "MODEL_PLACEHOLDER_M535",
  "gemini-4-neon-medium": "MODEL_PLACEHOLDER_M533",
  "gemini-4-neon-low": "MODEL_PLACEHOLDER_M534",
  // Gemini 4 Argon
  "gemini-4-argon": "MODEL_PLACEHOLDER_M419",
  "gemini-4-argon-high": "MODEL_PLACEHOLDER_M417",
  "gemini-4-argon-medium": "MODEL_PLACEHOLDER_M418",
  "gemini-4-argon-low": "MODEL_PLACEHOLDER_M419",
  // Gemini 4 Hydrogen
  "gemini-4-hydrogen": "MODEL_PLACEHOLDER_M527",
  "gemini-4-hydrogen-high": "MODEL_PLACEHOLDER_M525",
  "gemini-4-hydrogen-xhigh": "MODEL_PLACEHOLDER_M528",
  "gemini-4-hydrogen-medium": "MODEL_PLACEHOLDER_M526",
  "gemini-4-hydrogen-low": "MODEL_PLACEHOLDER_M527",
  // Claude 5.5
  "claude-opus-5-5": "MODEL_PLACEHOLDER_M400",
  "claude-opus-5-5-low": "MODEL_PLACEHOLDER_M400",
  "claude-opus-5-5-medium": "MODEL_PLACEHOLDER_M401",
  "claude-opus-5-5-high": "MODEL_PLACEHOLDER_M402",
  "claude-sonnet-5-5": "MODEL_PLACEHOLDER_M403",
  "claude-sonnet-5-5-low": "MODEL_PLACEHOLDER_M403",
  "claude-sonnet-5-5-medium": "MODEL_PLACEHOLDER_M404",
  "claude-sonnet-5-5-high": "MODEL_PLACEHOLDER_M405",
  // Gemini 3.8 Flash
  "gemini-3.8-flash": "MODEL_PLACEHOLDER_M318",
  "gemini-3.8-flash-high": "MODEL_PLACEHOLDER_M318",
  "gemini-3.8-flash-medium": "MODEL_PLACEHOLDER_M319",
  "gemini-3.8-flash-low": "MODEL_PLACEHOLDER_M320",
  "gemini-3.8-flash-tiered": "MODEL_PLACEHOLDER_M322",
  // Gemini 3.7 Flash
  "gemini-3.7-flash": "MODEL_PLACEHOLDER_M298",
  "gemini-3.7-flash-high": "MODEL_PLACEHOLDER_M298",
  "gemini-3.7-flash-medium": "MODEL_PLACEHOLDER_M299",
  "gemini-3.7-flash-low": "MODEL_PLACEHOLDER_M300",
  "gemini-3.7-flash-tiered": "MODEL_PLACEHOLDER_M301",
  // Gemini 3.6 Flash
  "gemini-3.6-flash": "MODEL_PLACEHOLDER_M71",
  "gemini-3.6-flash-high": "MODEL_PLACEHOLDER_M71",
  "gemini-3.6-flash-medium": "MODEL_PLACEHOLDER_M72",
  "gemini-3.6-flash-low": "MODEL_PLACEHOLDER_M73",
  "gemini-3.6-flash-tiered": "MODEL_PLACEHOLDER_M196",
  // Gemini 3.5 Flash
  "gemini-3.5-flash": "MODEL_PLACEHOLDER_M20",
  "gemini-3.5-flash-extra-low": "MODEL_PLACEHOLDER_M187",
  "gemini-3.5-flash-low": "MODEL_PLACEHOLDER_M20",
  "gemini-3-flash-agent": "MODEL_PLACEHOLDER_M84",
  // Gemini 3.1 Pro
  "gemini-3.1-pro": "MODEL_PLACEHOLDER_M36",
  "gemini-3.1-pro-low": "MODEL_PLACEHOLDER_M36",
  "gemini-3.1-pro-high": "MODEL_PLACEHOLDER_M37",
  "gemini-pro-agent": "MODEL_PLACEHOLDER_M16",
  // Claude
  "claude-sonnet-4-6": "MODEL_PLACEHOLDER_M35",
  "claude-opus-4-6": "MODEL_PLACEHOLDER_M26",
  "claude-opus-4-6-thinking": "MODEL_PLACEHOLDER_M26",
  // GPT-OSS
  "gpt-oss-120b": "MODEL_OPENAI_GPT_OSS_120B_MEDIUM",
  "gpt-oss-120b-medium": "MODEL_OPENAI_GPT_OSS_120B_MEDIUM",
};

// Model enum cache must survive across jiti module instances (stream, client
// discovery and commands may each hold their own module copy).
const modelEnumCache = sharedState("modelEnums", () => new Map<string, string>());

/** Register dynamically discovered model enum (e.g. from fetchAvailableModels). */
export function registerModelEnum(wireModelId: string, modelEnum: string): void {
  if (wireModelId && modelEnum) {
    modelEnumCache.set(wireModelId, modelEnum);
  }
}

/** Register batch of discovered model enums from fetchAvailableModels raw models dictionary. */
export function registerDiscoveredModelEnums(
  models: Record<string, { model?: unknown }> | undefined,
): void {
  if (!models) return;
  for (const [wireId, info] of Object.entries(models)) {
    if (typeof info?.model === "string" && info.model) {
      modelEnumCache.set(wireId, info.model);
    }
  }
}

/** Get model_enum label for a given wire model id (dynamic cache first, then static fallback). */
export function getModelEnum(wireModelId: string): string | undefined {
  const direct = modelEnumCache.get(wireModelId) || ANTIGRAVITY_MODEL_ENUM[wireModelId];
  if (direct) return direct;

  // Runtime overrides may name a public/base model while discovery only returned
  // an enum for its selected runtime variant (for example `-low`).
  const routed = getAntigravityRequestModelId(wireModelId, undefined);
  return modelEnumCache.get(routed) || ANTIGRAVITY_MODEL_ENUM[routed];
}

/** Return a serializable snapshot of model enums learned from discovery. */
export function snapshotDynamicModelEnums(): Record<string, string> {
  return Object.fromEntries(modelEnumCache);
}

/** Replace dynamically learned model enums with a previously persisted snapshot. */
export function restoreDynamicModelEnums(modelEnums: Record<string, string>): void {
  modelEnumCache.clear();
  for (const [wireModelId, modelEnum] of Object.entries(modelEnums)) {
    if (wireModelId && modelEnum) modelEnumCache.set(wireModelId, modelEnum);
  }
}

export function clearModelEnumCache(): void {
  modelEnumCache.clear();
}

export function getThinkingConfig(
  modelId: string,
  effort: string | undefined,
): ThinkingWire | undefined {
  if (modelId.startsWith("claude-")) {
    if (!effort || effort === "off") return { includeThoughts: false, thinkingBudget: 0 };
    return { includeThoughts: true, thinkingBudget: 1024 };
  }
  if (modelId.startsWith("gpt-oss-")) {
    if (!effort || effort === "off") return { includeThoughts: false, thinkingBudget: 0 };
    return { includeThoughts: true, thinkingBudget: 8192 };
  }
  if (modelId.startsWith("gemini-3.5-flash") || modelId === "gemini-3-flash-agent") {
    if (!effort || effort === "off") return { includeThoughts: false, thinkingBudget: 0 };
    const thinkingBudget =
      effort === "high" || effort === "xhigh" ? 10_000 : effort === "medium" ? 4_000 : 1_000;
    return { includeThoughts: true, thinkingBudget };
  }
  if (modelId.startsWith("gemini-3.1-pro") || modelId === "gemini-pro-agent") {
    if (!effort || effort === "off") return { includeThoughts: false, thinkingBudget: 0 };
    return {
      includeThoughts: true,
      thinkingBudget: effort === "high" || effort === "xhigh" ? 10_001 : 1_001,
    };
  }
  // Gemini 4 Argon rejects thinkingBudget 0 and any budget under 1000 (#93).
  if (modelId.includes("argon") || modelId.startsWith("gemini-4")) {
    if (!effort || effort === "off") return undefined;
    const thinkingBudget =
      effort === "high" || effort === "xhigh" ? -1 : effort === "medium" ? 4_000 : 1_000;
    return { includeThoughts: true, thinkingBudget };
  }
  if (modelId.startsWith("gemini-")) {
    if (!effort || effort === "off") return { includeThoughts: false, thinkingBudget: 0 };
    const thinkingBudget =
      effort === "high" || effort === "xhigh" ? -1 : effort === "medium" ? 4_000 : 1_000;
    return { includeThoughts: true, thinkingBudget };
  }
  return undefined;
}
