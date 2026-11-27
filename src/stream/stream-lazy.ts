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
  return (streamModulePromise ??= import("./stream.js"));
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
      // can terminate this stream. Mirror the error event the implementation
      // emits so callers see a terminal error instead of a hung stream.
      const message = error instanceof Error ? error.message : String(error);
      // AssistantMessage's required provenance fields (role/api/provider/...) are
      // unknowable when the implementation itself failed to load; downstream
      // error rendering reads stopReason/errorMessage/content, which are set.
      const errorOutput = {
        stopReason: StopReason.Error,
        errorMessage: message,
        content: [],
      } as unknown as AssistantMessage;
      stream.push({ type: "error", reason: StopReason.Error, error: errorOutput });
      stream.end();
    });
  return stream;
}
