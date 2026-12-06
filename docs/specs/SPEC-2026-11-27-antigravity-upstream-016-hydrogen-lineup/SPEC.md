---
artifact_type: "completed-spec"
spec_id: "SPEC-2026-11-27-antigravity-upstream-016-hydrogen-lineup"
status: "archived"
title: "Tích hợp upstream 0.16.0 + Model Lineup layer — chỉ expose `gemini-4-hydrogen`"
archived_at: "2026-12-06T17:55:41+07:00"
source_file: "SPEC-2026-11-27-antigravity-upstream-016-hydrogen-lineup.md"
source_sha256: "66b82af6c4c28d3b1d59261133bf36eb29f5f23483fa0365f4e1d83ec470ac89"
implementation_ref: "f9b2c6a70f7ebda11eb7f47cb4055e59a2cde276"
working_tree: "dirty"
related_paths: ["src/stream/stream.ts", "src/models/lineup.ts", "src/models/discovery.ts", "src/models/catalog.ts", "src/index.ts", "src/utils/http.ts", "src/usage/usage.ts"]
---

# Spec: Tích hợp upstream 0.16.0 + Model Lineup layer — chỉ expose `gemini-4-hydrogen`

## Context Snapshot

- Project / module: fork `D:\pcloud\workspace\code\ai\pi-antigravity` (provider extension cho Pi/Li), main @ `9341fa2`, origin đã sync.
- Supersedes: không thay spec cũ; mở rộng SPEC-2026-11-11 (balancer) và T6 lazy-load (đã nghiệm thu, commits `45da5ae`/`e570a49`/`3315441`).
- Stack / runtime: TypeScript chạy qua jiti trong Pi extension loader; test bằng `scripts/run-ts.mjs scripts/test-*.ts`; laptop model routing đọc `app_presets/pi/model-policy.json` + `D:\AGENTS.md`; policy TS test `app_presets/pi/extensions/shared/model-policy.test.ts` chạy node:test.
- Current behavior:
  - Catalog antigravity expose 7 model: `gemini-3.8-flash`, `claude-opus-4-6`, `claude-sonnet-4-6`, `gemini-4-hydrogen(-sonar/-tiered)`, `gpt-oss-120b`.
  - Quan sát probe 2026-11-27 (account Starter Quota): **chỉ `gemini-4-hydrogen` còn live**; flash + Claude 4-6 + gpt-oss bị 429 capacity-throttle. Wording: throttle quan sát tại thời điểm/account probe, không khẳng định vĩnh viễn; CLI chính thức Google (agy 1.5.13) đã gỡ flash khỏi lineup.
  - Upstream `09c16ae` = 0.15.0 + 0.16.0: capacity retry ladder, system prompt folding, live capacity route cache, suspension handling, provider proxy (`ANTIGRAVITY_PROXY`), catalog metadata mới (hydrogen/neon/argon/claude-5.5/gpt-oss), discovery/grouping/search refactor, usage.ts rewrite, 4 test mới. Bot merge `7aa46bb` từng hỏng cú pháp stream.ts (đã fix bằng `9341fa2`).
  - Fork đang giữ lazy-load T6: `constants.ts`, `runtime-state.ts` (sharedState `Symbol.for`), `models/catalog.ts` (bootstrap + `isBootstrapCatalog`), `auth/api-key.ts` (sync), `stream/stream-lazy.ts` (sync stream + lazy impl qua `streamAntigravityInto`), index.ts rewrite dynamic import. Isolated import 140–191ms (mốc ≤300ms).
  - Fork stream.ts tích hợp **smart balancer** (SPEC-2026-11-11): 15 call sites — `loadAccountStore`/`selectBestAccountForFamily`/`markAccountRateLimited`/`failoverToNextAccountInMemory`/`CAPACITY_429_COOLDOWN_MS`/`detectModelFamily`. Upstream chỉ có `failoverToNextAccount(triedAccessTokens)` — gọi `saveAccountStore` + `writeActiveCredential` + đổi `activeAccountId` (persist selection).
- Desired behavior:
  - Fork base = upstream 0.16.0 (capacity retry ladder, folding, proxy, suspension) **mà không mất** lazy-load T6 và smart balancer; **không persist selection/activeAccountId** (upstream failover behavior bị thay bằng in-memory fork failover).
  - Model lineup hệ thống: chỉ `gemini-4-hydrogen` visible qua MỘT projection duy nhất (chat + image path); model khác ẩn; request model ngoài lineup bị chặn trước network với error rõ (tầng chặn thực tế theo feasibility test).
  - Google đổi lineup lần sau: điểm chạm khai báo = `lineup.ts` + `model-policy.json` + `model-policy.test.ts` (TS) + `tests/test_model_policy.py` (py) + `AGENTS.md` + reload. Không đụng stream/lazy logic.
