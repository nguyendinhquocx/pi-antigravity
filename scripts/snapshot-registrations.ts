// Mechanical before/after snapshot for the lazy-load refactor (T6).
// Captures provider/command/tool registrations through a mocked ExtensionAPI
// so the refactor can be verified to not change any tool/command signature.
// Run: node scripts/run-ts.mjs scripts/snapshot-registrations.ts > snapshot.json
import { writeFileSync } from "node:fs";

type Captured = Record<string, unknown>;

const providers: Captured[] = [];
const commands: Captured[] = [];
const tools: Captured[] = [];
const events: string[] = [];

const captureTool = (tool: Captured) => {
  tools.push({
    name: tool.name,
    label: tool.label,
    description: tool.description,
    promptSnippet: tool.promptSnippet,
    promptGuidelines: tool.promptGuidelines,
    exposure: tool.exposure,
    parameters: JSON.parse(JSON.stringify(tool.parameters ?? null)),
  });
};

const indexPi = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === "on") {
        return (event: string, _handler: unknown) => {
          events.push(event);
        };
      }
      if (prop === "registerProvider") {
        return (id: string, config: Captured) => {
          providers.push({
            id,
            name: config.name,
            baseUrl: config.baseUrl,
            api: config.api,
            models: (config.models as Captured[] | undefined)?.map((m) => ({
              id: m.id,
              name: m.name,
              api: m.api,
              type: m.type,
            })),
            oauthKeys: Object.keys((config.oauth as Captured | undefined) ?? {}),
            hasStreamSimple: typeof config.streamSimple === "function",
            imagesApis: Object.keys((config.images as Captured | undefined) ?? {}),
            imageHandlerNames: Object.values(
              (config.images as Record<string, Captured> | undefined) ?? {},
            ).flatMap((entry) => Object.keys(entry)),
            hasRefreshModels: typeof config.refreshModels === "function",
          });
        };
      }
      if (prop === "registerCommand") {
        return (name: string, config: Captured) => {
          commands.push({ name, description: config.description });
        };
      }
      return () => undefined;
    },
  },
);

const toolPi = { registerTool: captureTool } as never;

const indexMod = await import(new URL("../src/index.ts", import.meta.url).href);
indexMod.default(indexPi as never);

for (const [label, relPath] of [
  ["google_search", "../src/features/google-search.ts"],
  ["read_url_content", "../src/features/read-url-content.ts"],
  ["generate_image", "../src/features/generate-image.ts"],
] as const) {
  const mod = await import(new URL(relPath, import.meta.url).href);
  mod.default(toolPi);
  const last = tools.at(-1) as Captured | undefined;
  if (last) last.name = `${label}`;
}

const snapshot = { providers, commands, tools, events };
writeFileSync(process.argv[2] ?? "registrations-snapshot.json", `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(
  `snapshot: ${providers.length} providers, ${commands.length} commands, ${tools.length} tools, events=[${events.join(",")}]`,
);
