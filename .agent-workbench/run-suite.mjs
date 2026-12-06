#!/usr/bin/env node
// run-suite.mjs — run the full scripts/test-*.ts suite and capture fingerprint v1 records.
//
// Capture mode:  node .agent-workbench/run-suite.mjs --out <baseline.json>
// Compare mode:  node .agent-workbench/run-suite.mjs --baseline <pre.json> --compare <post.json>
//
// Fingerprint schema v1 (per failing test file):
//   {
//     test_path, status, exit_code, duration_ms, truncated,
//     failures: [{
//       test_name,              // assertion message title (harness has no case titles; identity = path+hash+location)
//       error_class,            // assert | throw | timeout | crash
//       assertion_location,     // repo-relative file:line of first stack frame inside this repo
//       message_normalized,     // timestamps/abs paths/durations stripped, meaningful numbers kept
//       message_hash,           // sha256(message_normalized)
//     }]
//   }
// Fail-during-run stops that test file early (node:assert throws) -> truncated: true (observation limit).
// Approvals for NEW regressions live in merge-plan.md:
//   - APPROVED <test_path> <message_hash> <reason>
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // .agent-workbench
const repoRoot = dirname(here);
const scriptsDir = join(repoRoot, "scripts");

const argv = process.argv.slice(2);
function argOf(name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}
const outArg = argOf("--out");
const baselineArg = argOf("--baseline");
const compareArg = argOf("--compare");
const TEST_TIMEOUT_MS = 240_000;

const ISO_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?/g;
const TIME_RE = /\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g;
const DATE_RE = /\b\d{4}-\d{2}-\d{2}\b/g;
const WIN_PATH_RE = /[A-Za-z]:\\[^\s"'`)]+(?:[\\/][^\s"'`)]+)*/g;
const POSIX_PATH_RE = /(?:\/[\w.@+-]+){2,}/g;
const DURATION_RE = /\b\d+(?:\.\d+)?\s*(?:ms|s|sec|secs|second|seconds|minute|minutes|min|m)\b/gi;

// Strip volatile tokens; keep meaningful assertion numbers (expected/received digits survive).
function normalizeMessage(msg) {
  let s = String(msg);
  s = s.replace(ISO_RE, "<iso>");
  s = s.replace(WIN_PATH_RE, "<winpath>");
  s = s.replace(POSIX_PATH_RE, "<posixpath>");
  s = s.replace(DURATION_RE, "<dur>");
  s = s.replace(TIME_RE, "<time>");
  s = s.replace(DATE_RE, "<date>");
  return s.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
}
function sha(s) {
  return createHash("sha256").update(s).digest("hex");
}

function discoverTests() {
  return readdirSync(scriptsDir)
    .filter((f) => /^test-.+\.ts$/.test(f))
    .sort()
    .map((f) => join(scriptsDir, f));
}

const STACK_FRAME_RE = /at\s+(?:async\s+)?(?:[\w$.]+\s+\()?file:\/\/\/([^)\s:]+):(\d+):(\d+)\)?/g;
function firstRepoFrame(stderr) {
  const relRoot = repoRoot.replace(/\\/g, "/").toLowerCase();
  let m;
  STACK_FRAME_RE.lastIndex = 0;
  while ((m = STACK_FRAME_RE.exec(stderr)) !== null) {
    const p = decodeURIComponent(m[1]).replace(/\\/g, "/");
    if (p.toLowerCase().startsWith(relRoot)) {
      const rel = relative(repoRoot, decodeURIComponent(m[1])).replace(/\\/g, "/");
      return `${rel}:${m[2]}`;
    }
  }
  return null;
}

const ERROR_NAME_RE = /^(?:[\w$]+(?:\.[\w$]+)*\s+)?([A-Za-z]\w*(?:Error|Exception))\s*(?:\[[A-Z_-]+\])?:\s*([\s\S]*?)(?:\n\s*at\s|\n\s*\n\s*at\s|$)/m;
function classifyError(stderr, exitCode, timedOut) {
  if (timedOut) return { error_class: "timeout", name: null, message: `test exceeded ${TEST_TIMEOUT_MS}ms timeout` };
  const m = stderr.match(ERROR_NAME_RE);
  if (!m) {
    if (exitCode !== 0) return { error_class: "crash", name: null, message: `exit ${exitCode} with no parseable error` };
    return null;
  }
  const cls = m[1] === "AssertionError" ? "assert" : m[1] === "SyntaxError" ? "crash" : "throw";
  return { error_class: cls, name: m[1], message: m[2].trim() };
}

