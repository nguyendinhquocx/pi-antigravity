# Merge plan — upstream 09c16ae (0.15.0 + 0.16.0) → fork 9341fa2

- Strategy: `git merge --no-ff --no-commit 09c16ae`, resolve per-file classify 3-way từ merge-base `67706dd`.
- `baseline-pre-merge.json` captured **BEFORE** merge on clean fork `9341fa2` (schema v1, node v22.22.0, 26 test paths).
- Fingerprint `source_revision` ghi rõ revision; merge working tree ghi `09c16ae + WIP`.
- Lệch SHA = BLOCKED báo owner. Upstream HEAD verify = `09c16ae49b6bcc9c93171e4b9ffdae2bd2fefedf`.

## 1. Classify 4 nhóm (verified: git merge-base 67706dd + comm)

- **True-conflict — manual (8):** `README.md`, `package.json`, `scripts/test-stream-recovery.ts`, `src/auth/oauth.ts`, `src/image/native.ts`, `src/models/models.ts`, `src/stream/stream.ts`, `src/utils/http.ts`.
- **Upstream-side-only — auto (7):** `CHANGELOG.md`, `src/models/discovery.ts`, `src/models/grouping.ts`, `src/search/search.ts`, test `test-enterprise-and-capacity.ts`, `test-http-proxy.ts`, `test-model-discovery.ts`, `test-oauth-proxy.ts` (T3 sửa có chủ đích discovery/grouping sau resolve).
- **Fork-only — merge tự giữ, CẤM đụng khi resolve:** `balancer.ts`, `api-key.ts`, `catalog.ts`, `family.ts`, `runtime-state.ts`, `stream-lazy.ts`, `constants.ts`, `accounts.ts`, `client.ts`, `diagnostics.ts`, `features/*`, `usage.ts`, `index.ts`, `types.ts`, `models/index.ts`, `auth/index.ts`, test/probe fork scripts, workflows, docs/specs.
- **Unmoved từ cả hai bên:** không có (mọi file khác không đổi).

## 2. Quyết ladder drop + placement ladder-trước-rotate

- **Ladder upstream wins:** drop fork `getCapacityFallbackRuntimeModels` (declaration + call site; `rg` kỳ vọng exit 1 / 0 match sau T2).
- **Placement ladder-trước-rotate:** generic-429 walk upstream capacity retry ladder trên cùng account trước; balancer bench + rotate (`selectBestAccountForFamily` → `failoverToNextAccountInMemory`) chỉ khi ladder cạn. Giữ semantics upstream, tránh N accounts × M bước kéo dài turn, giữ prompt cache.
- Persist-refresh best-effort của `balancer.ts:205–213` giữ nguyên hành vi shipped; KHÔNG persist selection/activeAccountId trong stream/failover (replace upstream `failoverToNextAccount` bằng bộ ba fork).

## 3. Note proxyState

- `src/utils/http.ts`: upstream thêm `dispatcherPromise`/`prewarmStarted` **module-scope** + `proxyState` cho `ANTIGRAVITY_PROXY`. Fork bắt buộc port `dispatcherPromise`/`prewarmStarted` vào `sharedState("httpTransport")` (mỗi jiti instance là một module instance — module-scope thiếu shared state làm probe 2 jiti instance dùng 2 dispatcher khác nhau, mất prewarm + hao memory).
- `proxyState` giữ module-scope (env-based, read-only config; không mutable across-instance — chấp nhận được, không sharedState).

## 4. index.ts chia vùng

- `src/index.ts` là fork-only (upstream không đổi từ merge-base). Vùng:
  - **Vùng registration-filter (T3):** nơi gọi catalog bootstrap/refreshModels/`ANTIGRAVITY_IMAGE_MODELS` wiring — chỉ sửa để mọi đường expose đi qua projection lineup.
  - **Vùng CLI/usage (T4):** CLI surface (`--list-models`, provider registration test fixture) + usage handler wiring — port usage types, giữ CLI surface fork.
- Ownership: T4 KHÔNG đụng vùng registration-filter T3; T3 KHÔNG đụng vùng CLI/usage.

## 5. 4 điểm ghép balancer shape (chi tiết port T2, từ upstream base + delta fork)

1. **Replace, không add:** call upstream `failoverToNextAccount(triedAccessTokens)` (persist selection + `activeAccountId` + `writeActiveCredential` qua `accounts.ts:304–327`) → thay bằng `markAccountRateLimited` + `failoverToNextAccountInMemory` + `CAPACITY_429_COOLDOWN_MS` tracking. Không giữ song song hai đường.
2. **Persist-refresh best-effort** của `balancer.ts:205–213` giữ nguyên hành vi shipped (refresh store khi bench) — KHÔNG strip, KHÔNG persist selection.
3. **`triedAccessTokens` init:** token gốc của caller nằm trong set ngay cả khi balancer đã switch sang `best` (không xoay ngược về token vừa throttle).
4. **Reset counter theo shape upstream sau account switch:** `emptyAttempt = 0`, `capacityAttempt = 0` (bỏ convention `-1` fork) — shape khớp ladder upstream để ladder mỗi account chạy đủ vòng.

## 6. Fingerprint schema v1 + normalization allowlist + approval format

