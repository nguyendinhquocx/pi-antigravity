// Lazy-start entry for the Antigravity stream: the event stream object must be
// returned synchronously (registration captures this function; Pi expects a
// stream back without awaiting), but the heavy implementation graph
// (stream.ts + auth + client + pi-ai dispatch) only loads on first request.
import {
  createAssistantMessageEventStream,
  type Api,
  type AssistantMessageEventStream,
  type AssistantMessage,
  type Context,
  type Model,
} from "@earendil-works/pi-ai";
import type { AntigravityStreamOptions } from "../types/types.js";
import { StopReason } from "../types/enums.js";
import type * as streamModule from "./stream.js";

// Cache the implementation module per process: Li's extension jiti runs with
// moduleCache:false, so an uncached dynamic import would re-execute (and
// re-transform) the whole stream graph on every request.
let streamModulePromise: Promise<typeof streamModule> | undefined;
function loadStreamModule(): Promise<typeof streamModule> {
  // Reset on rejection so a transient import failure stays retryable instead
  // of poisoning the cache for the rest of the process.
  streamModulePromise ??= import("./stream.js").catch((error) => {
    streamModulePromise = undefined;
    throw error;
  });
  return streamModulePromise;
}

export function streamAntigravityLazy(
  model: Model<Api>,
  context: Context,
  options?: AntigravityStreamOptions,
): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  void loadStreamModule()
    .then((m) => m.streamAntigravityInto(stream, model, context, options))
    .catch((error) => {
      // Import-time failure: the implementation never loaded, so nothing else
      // can terminate this stream. Mirror pi-ai's createSetupErrorMessage shape
      // (role/api/provider/model/usage/timestamp all present) — Li persists the
      // assistant message into the transcript, and a partial object would be
      // dropped there instead of surfacing the provider error to the user.
      const message = error instanceof Error ? error.message : String(error);
      const errorOutput: AssistantMessage = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: StopReason.Error,
        errorMessage: message,
        timestamp: Date.now(),
      };
      stream.push({ type: "error", reason: StopReason.Error, error: errorOutput });
      stream.end();
    });
  return stream;
}