function runOne(testPath) {
  const rel = relative(repoRoot, testPath).replace(/\\/g, "/");
  const start = Date.now();
  const res = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      "--disable-warning=DEP0205",
      `--import=${pathToFileURL(join(scriptsDir, "register-ts.mjs")).href}`,
      testPath,
    ],
    { cwd: repoRoot, timeout: TEST_TIMEOUT_MS, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const duration_ms = Date.now() - start;
  const timedOut = res.error && res.error.code === "ETIMEDOUT";
  const stdout = res.stdout || "";
  const stderr = res.stderr || "";
  const exitCode = res.status ?? (timedOut ? 124 : 1);
  const record = {
    test_path: rel,
    status: exitCode === 0 ? "pass" : "fail",
    exit_code: exitCode,
    duration_ms,
    truncated: false,
    failures: [],
  };
  if (exitCode === 0) return record;

  const stderrFull = stdout ? `--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}` : stderr;
  const cls = classifyError(stderrFull, exitCode, timedOut);
  const loc = firstRepoFrame(stderrFull);
  const normalized = cls ? normalizeMessage(cls.message) : "unknown";
  record.truncated = true; // assert-throw harness stops at first failure
  record.failures.push({
    test_name: normalized ? normalized.slice(0, 200) : `unnamed_failure@${loc || "unknown"}`,
    error_class: cls ? cls.error_class : "crash",
    assertion_location: loc || "unknown",
    message_normalized: normalized,
    message_hash: sha(normalized),
  });
  return record;
}

function gitRev() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  const s = spawnSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" });
  const dirty = (s.stdout || "").split("\n").filter((l) => l && !l.startsWith("??")).length;
  return `${(r.stdout || "").trim()}${dirty > 0 ? " +WIP(dirty tracked files)" : " (clean)"}`;
}

function captureSuite(outPath) {
  const tests = discoverTests();
  const results = [];
  for (const t of tests) {
    const rec = runOne(t);
    const tag = rec.status === "pass" ? "PASS" : "FAIL";
    console.log(`[${tag}] ${rec.test_path} (${rec.duration_ms}ms)`);
    results.push(rec);
  }
  const baseline = {
    schema: "v1",
    created_at: new Date().toISOString(),
    source_revision: gitRev(),
    node_version: process.version,
    tests: results,
  };
  writeFileSync(outPath, JSON.stringify(baseline, null, 2), "utf8");
  const fails = results.filter((r) => r.status !== "pass");
  console.log(`\nSuite: ${results.length} tests, ${fails.length} failing. Baseline written: ${outPath}`);
  return 0;
}

function parseApprovals() {
  const planPath = join(here, "merge-plan.md");
  const approved = new Set(); // `${test_path} ${hash}`
  if (!existsSync(planPath)) return approved;
  const plan = readFileSync(planPath, "utf8");
  const re = /^-\s*APPROVED\s+(\S+)\s+([0-9a-f]{64})(?:\s+(.*))?$/gm;
  let m;
  while ((m = re.exec(plan)) !== null) approved.add(`${m[1]} ${m[2]}`);
  return approved;
}