- Record: `{test_path, status, exit_code, duration_ms, truncated, failures:[{test_name, error_class(assert|throw|timeout|crash), assertion_location(file:line), message_normalized, message_hash(sha256)}]}`.
- Harness fork dùng `node:assert` throw → test dừng sớm sau fail đầu → `truncated: true` (giới hạn quan sát, không khẳng định vĩnh viễn).
- Identity fail: `(test_path, message_hash)`; `test_name` = assertion message (harness không có case title).
- Normalization allowlist: strip ISO timestamps, wall-clock times, dates, absolute paths (win/posix), durations (`1234ms`→`<dur>`); **GIỮ** mọi số khác trong assertion (`expected 1, got 2` ≠ `expected 1, got 3`). Normalization che fail mới = fail comparator (hash lệch → unmatched → regression mới).
- Approvals regression mới trong **merge-plan.md** format: `- APPROVED <test_path> <message_hash-64> <reason>` — comparator parse ở đây; test mới xuất hiện ở post-resolve mà PASS không cần duyệt; FAIL phải APPROVED line.
- Baseline hỏng/môi trường lệch → BLOCKED báo owner.

## 7. Snapshot CLI trước/sau (T4 acceptance — không mất command)

- Trước merge (fork 9341fa2): đăng ký sau — xem `.agent-workbench/registrations-before.json` (đã chụp lần trước trên 9341fa2).
- Sau T4: `node scripts/run-ts.mjs scripts/snapshot-registrations.ts .agent-workbench/registrations-after.json` → diff command set (CLI surface giữ nguyên về tập command; model set do T3 chốt).

## Approved regressions (run-suite comparator v1)

- (không cần — comparator exit 0: 2 fail pre-existing cùng fingerprint baseline
  [test-accounts crash-exit-1, test-web-fetch temp-dir], 5 fixed, 5 test mới PASS)

## T5 evidence — verify cụm (chụp sau resolve, source e629c32 + WIP test fixes)

### Baseline 2 mốc + comparator
- `baseline-pre-merge.json`: rev `9341fa2 (clean)`, 26 test paths, 7 fail pre-existing fingerprinted (schema v1).
- `baseline-post-resolve.json`: rev `e629c32` (chụp 2 lần: giữa T3 và sau T5 test fixes), 30 test paths (4 test mới: auth-invariant, lineup-projection, lineup-oracle, usage-handlers).
- Comparator cuối: `pre-existing matched: 2 · fixed: 5 · new passing: 5 · UNAPPROVED: 0 → exit 0`.
- Test stale được sửa có chủ đích theo spec (không phải whitelist): test-capacity-retry
  (fixture hydrogen + ladder không compat fallback — ladder kép bị cấm), test-enterprise-and-capacity
  (fixture hydrogen + endpoint list so ENDPOINT_FALLBACKS thay vì hard-code — fork sandbox là config shipped),
  test-model-discovery/routing/transcript-context (lineup semantics), test-native-images (image internal-only).

### Real turns (3/3)
1. `li -p --model antigravity/gemini-4-hydrogen "reply with exactly: LINEUP_OK"` → stdout `LINEUP_OK`, exit 0.
2. Random-code smoke: token `lineup-smoke-e62e3082` sinh random 8-hex; inject CHỈ vào AGENTS.md của project tạm
   (prompt hệ thống thực đo 3150 ký tự > 126 → fold path), user prompt KHÔNG chứa token;
   `li -p` real turn → stdout chứa exact token, exit 0, 13.8s. Endpoint: daily-cloudcode-pa
   streamGenerateContent (mặc định). Harness: `.agent-workbench/random-code-smoke.mjs`.
3. Retired oracle (unit + real): `scripts/test-lineup-oracle.ts` — retired turn = 0 request
   (production path), resume-retired id = 0, control hydrogen = 1 request SUCCESS cùng interceptor.
   Real: `li -p --model antigravity/gemini-3.8-flash "hi"` → exit 1 nhanh, stderr 2 tầng chặn:
   host warning `Model "gemini-3.8-flash" not found for provider "antigravity"` + extension guard
   `absent from the current catalog. Next: run /antigravity.refresh`. Với `PI_OFFLINE=1`: exit 1 trong
   ~9.2s (li startup base) — chặn KHÔNG phụ thuộc network.

### Retired-gate feasibility verdict (T3 bước 1–2)
- Tầng chặn thực tế: HOST model registry (lineup registration) + EXTENSION catalog guard
  (getAntigravityRequestModelId throw trước generateContent).
- Limitation ghi tường minh: bootstrap chưa-refresh (discovery hoàn toàn thất bại) → guard chưa fire
  (bootstrap passthrough giữ custom-model lookup), turn retired có thể phát tối đa dynamic-discovery +
  1 generateContent attempt rồi error terminal — KHÔNG BAO GIỜ thành công với retired id
  (assert trong test-lineup-oracle case "degraded"). Production path (hydrated) = 0 request tuyệt đối.

### Probes
- Startup (probe-import-cost.mjs): median line `FULL src/index.ts` = 151–200ms qua runs (≤300 gate PASS,
  cùng cách lấy median với T6 receipt). Lưu ý: sample ĐẦU cold-process 506–865ms biến động theo disk
  (jiti transform toàn graph lần đầu trong process mới) — không phải regression lazy graph: sample 2+
  trong cùng process 132–184ms.
- Undici (scripts/probe-undici-dispatch.mjs): 2 jiti instance moduleCache:false → sharedTransportState=true,
  prewarmHeads=1 (cross-instance), 2 postRequests thành công (A/B đều 200) — exit 0.
- Retired oracle + lineup projection fixtures: PASS (xem 3 test mới).

### Merge commit
- `ad847e7` — merge commit 2 parents (`9341fa2` + `09c16ae`), tạo khi resolve T2 hoàn tất
  (git commit trong merge in-progress). Follow-ups: `c3e9f7f` lineup layer, `e629c32` usage fixture.
