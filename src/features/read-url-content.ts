/**
 * Optional model-facing public web page reader (direct public HTTP fetch + Markdown
 * conversion, never calling Google Cloud Code Assist endpoints).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { isExtraToolEnabled } from "../utils/util.js";
import type { SavedPage } from "../web-fetch/index.js";
import type * as webFetchModule from "../web-fetch/index.js";
import type * as securityModule from "../utils/security.js";

// Cache the lazy module per process (jiti moduleCache:false would re-execute
// the crawler/markdown graph on every call otherwise).
let modulesPromise: Promise<[typeof webFetchModule, typeof securityModule]> | undefined;
// NOTE: this cache is per extension entry — the command world (src/index.ts)
// and this tool world load the same specifiers through separate jiti instances
// (moduleCache:false). Any module-scope cache added inside these graphs must
// go through runtime-state.ts sharedState, or the two worlds will drift.
function loadModules() {
  modulesPromise ??= Promise.all([
    import("../web-fetch/index.js"),
    import("../utils/security.js"),
  ]).catch((error) => {
    modulesPromise = undefined; // transient import failures stay retryable
    throw error;
  });
  return modulesPromise;
}

export default function (pi: ExtensionAPI): void {
  if (!isExtraToolEnabled("FETCH")) return;
  pi.registerTool({
    ...extraToolExposure(),
    name: "read_url_content",
    label: "Read URL Content",
    description:
      "Read a public http(s) web page and return it as clean Markdown. Blocks private/local addresses, does not run JavaScript, and saves oversized pages to a local temp file.",
    promptSnippet: "Read a public web page as Markdown",
    promptGuidelines: [
      "Use read_url_content when you have a specific public URL whose contents you need.",
      "Long pages return their beginning and save the full content to a local file; read that file instead of re-fetching.",
    ],
    parameters: Type.Object({
      url: Type.String({ description: "Public http(s) URL to fetch." }),
    }),
    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Web fetch aborted");
      // Heavy crawler/markdown graph (turndown, domino) loads on first call.
      const [webFetch, { redactSecrets }] = await loadModules();
      const maxChars = webFetch.resolveMaxChars();
      try {
        const url = webFetch.validateFetchTarget(params.url);
        const apiKey = await ctx.modelRegistry.getApiKeyForProvider("antigravity");
        if (!apiKey) throw new Error("No Antigravity credentials. Run /login antigravity first.");
        if (signal?.aborted) throw new Error("Web fetch aborted");
        onUpdate?.({
          content: [{ type: "text", text: `Reading ${redactSecrets(url)}…` }],
          details: {},
        });
        const result = await webFetch.executeAntigravityWebFetch({ apiKey, url, signal });
        if (signal?.aborted) throw new Error("Web fetch aborted");
        const attempts: Array<{
          source: string;
          outcome: string;
          url?: string;
          stage?: string;
          endpoint?: string;
        }> = [...(result.attempts ?? [])];
        const details = {
          source: result.source,
          bytes: result.bytes,
          truncated: false,
          partial: result.partial,
          assessment: result.assessment,
          representationUrl: result.representationUrl
            ? redactSecrets(result.representationUrl)
            : undefined,
          attempts,
          omittedAttempts: 0,
          fullOutputPath: undefined as string | undefined,
        };
        const detailsBudget = Math.floor(maxChars * 0.4);
        const size = () => JSON.stringify(details).length;
        while (size() > detailsBudget && details.attempts.length > 1) {
          details.attempts.shift();
          details.omittedAttempts += 1;
        }
        if (size() > detailsBudget && details.attempts.length === 1) {
          const last = details.attempts[0];
          details.attempts = [{ source: last.source, stage: last.stage, outcome: last.outcome }];
        }
        if (size() > detailsBudget) details.representationUrl = undefined;
        if (size() > detailsBudget && details.attempts.length) {
          details.attempts = [];
          details.omittedAttempts += 1;
        }
        const full = result.content;
        const captured = { ...result, maxChars: maxChars - size() };
        let footer = "";
        let saved: SavedPage | undefined;
        if (webFetch.formatWebFetchHeader(captured).length + full.length > captured.maxChars) {
          // Pi's convention for long tool output: show the start, keep the whole on disk.
          saved = await webFetch.savePage(webFetch.formatWebFetchHeader(result) + full, "md");
          footer = webFetch.savedPageNote(saved, full.length);
          if (saved.ok) details.fullOutputPath = saved.path;
          details.truncated = true;
          // The path is part of details too, so charge it before formatting.
          captured.maxChars = maxChars - size();
        }
        let text: string;
        try {
          if (signal?.aborted) throw new Error("Web fetch aborted");
          text = webFetch.formatWebFetchResult(captured, footer);
        } catch (error) {
          // No answer will name the file, so leave none behind.
          if (saved) await webFetch.discardSavedPage(saved);
          throw error;
        }
        return {
          content: [{ type: "text", text: result.content }],
          details: {
            url: redactSecrets(result.finalUrl),
            status: result.status,
            bytes: result.bytes,
            truncated: result.truncated,
            fullOutputPath: result.savedPath,
          },
        };
      } catch (caught) {
        const error = await webFetch.withSavedCopy(caught);
        const msg = error instanceof Error ? error.message : String(error);
        throw new Error(redactSecrets(msg), { cause: error });
      }
    },
  });
}
