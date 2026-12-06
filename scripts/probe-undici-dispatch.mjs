// Undici transport probe (T5): two jiti instances (moduleCache:false, the real
// Li loader mode) must share ONE transport state — a single prewarm HEAD and a
// shared dispatcher promise — and a follow-up request through the second
// instance must succeed (shared undici dispatcher + prewarm semantics survived
// the upstream 0.16 merge).
//
// Run: node scripts/probe-undici-dispatch.mjs
import { createJiti } from "jiti";

const ROOT = "D:/pcloud/workspace/code/ai/pi-antigravity";
delete process.env.ANTIGRAVITY_NO_KEEPALIVE;
delete process.env.NOAGY_NO_KEEPALIVE;

const requests = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url, init) => {
  requests.push({ url: String(url), method: String(init?.method ?? "GET") });
  if (String(init?.method ?? "GET") === "HEAD") {
    return new Response(null, { status: 200 });
  }
  return new Response(
    'data: {"response":{"candidates":[{"content":{"parts":[{"text":"probe"}]},"finishReason":"STOP"}]}}\n\ndata: [DONE]\n\n',
    { status: 200 },
  );
});

// Two INDEPENDENT jiti instances = two module instances of utils/http.ts.
const jitiA = createJiti(import.meta.url, { moduleCache: false, fsCache: false, interopDefault: true });
const jitiB = createJiti(import.meta.url, { moduleCache: false, fsCache: false, interopDefault: true });

const httpA = await jitiA.import(`${ROOT}/src/utils/http.ts`);
const httpB = await jitiB.import(`${ROOT}/src/utils/http.ts`);

const transport = await jitiA.import(`${ROOT}/src/runtime-state.ts`);
const stateA = transport.sharedState("httpTransport", () => ({}));
const stateB = transport.sharedState("httpTransport", () => ({}));
console.log(`sharedTransportState=${stateA === stateB}`);

// Prewarm through instance A, then instance B — exactly ONE HEAD must fire.
httpA.prewarmConnection("https://daily-cloudcode-pa.googleapis.com");
httpB.prewarmConnection("https://daily-cloudcode-pa.googleapis.com");
await new Promise((resolve) => setTimeout(resolve, 50));
const prewarms = requests.filter((r) => r.method === "HEAD");
console.log(`prewarmHeads=${prewarms.length} (must be 1 across instances)`);

// Follow-up requests through BOTH instances succeed against the same fetch.
const url = "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse";
const resA = await httpA.antigravityFetch(url, { method: "POST", body: "{}" });
const resB = await httpB.antigravityFetch(url, { method: "POST", body: "{}" });
const postRequests = requests.filter((r) => r.url.includes("streamGenerateContent"));
console.log(`postRequests=${postRequests.length} (A=${resA.status}, B=${resB.status})`);

globalThis.fetch = realFetch;

const ok =
  stateA === stateB &&
  prewarms.length === 1 &&
  postRequests.length === 2 &&
  resA.status === 200 &&
  resB.status === 200;
console.log(ok ? "undici probe: shared dispatcher, single prewarm, follow-up requests OK — PASS" : "undici probe: FAIL");
process.exit(ok ? 0 : 1);
