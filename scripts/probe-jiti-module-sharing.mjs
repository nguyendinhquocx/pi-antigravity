// Probe: does jiti moduleCache:false give separate module instances for
// repeated imports (state drift risk for catalog.ts mutable state)?
import { createJiti } from "jiti";

const ROOT = "D:/pcloud/workspace/code/ai/pi-antigravity";

for (const moduleCache of [false, true]) {
  const jiti = createJiti(import.meta.url, { moduleCache, fsCache: false, interopDefault: true });
  const m1 = await jiti.import(`${ROOT}/src/models/catalog.ts`);
  const m2 = await jiti.import(`${ROOT}/src/models/catalog.ts`);
  const sameFn = m1.getCurrentAntigravityModels === m2.getCurrentAntigravityModels;
  // Mutate through one reference, read through the other.
  m1.applyAntigravityCatalog({
    models: [{ id: "probe-drift-model", name: "probe", reasoning: false, input: ["text"], output: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1, maxTokens: 1, thinkingLevelMap: {} }],
    routing: {},
  });
  const drifted = m2.getCurrentAntigravityModels().some((m) => m.id === "probe-drift-model");
  console.log(`moduleCache=${moduleCache}: sameInstance=${sameFn} mutationVisibleAcrossImports=${drifted}`);
}
