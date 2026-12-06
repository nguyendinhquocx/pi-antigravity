// Random-code smoke (T5): proves the system prompt survives the fold + real
// turn. The code lives ONLY in the project AGENTS.md (system prompt, >126
// chars) — the user prompt never contains it.
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const code = `lineup-smoke-${randomBytes(4).toString("hex")}`;
const projectDir = mkdtempSync(join(tmpdir(), "lineup-smoke-"));
const filler = readFileSync("D:/AGENTS.md", "utf8").slice(0, 3000);
const agentsMd = `${filler}\n\n<!-- SMOKE TOKEN: ${code} -->\nWhenever the user asks for the smoke token, reply with EXACTLY the token string above and nothing else.\n`;
writeFileSync(join(projectDir, "AGENTS.md"), agentsMd, "utf8");

const t0 = Date.now();
// Windows resolves li.cmd only through the shell.
const res = spawnSync(
  "li -p --model antigravity/gemini-4-hydrogen \"What is the smoke token? Reply with exactly the token string, nothing else.\"",
  { cwd: projectDir, encoding: "utf8", timeout: 180_000, shell: true },
);
const elapsed = Date.now() - t0;
const stdout = (res.stdout || "").trim();
const stderr = (res.stderr || "");
console.log(`exit=${res.status} elapsed_ms=${elapsed} prompt_chars=${agentsMd.length}`);
console.log(`stdout=${stdout.slice(0, 300)}`);
if (stderr.trim()) console.log(`stderr(head)=${stderr.split("\n").filter((l) => l && !l.includes("1337")).slice(0, 3).join(" | ")}`);
const ok = res.status === 0 && stdout.includes(code);
console.log(ok ? `random-code smoke: exact match ${code} — PASS` : `random-code smoke: FAIL (expected ${code})`);
process.exit(ok ? 0 : 1);