function compareSuites(prePath, postPath) {
  const pre = JSON.parse(readFileSync(prePath, "utf8"));
  const post = JSON.parse(readFileSync(postPath, "utf8"));
  if (pre.schema !== "v1" || post.schema !== "v1") {
    console.error("comparator: schema mismatch (need v1)");
    return 2;
  }
  // Fail-closed artifact validation: a truncated/stale post artifact must not
  // silently pass. The POST artifact must cover every discovered test path
  // exactly once; the PRE artifact was captured on the older tree, so it only
  // needs env fields + no duplicates (new tests legitimately absent there).
  const discovered = discoverTests().map((p) => p.replace(/\\/g, "/").split("/").pop());
  const norm = (p) => p.replace(/\\/g, "/").split("/").pop();
  const coverageErrors = [];
  for (const [label, art] of [["pre", pre], ["post", post]]) {
    if (!art.source_revision || !art.node_version) coverageErrors.push(`${label}: missing source_revision/node_version`);
    const paths = art.tests.map((t) => norm(t.test_path));
    const seen = new Set();
    for (const p of paths) {
      if (seen.has(p)) coverageErrors.push(`${label}: duplicate test path ${p}`);
      seen.add(p);
    }
    if (label === "post") {
      for (const want of discovered) {
        if (!seen.has(want)) coverageErrors.push(`post: missing discovered test ${want}`);
      }
      for (const p of seen) {
        if (!discovered.includes(p)) coverageErrors.push(`post: unknown test path ${p} (stale artifact?)`);
      }
    }
  }
  if (coverageErrors.length > 0) {
    console.error(`comparator: artifact coverage FAILED (fail-closed):`);
    for (const e of coverageErrors) console.error(`  - ${e}`);
    console.error("Re-capture both baselines with: node .agent-workbench/run-suite.mjs --out <file>");
    return 2;
  }
  const approvals = parseApprovals();
  const preFailFp = new Map(); // test_path -> Set(fp)
  for (const t of pre.tests) {
    if (t.status === "pass") continue;
    const set = preFailFp.get(t.test_path) || new Set();
    for (const f of t.failures) set.add(f.message_hash);
    preFailFp.set(t.test_path, set);
  }
  const prePaths = new Set(pre.tests.map((t) => t.test_path));

  const preExisting = [];
  const newRegressions = [];
  const newTests = [];
  const fixed = [];
  for (const t of post.tests) {
    if (!prePaths.has(t.test_path)) newTests.push(t);
    if (t.status === "pass") {
      if (preFailFp.has(t.test_path) && !newTests.includes(t)) fixed.push(t.test_path);
      continue;
    }
    const preHashes = preFailFp.get(t.test_path) || new Set();
    const unmatched = [];
    for (const f of t.failures) {
      if (preHashes.has(f.message_hash)) preExisting.push(`${t.test_path} :: ${f.message_hash.slice(0, 12)}`);
      else unmatched.push(f);
    }
    if (unmatched.length > 0 && preHashes.size === 0) {
      newRegressions.push({ test_path: t.test_path, failures: unmatched });
    } else if (unmatched.length > 0) {
      // some fingerprints matched, some new -> only new ones are regressions
      newRegressions.push({ test_path: t.test_path, failures: unmatched });
    }
  }

  console.log(`\n=== comparator v1 ===`);
  console.log(`pre : ${pre.source_revision} (${pre.created_at})`);
  console.log(`post: ${post.source_revision} (${post.created_at})`);
  console.log(`pre-existing fail fingerprints matched: ${preExisting.length}`);
  console.log(`fixed: ${fixed.length}; new passing tests: ${newTests.filter((t) => t.status === "pass").length}`);

  const unapproved = [];
  const approvedList = [];
  for (const r of newRegressions) {
    for (const f of r.failures) {
      const key = `${r.test_path} ${f.message_hash}`;
      if (approvals.has(key)) approvedList.push(`${r.test_path} :: ${f.message_hash.slice(0, 12)} (approved)`);
      else unapproved.push(`${r.test_path} :: [${f.error_class}] ${f.message_normalized.slice(0, 300)} :: loc=${f.assertion_location} hash=${f.message_hash}`);
    }
  }
  if (approvedList.length) console.log(`approved new regressions: ${approvedList.length}`);
  if (unapproved.length) {
    console.error(`\nUNAPPROVED REGRESSIONS (${unapproved.length}):`);
    for (const u of unapproved) console.error(`  - ${u}`);
    console.error(`\nApprove in merge-plan.md with: - APPROVED <test_path> <message_hash> <reason>`);
    return 1;
  }
  console.log("comparator: exit 0 (no unapproved regressions)");
  return 0;
}

if (outArg) process.exit(captureSuite(outArg));
if (baselineArg && compareArg) process.exit(compareSuites(baselineArg, compareArg));
console.error("usage: --out <baseline.json> | --baseline <pre.json> --compare <post.json>");
process.exit(2);