- Relevant files to read:
  - `git show upstream/main:src/stream/stream.ts` (upstream base, vùng 1995–2360 credential/failover flow) vs fork `src/stream/stream.ts` @ `9341fa2` (vùng 1735–2050 balancer call sites) + `src/auth/balancer.ts:205–213` (persist-refresh best-effort) + `src/auth/accounts.ts:304–327` (upstream failover persist)
  - `src/models/models.ts`, `src/models/catalog.ts` (`thinkingLevelMap` = Pi UI levels), upstream `src/models/grouping.ts` (`routingFromVariants()` dòng ~317, level map dòng ~387) + `ANTIGRAVITY_ROUTING`, `src/models/discovery.ts` (hydrate trước offline/TTL check)
  - `src/index.ts` (~226–234: `ANTIGRAVITY_IMAGE_MODELS` nối registration + refreshModels riêng), `src/runtime-state.ts`, `src/stream/stream-lazy.ts`
  - `src/utils/http.ts` (fork `sharedState("httpTransport")`; upstream `dispatcherPromise`/`prewarmStarted` module-scope + `proxyState`)
  - `src/usage/usage.ts` (fork custom multi-account: chỉ `index.ts` + `types.ts` import; costats Python tự gọi API)
  - `app_presets/pi/model-policy.json` (allowlist 10–13, entries ~189–221, `model_order`), `tests/test_model_policy.py`, `app_presets/pi/extensions/shared/model-policy.test.ts` (assert `model_order` + `isAllowedModelRef` hard-code 4 ID cũ), `D:\AGENTS.md` §1.4
