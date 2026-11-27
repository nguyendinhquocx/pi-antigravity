// Probe 3 (jiti-faithful, moduleCache:false like Li's loader):
// 1) handler first-call vs second-call timing (promise cache => 2nd call ~0ms)
// 2) sharedState cross-instance visibility for catalog mutations
import { performance } from "node:perf_hooks";
import { createJiti } from "jiti";

const ROOT = "D:/pcloud/workspace/code/ai/pi-antigravity";
const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false, interopDefault: true });

// --- 1) shared catalog state across instances ---
const a = await jiti.import(`${ROOT}/src/models/catalog.ts`);
const b = await jiti.import(`${ROOT}/src/models/catalog.ts`);
a.applyAntigravityCatalog({
  models: [{ id: "probe-drift-model", name: "probe", reasoning: false, input: ["text"], output: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1, maxTokens: 1, thinkingLevelMap: {} }],
  routing: {},
});
const visible = b.getCurrentAntigravityModels().some((m) => m.id === "probe-drift-model");
console.log(`sharedState cross-instance catalog mutation visible: ${visible}`);
a.resetAntigravityCatalogForTests();

// --- 2) handler timing (doctor command exercises many lazy loaders) ---
const commands = new Map();
const pi = new Proxy(
  {},
  {
    get(_t, prop) {
      if (prop === "on") return () => undefined;
      if (prop === "registerProvider") return () => undefined;
      if (prop === "registerCommand") {
        return (name, cfg) => {
          commands.set(name, cfg.handler);
        };
      }
      return () => undefined;
    },
  },
);
const mod = await jiti.import(`${ROOT}/src/index.ts`);
mod.default(pi);

const ctx = { hasUI: false, cwd: process.cwd(), modelRegistry: { getApiKeyForProvider: async () => undefined } };
const doctor = commands.get("antigravity.doctor");
for (const run of [1, 2, 3]) {
  const t = performance.now();
  await doctor("", ctx);
  console.log(`doctor call #${run}: ${Math.round(performance.now() - t)}ms`);
}
const accounts = commands.get("antigravity.accounts");
for (const run of [1, 2]) {
  const t = performance.now();
  await accounts("", ctx);
  console.log(`accounts call #${run}: ${Math.round(performance.now() - t)}ms`);
}
