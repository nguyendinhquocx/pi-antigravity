// Probe: repeated isolated jiti import cost, same process, discard first run.
import { performance } from "node:perf_hooks";
import { createJiti } from "jiti";

const ROOT = "D:/pcloud/workspace/code/ai/pi-antigravity";

async function measure(label, specifier, runs = 5) {
  const samples = [];
  for (let i = 0; i < runs; i += 1) {
    const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false, interopDefault: true });
    const start = performance.now();
    await jiti.import(specifier);
    samples.push(Math.round(performance.now() - start));
  }
  const sorted = [...samples].sort((a, b) => a - b);
  console.log(
    `${label}: samples=[${samples.join(",")}] median=${sorted[Math.floor(sorted.length / 2)]}ms min=${sorted[0]}ms`,
  );
}

await measure("baseline noise (noop ts)", `${ROOT}/src/constants.ts`, 2);
await measure("FULL src/index.ts", `${ROOT}/src/index.ts`);
await measure("compat only", "@earendil-works/pi-ai/compat");
await measure("models/catalog.ts", `${ROOT}/src/models/catalog.ts`);
await measure("stream-lazy.ts", `${ROOT}/src/stream/stream-lazy.ts`);
await measure("FULL src/index.ts (re-check)", `${ROOT}/src/index.ts`);