- Existing constraints:
  - **auth.json 2 tầng:** (1) *giữ* persist-refresh best-effort của balancer (`balancer.ts:205–213`, hành vi shipped — "never bench a healthy account on Windows file-lock races"); (2) *cấm* persist selection/activeAccountId trong stream/failover — call upstream `failoverToNextAccount` phải được **replace** bằng `markAccountRateLimited` + `failoverToNextAccountInMemory`, không giữ song song.
  - Registration sync 100% lúc start (issue #93); lazy chỉ áp SDK-heavy trong handler.
  - Mutable state chéo jiti instance qua `runtime-state.ts` sharedState; promise cache lazy kèm reset-on-reject.
  - Error fallback event full `AssistantMessage` schema.
  - **Giữ smart balancer** — đã chốt trong Approach.
  - Mọi model `antigravity/*` explicit-only trong model policy — cấm auto-route.
  - Startup isolated import index.ts giữ ≤300ms (mốc T6).
  - Cấm force-push; push chỉ sau verify + owner OK.

## Objective

- Đưa fork lên nền upstream 0.16.0 mà giữ lazy-load T6 + smart balancer, dựng **Lineup layer**: model visible do một projection duy nhất quyết — hiện chỉ `gemini-4-hydrogen`.
- Success:
  - `li --list-models` antigravity chỉ còn `gemini-4-hydrogen` (chat + image path).
  - Real turn hydrogen LIVE qua capacity ladder; model ngoài lineup chặn trước network (oracle đếm request = 0).
  - Balancer rotation/track rate-limit hoạt động như shipped; auth.json không bị persist selection.
  - Isolated import ≤300ms; suite so baseline fingerprint không regression mới.
  - Google đổi lineup: 5 điểm chạm khai báo trên, không đụng logic.

## Scope

- In:
  - Merge upstream `09c16ae` per-file 3-way (Approach), deps bump (undici 8.12.4, turndown 7.2.5).
  - Rebuild `stream.ts` từ upstream base + lazy deltas + balancer integration port (4 điểm ghép shape).
  - Lineup layer: `lineup.ts` + projection duy nhất (bootstrap/hydrate/refresh/publish/image) + tách 2 map (thinking vs routing).
  - Port `usage.ts` + `index.ts` surface upstream, giữ CLI surface fork.
  - Laptop wiring: `model-policy.json`, `tests/test_model_policy.py`, `model-policy.test.ts`, `AGENTS.md`.
  - Costats CLI + status bar: trong phần quota **Antigravity** chỉ hiển thị Gemini; bỏ Claude/Argon rows (kể cả `quota data unavailable`). Claude provider độc lập ngoài Antigravity không bị ảnh hưởng.
  - UI translation regression: bảo toàn nguyên văn slash-command token như `/antigravity.accounts` khi pi-multi-pass dịch text xung quanh; thêm regression test.
- Out:
  - Core pi-mono-li, extension khác ngoài đúng `app_presets/pi/extensions/pi-multi-pass/lib/i18n.ts` + `tests/i18n-check.mjs`; không đổi Python quota collector.
  - `auth.json`; logic `balancer.ts`/`accounts.ts` (chỉ call-site integration trong stream.ts).
  - Model mới ngoài hydrogen visible (Carbon/Neon/Claude 5.5 khi API cấp thì thêm vào lineup).
  - Không đổi quota collector Python; chỉ sửa presentation trong `costats-cli.ps1` và `costats-status.ps1`.
  - Bật proxy mặc định.
  - Hint từ extension nếu Pi host chặn model trước provider — theo feasibility (T3), có thể là limitation.

## Thuật ngữ

- **Lineup** = danh sách model public id được expose, authority = `lineup.ts`.
- **Projection** = hàm predicate duy nhất áp mọi nguồn catalog (bootstrap, hydrate, refresh, publish, image models). Không filter rải rác.
- **Visibility vs routing (2 map riêng):** `thinkingLevelMap` = mức thinking Pi UI hiển thị (catalog.ts); **runtime routing** = runtime id thực gửi API, quyết bởi `ANTIGRAVITY_ROUTING`/`routingFromVariants()` (grouping.ts). Lineup khai cả hai cho hydrogen: level map cho UI + routing bootstrap cho runtime; sau discovery, precedence là routing discovery ghi đè bootstrap trừ khi offline/cache (thì bootstrap giữ nguyên).
- **Turn-routing snapshot** = routing chốt khi bắt đầu turn; catalog/routing mới (discovery refresh giữa chừng) chỉ áp dụng turn tiếp theo — một turn không đổi route giữa chừng.
- **Capability UI intersection:** khi online, UI level hiển thị = giao của levels discovery advertise với levels lineup khai; discovery thiếu level → UI không quảng cáo level đó (giao rỗng → giữ bootstrap đầy đủ + warn). "Dùng được N effort" = N effort route được runtime id hợp lệ, không nhất thiết N id khác nhau.
- **Retired model (quan sát)** = model còn trong metadata nhưng capacity-throttle tại thời điểm probe; ẩn theo policy.
- **Balancer integration** = call-site balancer trong stream.ts; core balancer không đổi.
- **Ladder kép** = fork fallback + upstream ladder cùng chạy sibling tiers — cấm.
- **Baseline fingerprint** = per-test record machine-readable; so bằng fingerprint, không theo tên file.
- **No-network oracle** = instrumentation đếm request API cho 1 turn (mock/interceptor), có negative control (turn thường đếm ≥1) và positive control (retired turn đếm 0).

## Assumptions

- Google lặp pattern ra-mới-bỏ-cũ — lineup layer là đáp án.
- Effort variants map nội bộ; `sonar`/`tiered` chủ động ẩn theo policy; `argon` ẩn theo quan sát mất khỏi available.
- Hydrogen không available lúc chạy: bootstrap offline giữ hydrogen + routing hợp lệ, không tự bật model khác.
- `ANTIGRAVITY_PROXY` env-based; `proxyState` không cần sharedState.
- Claude 5.5/Carbon/Neon chưa expose API consumer — không thêm visible.

## Open Questions

- Effort mặc định policy: `medium`, **điều kiện** T3 phải xác minh hydrogen advertise + route được `medium`; nếu không thì đổi level khả dụng thực tế.

## Approach

- Chọn: **git merge `--no-ff --no-commit` SHA pinned `09c16ae`** + resolve per-file classify 3-way từ merge-base `67706dd` + **upstream làm base file nóng, port delta fork lên tay**.
- Lý do: bài học `7aa46bb` (ghép hunks mù); fork stream cần 3 lớp (upstream + lazy + balancer) — port tay kiểm soát được; merge giữ history.
- Classify 3-way (đã verify bằng `git merge-base` + `comm`):
  - **True-conflict — manual (8):** `README.md`, `package.json`, `scripts/test-stream-recovery.ts`, `src/auth/oauth.ts`, `src/image/native.ts`, `src/models/models.ts`, `src/stream/stream.ts`, `src/utils/http.ts`.
  - **Upstream-side-only — auto:** `discovery.ts`, `grouping.ts`, `search.ts`, 4 test mới. T3 sửa có chủ đích `discovery.ts` (+`grouping.ts` nếu filter touch).
  - **Fork-only — merge tự giữ, CẤM đụng khi resolve:** `balancer.ts`, `api-key.ts`, `catalog.ts`, `family.ts`, `runtime-state.ts`, `stream-lazy.ts`, `constants.ts`, `accounts.ts`, `client.ts`, `diagnostics.ts`, `features/*`, `usage.ts`. T3/T4 sửa có chủ đích sau, không phải resolve.
- Quyết định đã chốt (không còn open):
  - **Giữ smart balancer**, delta nhóm 6 với 4 điểm ghép shape (mục T2).
  - **Placement bench/rotate vs ladder: ladder-trước-rotate** — generic-429 đi ladder upstream trên cùng account trước; balancer bench + rotate chỉ khi ladder cạn (giữ semantics upstream, tránh N accounts × M bước kéo dài turn, giữ prompt cache). Ghi tường minh trong merge-plan.
  - **Ladder upstream wins** — drop `getCapacityFallbackRuntimeModels` fork.
  - **Projection duy nhất** mọi đường expose (chat + image `ANTIGRAVITY_IMAGE_MODELS`).
  - **Hint generic** sinh từ lineup, không map 7-entry.
  - **Projection fallback:** cache cũ không có entry lineup (vd thiếu hydrogen) hoặc projection rỗng → giữ bootstrap entry lineup + routing bootstrap; không bao giờ để tập expose rỗng offline.
  - **UI capability khi online:** levels hiển thị = intersection(levels discovery advertise, levels lineup khai); giao rỗng → bootstrap đầy đủ + warn. Routing **snapshot đầu turn** — catalog mới chỉ áp turn tiếp theo (fixture offline → online → turn kế).
- Phụ thuộc: upstream đã fetch; lazy deltas `45da5ae`/`e570a49`/`3315441`; balancer SPEC-2026-11-11.
- Failure mode chính: folding prompt behavior; usage shape; undici module-scope (sharedState port bắt buộc); startup 300ms; balancer port sai shape persist auth.json (test hiện không bắt — gate mới ở T2/T5).

## Diagram

```mermaid
flowchart TD
  UP[upstream/main 09c16ae] -->|merge --no-ff --no-commit<br/>SHA pinned| M[merge in-progress]
  M --> CLS[3-way classify merge-base 67706dd<br/>true-conflict 8 manual / upstream-only auto / fork-only giữ]
  CLS --> S[stream.ts: upstream base<br/>+ lazy deltas 1-4<br/>+ balancer delta nhóm 6<br/>4 điểm ghép shape<br/>ladder-trước-rotate]
  CLS --> MD[models.ts: upstream base]
  L[lineup.ts<br/>LINEUP hydrogen + thinkingLevelMap<br/>+ routing bootstrap] --> PROJ[projection duy nhất<br/>+ fallback: cache thiếu entry lineup<br/>vẫn giữ bootstrap hydrogen]
  PROJ --> REG[index.ts registration sync<br/>+ IMAGE_MODELS path qua projection]
  PROJ --> DISC[discovery hydrate/refresh<br/>offline + TTL]
  PROJ --> PUB[publish + refreshModels]
  REG --> LS[li --list-models: chỉ hydrogen]
  REG --> RT[real turn hydrogen<br/>ladder sibling tiers cùng account<br/>rotate khi ladder cạn]
  L --> HOSTG[host guard theo feasibility<br/>retired: chặn tầng khả thi<br/>oracle: mock đếm request = 0]
  S --> RT
  WIRE[[model-policy.json + model-policy.test.ts TS<br/>+ tests/test_model_policy.py py + AGENTS.md<br/>laptop wiring T6]] -.-> ROUTER[model router explicit-only]
```

## Bỏ qua

- Rebase/cherry-pick thay merge.
- Cherry-pick từng feature (bỏ lỡ folding/proxy/suspension).
- Remote-config/DB cho lineup.
- Settings key thay file code lineup.
- Hint map riêng từng model ẩn.

## Risks

- **Balancer port sai shape persist auth.json** — test hiện không bắt (assertNoAuthJson chỉ unit-level); gate mới: T2 test stream-level assert không persist selection + grep replace upstream failover call; T5 real turn multi-account nếu ≥2 token.
- **Ladder kép** — drop fork fallback; gate `rg -n getCapacityFallbackRuntimeModels src/` chỉ còn declaration (hoặc xoá cả).
- **Folding prompt behavior** — wire test `test-inline-system.ts` (mở rộng case nếu thiếu) + real turn smoke mã ngẫu nhiên (harness ở T5).
- **Usage shape** — handler fixture mocked + `test-usage-formatter`.
- **Undici module-scope** — sharedState port; probe 2 jiti instance.
- **Retired error tầng chặn** — feasibility-first + no-network oracle (mock đếm = 0, có 2 control); nếu host chặn trước → limitation ghi rõ.
- **Startup 300ms** — probe sau T3.
- **Baseline sai lệch** — baseline TRƯỚC merge + sau resolve đối chiếu; fail mới phải phân loại phê duyệt tường minh, không tự whitelist.

## Task List

### Task 1: Merge prep — pin SHA, baseline pre-merge, classify, resolve file không-nóng
- Acceptance:
  - **Prerequisite trước `git merge`:** capture `.agent-workbench/baseline-pre-merge.json` trên fork `9341fa2` sạch (cùng environment), kiểm SHA + xác nhận artifact hợp lệ (đọc lại được, có đủ test path). Không hợp lệ → BLOCKED.
  - `git fetch upstream main` xác nhận upstream HEAD = `09c16ae`; lệch → dừng báo owner.
  - `.agent-workbench/merge-plan.md` required contents: (1) classify 4 nhóm; (2) quyết ladder drop + placement **ladder-trước-rotate**; (3) note proxyState; (4) **index.ts chia vùng** (vùng registration-filter T3 / vùng CLI-usage T4); (5) **4 điểm ghép balancer shape** (chi tiết ở T2); (6) fingerprint schema version (xem T5).
  - `git merge --no-ff --no-commit 09c16ae`: unresolved chỉ còn `stream.ts`, `models.ts`; đã resolve: README/package.json (upstream wins), `oauth.ts` (manual giữ re-export surface), `http.ts` (manual: sharedState port `dispatcherPromise`/`prewarmStarted` bắt buộc + proxyState note), `image/native.ts`, `test-stream-recovery.ts`. Fork-only untouched.
- Reproduce (bash, từng exit riêng): `cd D:/pcloud/workspace/code/ai/pi-antigravity && git diff --name-only --diff-filter=U` → phải đúng 2 path `src/stream/stream.ts` + `src/models/models.ts`; `cat .agent-workbench/merge-plan.md`
- Verify: merge-plan đủ 6 mục; unmerged đúng tập; `git rev-parse upstream/main` = 09c16ae.
- Files: `.agent-workbench/merge-plan.md`, `README.md`, `package.json`, `scripts/test-stream-recovery.ts`, `src/auth/oauth.ts`, `src/utils/http.ts`, `src/image/native.ts`.

### Task 2: stream.ts rebuild — upstream base + 6 nhóm delta
- Acceptance:
  - Delta nhóm 1–4 như trước (sharedState import; toolCallCounter; split `streamAntigravityInto` giữ tên export `streamAntigravity` — `stream/index.ts` là `export *`; nonces comment).
  - **Delta nhóm 6 — balancer port, 4 điểm ghép shape:**
    - (a) **Replace, không add:** call upstream `failoverToNextAccount` (persist selection + activeAccountId) được thay bằng bộ ba fork `markAccountRateLimited` + `failoverToNextAccountInMemory` (+`CAPACITY_429_COOLDOWN_MS` tracking); không giữ song song.
    - (b) Persist-refresh best-effort của `balancer.ts` giữ nguyên hành vi shipped; KHÔNG strip; KHÔNG persist selection.
    - (c) `triedAccessTokens` init: token gốc caller phải nằm trong set kể cả khi balancer đã switch sang `best` (không xoay ngược về token vừa throttle).
    - (d) Reset counter theo shape upstream sau account switch: `emptyAttempt = 0` và `capacityAttempt = 0` (bỏ convention `-1` fork).
  - Placement: **ladder-trước-rotate** — generic-429 walk ladder upstream trên cùng account; bench/rotate chỉ khi ladder cạn.
  - Ladder upstream nguyên vẹn; drop `getCapacityFallbackRuntimeModels` fork (rg kỳ vọng **exit 1 / không match** — xoá cả declaration + call site).
  - Stream-level test mới (viết trong T2): mock fetch 2 account + 429 → assert không có write vào auth.json (selection/activeAccountId bất biến), rotate in-memory đúng, token gốc trong triedAccessTokens.
- Reproduce (bash, kiểm exit từng lệnh): `cd D:/pcloud/workspace/code/ai/pi-antigravity` rồi từng lệnh riêng: `node_modules/.bin/tsc --noEmit`; `node scripts/run-ts.mjs scripts/test-stream-sse.ts`; `node scripts/run-ts.mjs scripts/test-stream-recovery.ts`; `node scripts/run-ts.mjs scripts/test-smart-balancer.ts`; `node scripts/run-ts.mjs scripts/test-inline-system.ts`; `rg -n "getCapacityFallbackRuntimeModels" src/; echo "rg_exit=$?"` — kỳ vọng `rg_exit=1` (không match); `>1` = lỗi thực phải xử lý
- Verify: tất cả exit 0; stream-level auth.json test PASS; balancer integration call sites đủ — `rg -n "loadAccountStore|selectBestAccountForFamily|markAccountRateLimited|failoverToNextAccountInMemory|CAPACITY_429_COOLDOWN_MS|detectModelFamily" src/stream/stream.ts` ≥ 15 (pattern đầy đủ 6 symbol; pattern hẹp 2 symbol gốc chỉ đếm 5 = bằng fork base, gate `≥10` với pattern hẹp là miscalibration đã hiệu chỉnh sau review vòng implement).
- Files: `src/stream/stream.ts`, `src/stream/stream-lazy.ts`, `src/models/models.ts` (resolve — metadata upstream + skeleton T3), test mới `.agent-workbench/test-stream-auth-invariant.ts` (hoặc scripts/ nếu phù hợp harness).

### Task 3: Lineup layer + projection + registration filter
- Acceptance:
  - `lineup.ts`: entry `gemini-4-hydrogen` với **cả hai map riêng**: `thinkingLevelMap` (Pi UI levels low/medium/high/xhigh) + **routing bootstrap hydrogen** (runtime id `-low/-medium/-high/-xhigh` qua `ANTIGRAVITY_ROUTING`/`routingFromVariants` tương thích). Precedence: routing discovery ghi đè bootstrap khi online; offline/cache cũ → bootstrap giữ hydrogen route đúng. Projection lấy metadata từ lineup (authority cho public id + metadata), xử lý khác biệt bootstrap/discovery/cache tường minh trong hàm.
  - **Projection fallback:** cache cũ thiếu entry lineup hoặc projection rỗng → giữ bootstrap hydrogen + routing; không bao giờ expose rỗng.
  - Projection áp: bootstrap, discovery hydrate (offline + TTL), refresh runtime, publish, `ANTIGRAVITY_IMAGE_MODELS` (registration + refreshModels). Image models internal-only, không vào public expose.
  - Fixture test mới cho projection/discovery** (viết file test): persisted catalog cũ **có hydrogen** + **không có hydrogen**; mock network/credential/clock; assert: offline không fetch, TTL hợp lệ không fetch, TTL hết hạn refresh, mọi output/registration chỉ chứa hydrogen, routing hydrogen dùng được cả 4 effort (low/medium/high/xhigh), image path không rò model khác; **turn-routing snapshot:** catalog mới chỉ áp dụng cho turn tiếp theo, fixture offline → refresh online → turn kế dùng routing mới.
  - UI capability khi online = intersection(levels discovery advertise, levels lineup khai); giao rỗng → giữ bootstrap đầy đủ + warn; "dùng được 4 effort" = 4 effort route được runtime id hợp lệ, không nhất thiết 4 id khác nhau.
  - **Retired gate theo feasibility-first:** bước 1 capture `li -p --model antigravity/gemini-3.8-flash "hi"` exit + stderr đầy đủ, xác định tầng chặn (host/extension/network). Bước 2 đảm bảo chặn trước network: nếu tầng host — ghi limitation; nếu extension — pre-check loại retired khỏi routing lookup + oracle bước 3. Bước 3 **no-network oracle:** mock/interceptor đếm request API của turn retired = 0; control phải đi qua CÙNG interceptor + cùng đường thực thi: turn hydrogen phải SUCCESS tại điểm đo (≥1 request) trước khi assert retired = 0; fixture resume phải confirm đã nạp (assert qua flag/log) — setup lỗi hoặc control không đạt = FAIL, không coi 0 giả là PASS; chạy cho cả direct lẫn resume-transcript fixture unknown-id. Hint text chỉ cam kết tầng khả thi.
- Reproduce (bash, exit riêng từng lệnh, không pipe che): `cd /d/pcloud/workspace/code && li --list-models 2>/dev/null | grep -i antigravity` rồi `li -p --model antigravity/gemini-4-hydrogen "reply with exactly: LINEUP_OK"` rồi `li -p --model antigravity/gemini-3.8-flash "hi"; echo "retired_exit=$?"` + projection fixture test + `cd D:/pcloud/workspace/code/ai/pi-antigravity && node scripts/probe-import-cost.mjs` (gate lấy median các sample `FULL src/index.ts` chính sample đầu mỗi lần chạy, loại re-check line; ≤300ms)
- Verify: list-models chỉ hydrogen; LINEUP_OK; retired exit nhanh + oracle = 0 request (control cùng interceptor, hydrogen SUCCESS tại điểm đo trước, fixture resume confirm nạp); fixture test PASS 4 effort + offline; probe ≤300ms; snapshot: `node scripts/run-ts.mjs scripts/snapshot-registrations.ts .agent-workbench/registrations-after.json` (output path tường minh qua argv — script mặc định ghi cwd) → parse trường `providers[].models[].id` assert exact tập id `{gemini-4-hydrogen}` (image models internal-only, không trong public registration).
- Files: `src/models/lineup.ts` (mới), `src/models/catalog.ts`, `src/models/discovery.ts`, `src/models/grouping.ts` (nếu filter touch), `src/index.ts` (vùng registration + image models), fixture/test file mới cho projection.

### Task 4: usage + index CLI surface port
- Acceptance:
  - `usage.ts` = upstream; fork custom types port hoặc bỏ với import cập nhật — không import vỡ.
  - **Ownership: T4 không đụng vùng registration-filter T3** (theo chia vùng merge-plan T1 mục 4).
  - Snapshot command CLI trước/sau trong merge-plan — không mất command.
- Reproduce (bash, exit riêng): `cd D:/pcloud/workspace/code/ai/pi-antigravity` rồi `node_modules/.bin/tsc --noEmit`; `node scripts/run-ts.mjs scripts/test-provider-registration.ts`; `node scripts/run-ts.mjs scripts/test-usage-formatter.ts`; `node scripts/run-ts.mjs scripts/test-native-images.ts`
- Verify: 4 lệnh exit 0; handler usage fixture mocked API (1 account có quota / nhiều / quota empty / fetch error) assert output không crash — fixture mới nếu chưa có.
- Files: `src/usage/usage.ts`, `src/index.ts` (vùng CLI/usage), `src/types/types.ts`, fixture mới.

### Task 5: Baseline + full verify cụm + merge commit
- Acceptance:
  - **Baseline 2 mốc:** (i) `baseline-pre-merge.json` chụp trên fork `9341fa2` sạch TRƯỚC khi mở merge (cùng environment); (ii) `baseline-post-resolve.json` sau T1–T4 resolve. Comparator so post-resolve vs pre-merge: fail trùng fingerprint pre-merge → pre-existing; fail mới (kể cả test chỉ có ở upstream) → **phải phân loại + phê duyệt tường minh** ghi vào merge-plan (không tự whitelist); baseline hỏng/môi trường lệch → BLOCKED báo owner.
  - **Fingerprint schema v1** (ghi trong merge-plan): `{test_path, test_name (case title), error_class (assert/throw/timeout/crash), assertion_location (file:line đầu tiên), hash(normalized_message), failures: [mọi failure thu được, không first_error_only]}`; test dừng sớm sau fail đầu → ghi `truncated: true` là giới hạn quan sát, không khẳng định không có regression khác. Normalization allowlist cụ thể: strip timestamp/ISO date/đường dẫn tuyệt đối/duration động; GIỮ số có nghĩa trong assertion (`expected 1, got 2` ≠ `expected 1, got 3`); normalization che fail mới = fail comparator; SHA ghi rõ source revision (merge working tree = `09c16ae + WIP`).
  - `run-suite.mjs`: chạy hết suite, so fingerprint vs pre-merge; **test mới xuất hiện ở post-resolve và PASS → không cần phê duyệt; test mới FAIL → classify + phê duyệt tường minh trong merge-plan**; exit non-zero khi regression chưa phê duyệt.
  - **Random-code smoke harness:** sinh mã `lineup-smoke-<8 hex random>`; inject vào system prompt dài >126 ký tự (ghép nội dung AGENTS.md + mã, prompt user KHÔNG chứa mã) qua 1 real turn `li`; assert response chứa exact mã; mismatch → exit non-zero. Ghi độ dài prompt thực đo + endpoint trong merge-plan. Smoke bổ sung wire test, không thay.
  - Undici probe: 2 jiti instance cùng dispatcher, prewarm 1 lần, reset-on-reject rồi request tiếp thành công.
  - Chỉ sau tất cả PASS + phê duyệt phân loại (nếu có): `git commit` merge commit.
- Reproduce (bash): `cd D:/pcloud/workspace/code/ai/pi-antigravity && node .agent-workbench/run-suite.mjs --baseline .agent-workbench/baseline-pre-merge.json --compare .agent-workbench/baseline-post-resolve.json; echo suite_exit=$?` + real turns của T2/T3
- Verify: suite_exit=0 (hoặc mọi regression có phê duyệt trong merge-plan); merge commit tồn tại; 3 real turn evidence trong merge-plan.
- Files: `.agent-workbench/baseline-pre-merge.json`, `baseline-post-resolve.json`, `run-suite.mjs` (mới), git merge commit.

### Task 6: Laptop wiring + costats smoke
- Acceptance:
  - `model-policy.json`: allowlist antigravity chỉ `antigravity/gemini-4-hydrogen` (allowlist + entries + `model_order`); explicit-only giữ; effort `medium` (điều kiện T3 — xem Open Questions).
  - **`tests/test_model_policy.py`** cập nhật khớp.
  - **`app_presets/pi/extensions/shared/model-policy.test.ts`** cập nhật cả 3 chỗ hard-code: `model_order` list, `isAllowedModelRef` asserts, VÀ fixture `invalidAntigravityRoute.roles.review` đổi `antigravity/claude-opus-4-6` → `antigravity/gemini-4-hydrogen` (giữ assertion `/explicit-only/` — ref phải còn thuộc allowlist để test đúng behaviour explicit-only thay vì fail vì ref lạ).
  - `D:\AGENTS.md` §1.4: dòng allowlist antigravity chỉ hydrogen; trần 8 + explicit-only giữ; chỉ đụng đúng vùng đó.
  - Costats CLI + status bar: phần Antigravity chỉ render family `Gemini`; không in `Claude`/`Argon` hoặc placeholder unavailable. Claude provider riêng không đổi.
  - `pi-multi-pass` UI i18n không được dịch/biến dạng slash-command identifier: `/antigravity.accounts` giữ đúng token sau khi dịch câu gợi ý; `tests/i18n-check.mjs` có regression test.
  - Smoke: chạy riêng từng script, capture exit code thật (không pipe che); output có hàng Gemini Hydrogen; không có Claude/Argon trong phần Antigravity; API/account unavailable = BLOCKED.
- Reproduce (bash gọi PowerShell riêng, kiểm `$?` bash ngay sau từng lệnh powershell — `$LASTEXITCODE` chỉ tồn tại bên trong PowerShell): `cd D:/pcloud/workspace/code/python` rồi `py -3.13 -m pytest tests/test_model_policy.py -q`; `node --experimental-strip-types --test app_presets/pi/extensions/shared/model-policy.test.ts`; `node --experimental-strip-types app_presets/pi/extensions/pi-multi-pass/tests/i18n-check.mjs`; `py -3.13 quoc.py --list-models` (không còn model antigravity cũ); `powershell -NoProfile -File "D:/pcloud/workspace/code/ai/workflow/status codex claude code/scripts/costats-cli.ps1"; echo "costats_exit=$?"`; `powershell -NoProfile -File "D:/pcloud/workspace/code/ai/workflow/status codex claude code/scripts/costats-status.ps1"; echo "status_exit=$?"`
- Verify: pytest PASS; node:test PASS; list-models sạch; 2 costats exit 0 có dữ liệu; diff AGENTS.md đúng 1 vùng.
- Files: `app_presets/pi/model-policy.json`, `tests/test_model_policy.py`, `app_presets/pi/extensions/shared/model-policy.test.ts`, `app_presets/pi/extensions/pi-multi-pass/lib/i18n.ts`, `app_presets/pi/extensions/pi-multi-pass/tests/i18n-check.mjs`, `D:\AGENTS.md`, `D:\pcloud\workspace\code\ai\workflow\status codex claude code\scripts\costats-cli.ps1`, `D:\pcloud\workspace\code\ai\workflow\status codex claude code\scripts\costats-status.ps1`.

### Task 7: Final gate + commit + push
- Acceptance:
  - Full verify: tsc + suite (comparator exit thật) + real turns (hydrogen LIVE / random-code smoke / retired oracle = 0 request) + undici probe + probe startup ≤300ms + pytest + node:test TS policy + snapshot exact assert.
  - Commit structured: merge commit (T5) + extension follow-ups; Python policy commit riêng trên `main`; costats presentation commit trong repo `D:\pcloud\workspace\code\ai`; i18n fix commit trong nested repo `D:\pcloud\workspace\code\python\app_presets\pi\extensions\pi-multi-pass`.
  - Trạng thái: **technical-verify PASS báo riêng; DONE chỉ sau UAT + owner OK push + archive**; chưa có → WAIT_OWNER.
  - Push 4 refs sau owner OK: extension `D:\pcloud\workspace\code\ai\pi-antigravity` main; policy `D:\pcloud\workspace\code\python` main; costats `D:\pcloud\workspace\code\ai` main; i18n `D:\pcloud\workspace\code\python\app_presets\pi\extensions\pi-multi-pass` main. `D:\AGENTS.md` là global local config, không thuộc Git remote.
- Reproduce (bash): `cd D:/pcloud/workspace/code/ai/pi-antigravity && node .agent-workbench/run-suite.mjs --baseline .agent-workbench/baseline-pre-merge.json --compare .agent-workbench/baseline-post-resolve.json; echo exit=$?` + real turns
- Verify: exit=0; log từng repo rõ; push đủ 4 refs thành công (sau OK); không push unrelated branch commits/dirty files.
- Files: git operations only.

## Checkpoints

- Sau T1: **baseline-pre-merge đã chụp trước merge** + merge-plan 6 mục đầy đủ + unmerged đúng 2 file → mới T2.
- Sau T2: stream cluster PASS + auth.json invariant test PASS → T3.
- Sau T3: list-models + probe + snapshot exact + fixture projection PASS → T4.
- Sau T4–T5: comparator exit 0 + 3 real turn + oracle → merge commit → T6.
- Trước khi xong: full verify T7 + `/verify` tổng + WAIT_OWNER nếu chưa UAT.

## External Review Brief

### Trạng thái review
- Vòng 1: 3 verdict (GLM merge-risk, Terra verify, Terra design) NEEDS REVISION — đã vá.
- Vòng 2: 3 verdict NEEDS REVISION (vá nhỏ/hardening) — đã vá.
- Vòng 3 (2 Terra): NEEDS REVISION thu hẹp — patch xử lý: fingerprint lưu mọi failure + `truncated` flag + normalization allowlist + test_name identity (verify#1); snapshot invocation qua run-ts.mjs + argv path tường minh + parse providers[].models[].id (verify#2); oracle control cùng interceptor + hydrogen SUCCESS trước khi assert + fixture nạp confirm + setup lỗi = FAIL (verify#3); T6 exit `$?` bash sau powershell + rg exit semantics `1`=no-match hợp lệ (verify#4); baseline-pre-merge prerequisite T1 + test mới PASS không cần duyệt (verify#5); TS test fixture explicit-only đổi hydrogen giữ `/explicit-only/` (design#1); UI capability intersection + per-level fallback + "dùng được" định nghĩa (design#2); turn-routing snapshot + fixture offline→online→turn kế (design#3). Residual accepted: fixture test path/harness executor chọn; rg quét giới hạn Windows NUL; inventory không tuyên bố tuyệt đối.
- Vòng 2 chi tiết: baseline pre-merge + post-resolve 2 mốc + phân loại phê duyệt (verify#1); fingerprint schema v1 fail-closed (verify#2); reproduce exit riêng từng lệnh + shell tách bạch (verify#3); no-network oracle 2 control (verify#4 + design#5); random-code harness sinh/inject/assert (verify#5); snapshot invocation + probe sample chọn (verify#6); git gates so tập path + rg recursive (verify#7); balancer 4 điểm ghép shape + sửa constraint persist 2 tầng (GLM#1 — theo code `balancer.ts:205–213` + `accounts.ts:304–327`); placement ladder-trước-rotate chốt (GLM#2); merge-plan mục index.ts chia vùng (GLM#3); bỏ hedge image models (GLM#4); thêm `model-policy.test.ts` TS vào T6 — 5 điểm chạm (design#1); 2 map riêng thinking vs routing + precedence + offline (design#2); projection fallback cache-thiếu-hydrogen (design#3); fixture test cache/offline/TTL thành gate (design#4); projection contract dữ liệu (design#6); diagram sửa node ID trùng + image qua projection + host guard (design#7).
- Residual accepted (vòng 2 GLM): multi-account 429 thật chỉ real-turn khi ≥2 token (gate unit + auth invariant + placement tường minh); upstream test mới fail Windows env absorb có phê duyệt; `li` trên working-tree mid-merge là pattern đã dùng T6.

### Reviewer cần phán (nếu vòng 3)
- Delta nhóm 6 (4 điểm ghép) có đủ để implement không nhầm?
- Projection fallback + 2 map routing có còn mơ hồ?
- Baseline 2 mốc + fingerprint schema có chống false-PASS thật không?

### Reviewer nên đọc trước
- Spec + `git log --oneline -8` + upstream CHANGELOG
- `balancer.ts:205–213`, `accounts.ts:304–327` (upstream), upstream stream.ts 1995–2360, fork stream.ts 1735–2050
- `grouping.ts` (routingFromVariants ~317), catalog.ts thinkingLevelMap, discovery.ts hydrate
- `model-policy.json` + 2 test file policy

### Reviewer không cần phán
- Chọn hydrogen duy nhất (owner chốt); cost per-token; costats internals.

## User Test

| Hành động | Kết quả kỳ vọng |
|---|---|
| `li --list-models` | Phần antigravity chỉ còn `gemini-4-hydrogen` |
| Chạy session Li bình thường qua hydrogen | Trả lời bình thường, tool call hoạt động, không mất instruction hệ thống |
| `li --model antigravity/gemini-3.8-flash "hi"` | Exit nhanh với error rõ từ tầng chặn thực tế (host hoặc extension) — không treo, không đợi API |
| Gặp 429 capacity khi Google nghẽn variant | Tự retry ladder vài chục giây trên cùng account trước khi xoay account |
| Session nhiều account (nếu ≥2 token) | Rotation/track rate-limit hoạt động; auth.json không đổi selection |
| `s` (costats CLI) / status bar WezTerm | Phần quota Antigravity chỉ hiện Gemini; không có dòng Claude/Argon hay unavailable placeholders. Claude provider ngoài Antigravity (nếu có) giữ nguyên. |

**Owner UAT receipt:** PASS — owner explicit báo “ok uat pass” (2026-12-06). Real Hydrogen đã hoạt động sau khi gỡ account Enterprise không phù hợp khỏi linked account pool.

- Không có test UI/visual riêng — surface duy nhất là model picker TUI Pi có sẵn. AI test đủ cover.


## Completion Gates

- [ ] Gate kỹ thuật: tsc + suite comparator exit 0 + 3 real turn (LIVE / random-code exact / retired oracle=0) + undici probe + startup ≤300ms
- [ ] Gate `/verify` tổng: acceptance từng task vs evidence (commit/diff/lệnh + exit code thật)
- [ ] Gate policy laptop: pytest PASS + node:test TS PASS + list-models sạch + diff AGENTS.md đúng 1 vùng
- [ ] Gate costats: 2 script exit 0 riêng biệt; quota Antigravity chỉ có Gemini, không Claude/Argon; Claude provider riêng không đổi
- [ ] UAT: owner chạy User Test table
- [ ] DONE chỉ sau owner UAT PASS; push 4 scoped refs (extension, policy, costats presentation, pi-multi-pass i18n); rồi `spec-archive`
