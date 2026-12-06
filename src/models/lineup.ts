// Model lineup — the single authority for which public model ids this provider
// exposes, and the ONE projection applied to every catalog source (bootstrap,
// discovery hydrate, runtime refresh, publish, image models).
//
// Zero runtime dependencies: only erased type imports. This module is imported
// from the sync bootstrap path (catalog.ts), which must not pull the lazy
// graph, so nothing here may import a runtime module.
//
// Visibility vs routing (two separate maps):
// - `thinkingLevelMap` = levels the Pi UI advertises for a public id.
// - runtime routing = the backend request id actually sent per effort, decided
//   by ANTIGRAVITY_ROUTING / routingFromVariants (grouping.ts). The lineup
//   ships a bootstrap routing for hydrogen; after discovery, discovery's
//   routing takes precedence unless the source is offline/stale — the bootstrap
//   route is then kept so hydrogen stays usable offline.
//
// Google rotates lineups (new model in, retired out). When that happens, the
// only declaration touchpoints are: this file, laptop model-policy.json,
// model-policy.test.ts (TS), tests/test_model_policy.py (python) and AGENTS.md
// §1.4 — never stream/lazy logic.
import type { AntigravityModelConfig, AntigravityRouting } from "../types/types.js";

type LevelMap = NonNullable<AntigravityModelConfig["thinkingLevelMap"]>;

/** Per-model list price (USD per million tokens) — see catalog.ts pricing notes. */
const hydrogenCost = { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 1.5 };

/**
 * Pi UI thinking levels for hydrogen: low / medium / high / xhigh. `off` and
 * `minimal` stay null — do not collapse levels that route to the same runtime
 * id; the UI must reflect the levels the backend advertises.
 */
const hydrogenThinkingLevelMap: LevelMap = {
  off: null,
  minimal: null,
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: null,
};

/** Bootstrap runtime routing for hydrogen (effort -> backend runtime id). */
const hydrogenRouting: AntigravityRouting = {
  off: "gemini-4-hydrogen-low",
  routing: {
    minimal: "gemini-4-hydrogen-low",
    low: "gemini-4-hydrogen-low",
    medium: "gemini-4-hydrogen-medium",
    high: "gemini-4-hydrogen-high",
    xhigh: "gemini-4-hydrogen-xhigh",
  },
  defaultRequestId: "gemini-4-hydrogen-low",
};

/**
 * THE lineup. One entry today (`gemini-4-hydrogen`): the only model still live
 * on the observed Starter-Quota account (2026-11-27 probe; flash + Claude 4-6 +
 * gpt-oss answered capacity-429 and the official agy CLI dropped flash).
 * Retired models stay hidden until Google re-opens capacity or ships a
 * successor that the owner adds here.
 */
export const LINEUP_MODELS: AntigravityModelConfig[] = [
  {
    id: "gemini-4-hydrogen",
    name: "Gemini 4 Hydrogen (Antigravity)",
    reasoning: true,
    thinkingLevelMap: hydrogenThinkingLevelMap,
    input: ["text", "image"],
    cost: hydrogenCost,
    contextWindow: 1048576,
    maxTokens: 262144,
  },
];

/** Bootstrap routing shipped for lineup entries (used offline / stale cache). */
export const LINEUP_ROUTING: Record<string, AntigravityRouting> = {
  "gemini-4-hydrogen": hydrogenRouting,
};

/** Public ids the projection may expose. */
export const LINEUP_PUBLIC_IDS: ReadonlySet<string> = new Set(
  LINEUP_MODELS.map((model) => model.id),
);

/**
 * Image models are internal-only: they register through the images API provider
 * (registerImagesApiProvider + provider.images) and must never appear in the
 * public chat registration or refresh output.
 */
export const LINEUP_IMAGE_MODEL_IDS: ReadonlySet<string> = new Set(["gemini-3.1-flash-image"]);

/**
 * Intersect the levels the lineup declares with the levels a catalog source
 * (discovery) advertises. Returns undefined when the intersection is empty —
 * the caller then keeps the full lineup map (never a dead model card).
 */
function intersectLevelMap(lineup: LevelMap, source: LevelMap): LevelMap | undefined {
  const map: LevelMap = { ...lineup };
  let any = false;
  for (const key of Object.keys(map) as Array<keyof LevelMap>) {
    const lineupValue = lineup[key] ?? null;
    const sourceValue = source[key] ?? null;
    const keep = lineupValue !== null && sourceValue !== null;
    map[key] = keep ? lineupValue : null;
    if (keep) any = true;
  }
  return any ? map : undefined;
}

export type ProjectedLineup = {
  models: AntigravityModelConfig[];
  routing: Record<string, AntigravityRouting>;
  /** True when a catalog source was missing a lineup entry and the bootstrap was kept. */
  fallbackApplied: boolean;
};

export type ProjectionOptions = {
  /**
   * When false (default), persisted/stale-cached routing is IGNORED and the
   * bootstrap lineup routing wins — a stale runtime ID must not survive an
   * offline startup. Only a fresh online discovery pass may pass true and let
   * its routing override the bootstrap.
   */
  trustSourceRouting?: boolean;
};

/**
 * The single projection: filter every catalog source down to the lineup, keep
 * lineup metadata as the authority for exposed entries, let discovery routing
 * and advertised levels take precedence where present, and NEVER expose an
 * empty set offline (a stale cache missing hydrogen keeps the bootstrap entry
 * + bootstrap routing so the model stays usable).
 */
export function applyLineupProjection(
  models: readonly AntigravityModelConfig[],
  routing: Readonly<Record<string, AntigravityRouting>>,
  options?: ProjectionOptions,
): ProjectedLineup {
  const trustSourceRouting = options?.trustSourceRouting === true;
  const outModels: AntigravityModelConfig[] = [];
  const outRouting: Record<string, AntigravityRouting> = {};
  let fallbackApplied = false;

  for (const entry of LINEUP_MODELS) {
    const source = models.find((model) => model.id === entry.id);
    const lineupMap: LevelMap = entry.thinkingLevelMap ?? hydrogenThinkingLevelMap;
    let map: LevelMap = lineupMap;
    if (source === undefined) {
      // Stale cache without the lineup entry: keep the bootstrap model card.
      fallbackApplied = true;
    } else if (source.thinkingLevelMap) {
      // Online capability UI = intersection(discovery levels, lineup levels).
      const intersected = intersectLevelMap(lineupMap, source.thinkingLevelMap);
      if (intersected) map = intersected;
      else {
        console.warn(
          `[antigravity] discovery advertises no lineup levels for ${entry.id}; keeping full lineup levels`,
        );
      }
    }
    outModels.push({ ...entry, thinkingLevelMap: map });

    const sourceRouting = routing[entry.id];
    if (sourceRouting && trustSourceRouting) {
      // Only a fresh online discovery pass may override the bootstrap route;
      // persisted/stale cache routing never survives an offline startup.
      outRouting[entry.id] = sourceRouting;
    } else {
      outRouting[entry.id] = LINEUP_ROUTING[entry.id] ?? { defaultRequestId: entry.id };
      if (source !== undefined && sourceRouting) fallbackApplied = true;
    }
  }

  // Structural guard: the projection can never return an empty exposure set.
  if (outModels.length === 0) {
    return {
      models: LINEUP_MODELS.map((entry) => ({ ...entry })),
      routing: { ...LINEUP_ROUTING },
      fallbackApplied: true,
    };
  }
  return { models: outModels, routing: outRouting, fallbackApplied };
}
