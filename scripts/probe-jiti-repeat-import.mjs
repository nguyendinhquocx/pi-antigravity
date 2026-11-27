// Probe 2: timing + instance identity of repeated jiti imports (moduleCache:false)
// — approximates what every dynamic import() inside extension handlers pays at runtime.
import { performance } from "node:perf_hooks";
import { createJiti } from "jiti";

const ROOT = "D:/pcloud/workspace/code/ai/pi-antigravity";

const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false, interopDefault: true });

const t0 = performance.now();
const m1 = await jiti.import(`${ROOT}/src/index.ts`);
console.log(`first import index.ts: ${Math.round(performance.now() - t0)}ms`);

for (let i = 2; i <= 4; i += 1) {
  const t = performance.now();
  const m = await jiti.import(`${ROOT}/src/index.ts`);
  console.log(`import #${i}: ${Math.round(performance.now() - t)}ms sameFactory=${m.default === m1.default}`);
}

// Cross-module check: dynamic import of stream from a "handler-like" path.
const t2 = performance.now();
const stream = await jiti.import(`${ROOT}/src/stream/index.js`);
console.log(`dynamic stream/index.js import: ${Math.round(performance.now() - t2)}ms`);
const t3 = performance.now();
await jiti.import(`${ROOT}/src/stream/index.js`);
console.log(`dynamic stream/index.js import #2: ${Math.round(performance.now() - t3)}ms`);
