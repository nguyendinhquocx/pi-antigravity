/**
 * Optional model-facing search tool routed strictly through official `agy acp`.
 * Disable this extension resource in `pi config` (or set ANTIGRAVITY_NO_SEARCH_TOOL=1)
 * to keep `/antigravity.search` without registering `google_search`.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { extraToolExposure, isExtraToolEnabled } from "../utils/util.js";
import type * as searchModule from "../search/index.js";
import type * as securityModule from "../utils/security.js";

// Cache the lazy module per process (jiti moduleCache:false would re-execute
// the search graph on every call otherwise).
let modulesPromise: Promise<[typeof searchModule, typeof securityModule]> | undefined;
// NOTE: this cache is per extension entry — the command world (src/index.ts)
// and this tool world load the same specifiers through separate jiti instances
// (moduleCache:false). Any module-scope cache added inside these graphs must
// go through runtime-state.ts sharedState, or the two worlds will drift.
function loadModules() {
  modulesPromise ??= Promise.all([
    import("../search/index.js"),
    import("../utils/security.js"),
  ]).catch((error) => {
    modulesPromise = undefined; // transient import failures stay retryable
    throw error;
  });
  return modulesPromise;
}

export default function (pi: ExtensionAPI): void {
  if (!isExtraToolEnabled("SEARCH")) return;
  pi.registerTool({
    ...extraToolExposure(),
    name: "google_search",
    label: "Google Search",
    description:
      "Search the web using Google Search via official Antigravity ACP (`agy acp`). Returns a compact evidence brief with source citations.",
    promptSnippet: "Real-time Google Search via official Antigravity ACP",
    promptGuidelines: [
      "Use google_search when you need real-time, up-to-date web information, latest news, documentation, or fact checking.",
      "Set instruction to provide specific research directives (e.g. focus on issues, compare benchmarks, restrict time range).",
    ],
    parameters: Type.Object({
      query: Type.String({ description: "Search query or question." }),
      instruction: Type.Optional(
        Type.String({
          description: "Specific directive or focus for the search.",
        }),
      ),
      urls: Type.Optional(
        Type.Array(Type.String(), {
          description: "Optional specific URLs or domains to focus on.",
        }),
      ),
      thinking: Type.Optional(
        Type.Boolean({
          description: "Enable deeper thinking for complex research (default: false).",
        }),
      ),
    }),
    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      onUpdate?.({
        content: [
          { type: "text", text: `Searching Google via Antigravity ACP: "${params.query}"…` },
        ],
        details: {},
      });
      // Heavy transport/search graph loads on first call, not at extension start.
      const [{ executeAntigravitySearch }, { redactSecrets }] = await loadModules();
      try {
        const result = await executeAcpSearch({
          query: params.query,
          instruction: params.instruction,
          urls: params.urls,
          thinking: params.thinking,
          cwd: ctx.cwd,
          signal,
          onStatus: (status) => {
            onUpdate?.({
              content: [{ type: "text", text: `Searching via Antigravity ACP: ${status}` }],
              details: {},
            });
          },
        });
        return {
          content: [{ type: "text", text: result }],
          details: {},
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new Error(redactSecrets(msg), { cause: error });
      }
    },
  });
}
