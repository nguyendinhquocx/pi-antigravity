# pi-antigravity

[![npm version](https://img.shields.io/npm/v/pi-antigravity?logo=npm)](https://www.npmjs.com/package/pi-antigravity)
[![npm downloads](https://img.shields.io/npm/dm/pi-antigravity?logo=npm)](https://www.npmjs.com/package/pi-antigravity)
[![license](https://img.shields.io/npm/l/pi-antigravity)](LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=github)](https://github.com/sponsors/Rahularya01)
[![omp status](https://omppackages.com/badge/pi-antigravity.svg)](https://omppackages.com/packages/pi-antigravity)

**pi-antigravity** is a [Pi Coding Agent](https://pi.dev) provider that lets Pi talk directly to Google Antigravity / Cloud Code Assist models. Sign in with Google, pick a model, and go. This fork currently exposes `gemini-4-hydrogen` only; see [Models and routing](#models-and-routing). Under the hood it handles OAuth login, native streaming, model routing, and quota diagnostics itself, so it never shells out to an external Antigravity CLI.

- **Account-safe (strictly ACP-only):** Never uses third-party OAuth clients, never spoofs Antigravity wire headers, and never sends direct requests to `cloudcode-pa` endpoints. All authentication, model access, and quota handling go exclusively through your installed official `agy` CLI.
- **Works like native Pi:** Bridges Pi's active tools (`read`, `write`, `edit`, `bash`, `grep`, `find`, `ls`, `read_url_content`, and custom Pi extensions) to `agy acp` over a local bearer-authenticated loopback MCP server so **Pi itself executes and renders every coding tool** with Pi's diffs, hooks, and permissions.
- **Live thinking & session continuity:** Syncs Pi's thinking level (`Shift+Tab`) to `agy acp` `thought_level`, streams `agent_thought_chunk` into Pi's collapsible thinking blocks, forwards Pi's registered MCP servers, persists discovered models across restarts, and resumes ACP sessions via `session/load`.
- **Quota-friendly:** Reuses the persistent ACP session for prompt caching, lets `agy acp` use its built-in `search_web` and `image-generator` directly during Antigravity chats (zero nested session overhead), and reuses a warm idle-reaped helper session for slash commands and non-Antigravity tool calls.

## Contents

- [Requirements](#requirements)
- [Install](#install)
- [Quick start](#quick-start)
- [Commands](#commands)
- [Tools](#tools)
- [Configuration](#configuration)
- [Upgrading from 0.16.x](#upgrading-from-016x)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## Requirements

- Node **22.19.0 or later**
- Pi Coding Agent and Pi AI version **0.80.0 or later**
- Official **Antigravity CLI (`agy`)** installed and signed in (`agy login`)

## Install

Install from npm:

```bash
pi install npm:pi-antigravity
```

Or install the latest repository version:

```bash
pi install git:github.com/Rahularya01/pi-antigravity
```

On Oh My Pi, install the same package with `omp plugin install npm:pi-antigravity`.

Restart Pi (or run `/reload`) after installation. To update later, run `pi update npm:pi-antigravity`.

## Quick start

**Using a consumer Google account?** Google prohibits third-party access to consumer Antigravity under its Additional Terms of Service. Use the official `agy` CLI for consumer Antigravity.

1. Start Pi and run `/login antigravity`.
2. Complete Google sign-in in your browser.
3. Select a model:

   ```text
   /model antigravity/gemini-4-hydrogen
   ```

4. Start working. If a request fails, run `/antigravity.doctor` for sanitized diagnostics.

To link another account without losing the existing one, run `/login antigravity`
again and complete Google sign-in with the other account. Manage linked accounts with:

```text
/antigravity.accounts
/antigravity.accounts switch <index|email>
/antigravity.accounts remove <index|email>
```

On a hard quota wall (HTTP 429 with a reset hint), the provider automatically tries the next linked account.

### Smart multi-account load balancing

When multiple accounts are linked, requests automatically route per-prompt to the account with the most remaining quota for the requested model family (Claude, Gemini, or Argon). Selection runs entirely in memory without rewriting `auth.json`, so parallel sessions and subagents remain isolated and can consume different accounts concurrently. If an account hits a 429 quota wall, it is temporarily benched and the request automatically fails over to the next healthy account in the pool.

## Authentication and credential safety

The provider uses the OAuth 2.0 Authorization Code flow with PKCE, so credentials are only ever exchanged with Google — never typed into Pi.

1. `/login antigravity` opens Google sign-in and starts a temporary callback listener at `http://localhost:51121/oauth-callback`.
2. After you approve access, Pi exchanges the callback code for tokens and stores the provider credentials in Pi's auth store (normally `~/.pi/agent/auth.json`).
3. Pi refreshes access tokens automatically when they expire — you shouldn't need to sign in again unless a token is revoked.
4. Successful logins and token rotations are also kept in `~/.pi/agent/antigravity-accounts.json` with owner-only permissions so linked accounts can be switched without re-authenticating.
5. Access is quota-backed by the signed-in Google account rather than billed per token, so Pi marks Antigravity models as subscription-backed (`(sub)` in the footer); any cost Pi shows for them is a catalog estimate.

The callback listener binds only to a loopback host, so it isn't reachable from outside your machine. The auth and account files it writes to contain sensitive access and refresh tokens: **do not commit them, paste them into issues, or share their contents.**

Signing in requests these Google OAuth scopes:

<!-- prettier-ignore -->
| Scope | Why it's needed |
| --- | --- |
| `aicode` | Access to the Cloud Code Assist / Antigravity model catalog and endpoints |
| `cloud-platform` | General Cloud Code Assist API access |
| `userinfo.email`, `userinfo.profile` | Identify the signed-in Google account |
| `cclog` | Cloud Code Assist logging/telemetry endpoints used by the API |
| `experimentsandconfigs` | Server-side experiment and config flags for the API |

Review these permissions before approving access. If your credentials expire or are revoked, just re-run `/login antigravity` to sign in again.

## Commands

<!-- prettier-ignore -->
| Command | Description |
| --- | --- |
| `/login antigravity` | Sign in to Google and configure the provider. |
| `/model antigravity/<model-id>` | Choose a registered Antigravity model. |
| `/antigravity.usage` | Show quota for every linked account (active first): paid accounts render aggregate buckets, free-tier accounts render the authoritative weekly `retrieveUserQuota` buckets as one short line per family (model catalog only as fallback); missing values stay unknown, a failed account never hides the others. |
| `/antigravity.models` | List available runtime models, remaining shared-pool quota, and capabilities. |
| `/antigravity.accounts` | List linked accounts; use `switch` or `remove` with an index or email to manage them. |
| `/antigravity.credits [on\|off]` | Check or toggle automatic fallback to AI credits when standard quotas are exhausted. |
| `/antigravity.models all` | Include tab/chat models normally hidden from the model list. |
| `/antigravity.refresh` | Force refresh the dynamic model catalog from Antigravity. |
| `/antigravity.doctor` | Show sanitized provider diagnostics, including the endpoint, status, and resolved runtime model. |
| `/antigravity.image <prompt>` | Generate an image via Antigravity and save it under `.pi/generated-images/`. Optional `--ratio 16:9`, `--model`, `--path`. |
| `/antigravity.search <query>` | Search the web using Google Search Grounding via Antigravity. Optional `--thinking`, `--url <url>`. |
| `/antigravity.fetch <url>` | Read a public web page through the Antigravity fetch service and print it as markdown. Optional `--raw` keeps the crawled source. |

Model availability, entitlement, quota groups, and resets are returned by the service and can differ by account. The quota percentage shown for a model can represent a shared pool, not a private per-model allowance.

## Tools

The package registers three optional model-facing tools alongside the provider extension (disable individually via `pi config`, `ANTIGRAVITY_NO_EXTRA_TOOLS=1`, `ANTIGRAVITY_NO_SEARCH_TOOL=1`, `ANTIGRAVITY_NO_IMAGE_TOOL=1`, or `ANTIGRAVITY_NO_FETCH_TOOL=1`):

The extension registers a `generate_image` tool the model can call. Images are written inside the project directory (default `.pi/generated-images/`). Image generation defaults to `gemini-3.1-flash-image`; model availability is account-dependent. Requests use the direct image endpoint, with the legacy streaming endpoint tried on HTTP 404. Existing model and endpoint fallbacks remain available.

The `generate_image` tool accepts an optional `referenceImages` array of project-relative paths. Reference images are sent to Google alongside the prompt; only include images you intend to upload. PNG, JPEG, WebP, and GIF are supported, with MIME types detected from file contents. Each reference must be at most 10 MB, and at most four references are sent. Paths must remain inside the working directory, including symlink targets. For example:

```json
{
  "prompt": "Design a deep bowl using the colors and artwork in these references",
  "referenceImages": ["references/oatmeal.png", "references/plate.jpg"],
  "path": "designs/bowl.png"
}
```

Omit `referenceImages` (or pass `[]`) for text-only generation. `/antigravity.image` remains text-only; reference paths are supported by the tool, not the slash command.

### Search

The `google_search` tool allows models to perform real-time web search and URL analysis using Google Search Grounding over Cloud Code Assist. The default model is `gemini-3.5-flash-lite` (fallbacks: `gemini-3.1-flash-lite`, `gemini-3-flash`) and the default reply is a short evidence brief. It supports optional lead agent directives (`instruction`), specific target URLs (`urls`), and deep reasoning (`thinking: true` or `/antigravity.search --thinking`).

### Read a page

Use the reader when you already know the page URL; use `google_search` to find sources. The answer is Google's crawled copy and can be stale or incomplete. For login pages, interactive applications, and unsupported formats, use a browser or another permitted local tool. Check `/antigravity.doctor` after a failed or degraded read. The [reader guarantees](docs/reader-guarantees.md) map its limits to offline regression checks.

The `read_url_content` tool reads public pages. Fetching runs through Google's Cloud Code Assist endpoints, so the machine never contacts the target site. The character budget covers returned text and serialized details; small budgets may omit older attempt details, with an explicit omission count. `/antigravity.doctor` retains the bounded retrieval history. The tool resolves redirects with `v1internal:rewriteUri`, reads `v1internal:fetchFromTrawlerCache`, and retries with `liveFetch: true` when the cache is missing, clearly cut off, empty, or suspected to contain only a shell or access wall. A shared 10-second network deadline bounds redirects, endpoint failover, and recovery; useful content is retained if the deadline expires or recovery fails. Short readable fragments with unknown completeness do not trigger a retry. Endpoint failover is limited to transport failures; a read makes at most ten Google requests and tries at most one publisher representation URL. HTML conversion accepts at most 2,000,000 characters, 50,000 markup tokens, and 128 nested elements. More complex pages are not converted; Google's HTML is saved to a temp file instead.

Before converting HTML to Markdown, the tool reads page metadata, bounded JSON-LD matched to the article, and advertised alternate representations. If cache and live results are inadequate, it tries at most one same-origin Markdown or supported article-JSON representation, preferring the page language and then Markdown; a mismatched-language fallback updates the reported language and retrieval outcome. JSON recovery supports GitHub Docs article bodies and WordPress single-post responses with matching article identity. Inadequate MDN copies can use the publisher's same-origin `index.json` representation within the same one-representation budget. Cut-off Wikipedia articles use Wikipedia's parse API for the same article, and cut-off `raw.githubusercontent.com` files use the full line list from the matching GitHub file page; both are used only when they name the requested article or file. Wikipedia titles are matched the way MediaWiki does (first letter capitalized, redirects followed); revisions, queries, and special pages are not recovered. These copies are tried even when Google cannot serve the original URL. MDN's JSON may supply a canonical article URL within the same origin and locale's `/docs/` prefix; results report that redirect. Recovery requires verified publisher identity and complete supported article sections; if Google cuts only the later sidebar JSON, the source is still reported as incomplete. Unknown section types or a cut-off article body are not silently repaired. Results report the article URL, any alternate representation URL, retrieval attempts, and available title, author, publication date, modification date, and language. Structured data is parsed, never executed.

Conversion keeps headings, lists, links, code blocks, and data tables. Table grids are limited to 10,000 cells per page; nested or oversized grids are flattened without expanding their spans. It removes navigation and hidden decorations (a block named like chrome, such as `sidebar` or `menu`, is kept when it holds the article or most of the page's text), then selects a substantive `<main>`, `role="main"`, or `<article>` region, skipping empty placeholders. Source completeness, suspected content problems, and our own output truncation are reported separately. A closed HTML document is not proof that Google supplied the entire article. Empty results do not establish that the page requires JavaScript: Google's response may be cut off, blocked, or a shell.

Output is capped by `ANTIGRAVITY_WEB_FETCH_MAX_CHARS` (default 60000), including the provenance header and saved-page footer. A long URL is elided inside the header so provenance cannot take the page's share of the budget away. Page-controlled metadata is stripped of line breaks and bounded before it reaches the header. When a page does not fit, the tool returns its beginning and saves the full Markdown, with the provenance header, to a private temp file (`pi-url-*/page.md`, mode 0600), the same way Pi saves long tool output. The answer ends with the file path, and `details.fullOutputPath` holds it; the agent reads or searches that file instead of fetching again. Pages beyond the conversion limits are refused, and Google's unconverted HTML is saved to `page.html` for searching. Raw mode is not bound by those limits: it returns the crawled source as it is, so the page's size limits the answer, not the read. A raw page that does not fit is saved as the source alone, without the provenance header. If a page cannot be saved (for example, the temp directory is not writable), the answer says so and still shows the beginning. Temp files are not deleted automatically. Service responses over 5 MB are refused before parsing. A live 401/403 or other recovery failure keeps an already usable cached copy.

`/antigravity.fetch [--raw] <url>` exposes the same fetch interactively. Raw mode preserves the requested page's crawled source and does not substitute alternate representations. Literal private/local addresses, local hostnames, non-HTTP URLs, and URLs with embedded username/password are refused. Known sensitive query and fragment values, and token-shaped values, are redacted from provenance, progress messages, and errors, but remain part of the request sent to the fetch service. DNS names are resolved by Google's service rather than locally, so this check is a filter for obvious local/private targets, not a guarantee against every name that resolves internally. The service resolves the initial redirect chain, so local validation sees the final URI it reports rather than every remote hop: a final URI that names a private or local address fails closed and aborts the read, while a malformed one is ignored and the requested page is read. Explicit non-HTTP or credential-bearing redirects are refused. PDF URLs, PDF content types, and line-start PDF signatures within the first 1024 characters fail with guidance to download the URL directly and read the local file with an available PDF reader, subject to normal permissions. Alternate `.pdf` links are ignored rather than substituted. The tool itself does not download or extract PDFs. This remains a best-effort Google crawler tool, without a local HTTP or browser fallback, cookies, or login support.

### Native image API

On Pi versions that support mixed-operation provider registration (`type: "image"` and `images` handlers), Antigravity exposes `gemini-3.1-flash-image` to codemode and `ctx.modelRegistry.generateImages()`. Older Pi versions can continue using the existing image tool and command; the native API is not available there.

```js
const model = await models.getModelOfType("image", "antigravity", "gemini-3.1-flash-image");
const result = await models.generateImages(model, {
  input: [{ type: "text", text: "A red square on white" }],
});
if (result.stopReason !== "stop") return result.errorMessage;
for (const block of result.output) if (block.type === "image") image(block);
```

The native API returns in-memory image/text blocks and does not save files. Input image blocks are accepted without local path loading. Extensions can pass `metadata: { aspectRatio: "16:9" }` through image options. Credentials are resolved by Pi. Backend usage is not currently reported by this adapter.

## Models and routing

Pi accepts text and image attachments for Gemini models through this provider. There is no built-in video attachment or `read_video` tool; for a local clip, extract representative frames and attach them as images. Extensions using Pi's `before_provider_request` hook can add `inlineData` video parts directly to the outgoing Gemini payload (`request.contents` for Cloud Code Assist, `contents` for Gemini Enterprise). The transport passes those parts through unchanged. Video acceptance by the upstream Antigravity endpoint has not been verified.

After you sign in, the provider refreshes its catalog from Antigravity (`fetchAvailableModels`) and groups runtime thinking variants into public Pi model IDs. This fork then projects every catalog source (bootstrap, refresh, publish) through a single lineup projection (`src/models/lineup.ts`): only `gemini-4-hydrogen` is registered and selectable, and a request carrying a model id outside the lineup fails before any API request is sent. A last-known-good cache is kept for offline/cold start; when the cache lacks the lineup entry, the bootstrap hydrogen card and its routing are kept so the model stays usable. The static table below is upstream's routing reference; rows other than hydrogen describe models this fork keeps hidden.

When Google rotates the lineup, the in-repo touchpoint is `src/models/lineup.ts` only; the owner's laptop policy files (`model-policy.json`, `model-policy.test.ts`, `tests/test_model_policy.py`) mirror the list.

In this fork `antigravity/gemini-4-argon` stays hidden behind the lineup projection; the entitlement notes below describe upstream behavior and apply only when the lineup is widened. Gemini 4 Argon is advertised only when the client version is current and the account is entitled. After upgrading, run `/antigravity.refresh` (or start any session; print mode refreshes before the prompt) and select `antigravity/gemini-4-argon`. Updating the client version does not grant entitlement. Headless `pi -p` resolves `--model` before extensions run, so the first invocation after an upgrade can still print `Using custom model id`; the request is routed from the refreshed catalog, and the next invocation reads the persisted list.

Long sessions that switch providers are the highest-risk setup for tool-observation mimicry on Gemini 3.x. Foreign tool calls are flattened into `[Observation from ...]` text, and a model can imitate those logs instead of making a real tool call. Finish a task on one provider before switching.

A tier that answers with a generic resource-exhausted error is retried on the other Antigravity endpoints and then on a sibling tier of the same generation (`-low` can move to `-high` or `-medium`). The live fallback `(runtimeModel, endpoint)` is cached per account for 10 minutes so later turns skip dead-tier hops and keep prompt cache warm. A hard quota message that includes a reset time does not do this. When every endpoint and tier answers with a load-shaped refusal — generic `429 RESOURCE_EXHAUSTED`, or `503 No capacity available` — the whole set is retried on an abort-aware backoff ladder (3 s, 8 s, 15 s, 25 s by default) before the turn fails. `ANTIGRAVITY_CAPACITY_BACKOFF_MS` and `ANTIGRAVITY_CAPACITY_ATTEMPTS` resize that ladder.

A successful refresh replaces the catalog with advertised models and routes, removing entries absent from all responding endpoints. Live capabilities and token limits override static defaults; grouped variants use the smallest advertised limits. Known thinking variants such as `gemini-4-hydrogen-low` / `-medium` / `-high` / `-xhigh` become one public model. Unfamiliar suffixes and opaque IDs stay usable as exact runtime IDs when they pass the catalog filters.

Use `/antigravity.refresh` to bypass the four-hour cache, or `/antigravity.models` to view live availability and quota. Account/project changes and older cache formats trigger discovery on the next network-enabled refresh. Failed or unrecognized responses keep the last-known-good catalog; forced refreshes report the error. Arbitrary API schema changes can still require an extension update. `ANTIGRAVITY_USER_AGENT` overrides the default client fingerprint when a newer CLI version is required.

### Why Claude and GPT-OSS appear

This fork hides the advertised Claude and GPT-OSS models behind the lineup projection; what follows explains the upstream multi-provider catalog that projection filters. Antigravity / Cloud Code Assist exposes a multi-provider catalog. Depending on your account, its Google-authenticated API can advertise Google Gemini models alongside Claude models served through Anthropic Vertex and GPT-OSS served through OpenAI Vertex. This extension intentionally exposes those advertised Claude and GPT-OSS models through the single `antigravity` provider; they are not separate Pi providers and do not use a separate Anthropic or OpenAI login.

The backend's display labels do not always match its runtime IDs. For example, `gemini-3.5-flash-extra-low`, `gemini-3.5-flash-low`, and `gemini-3-flash-agent` can be displayed as Gemini 3.5 Flash Low, Medium, and High. All supported models send integer `thinkingBudget` (Gemini 3.8/3.7/3.6: -1/4000/1000/0, Gemini 3.5: 10000/4000/1000/0, Gemini 3.1 Pro: 10001/1001/0, Claude: 1024/0, GPT-OSS: 8192/0) matching the official Antigravity CLI wire format.

<!-- prettier-ignore -->
| Public model ID | Input | Thinking levels shown | Max output tokens | Request routing |
| --- | --- | --- | --- | --- |
| `gemini-4-hydrogen` | Text, image | Low, Medium, High, Xhigh | 262,144 | off/minimal → `gemini-4-hydrogen-low`; low → `gemini-4-hydrogen-low`; medium → `gemini-4-hydrogen-medium`; high → `gemini-4-hydrogen-high`; xhigh → `gemini-4-hydrogen-xhigh` |
| `gemini-3.8-flash` | Text, image | Low, Medium, High | 65,536 | low → `gemini-3.8-flash-low`; medium → `gemini-3.8-flash-medium`; high → `gemini-3.8-flash-high` |
| `gemini-3.7-flash` | Text, image | Low, Medium, High | 65,536 | low → `gemini-3.7-flash-low`; medium → `gemini-3.7-flash-medium`; high → `gemini-3.7-flash-high` |
| `gemini-3.6-flash` | Text, image | Low, Medium, High | 65,536 | low → `gemini-3.6-flash-low`; medium → `gemini-3.6-flash-medium`; high → `gemini-3.6-flash-high` |
| `gemini-3.5-flash` | Text, image | Low, Medium, High | 65,536 | low → `gemini-3.5-flash-extra-low`; medium → `gemini-3.5-flash-low`; high → `gemini-3-flash-agent` |
| `gemini-3.1-pro` | Text, image | Low, High | 65,535 | low → `gemini-3.1-pro-low`; high → `gemini-pro-agent` |
| `claude-sonnet-4-6` | Text, image | High | 64,000 | high → `claude-sonnet-4-6` |
| `claude-opus-4-6` | Text, image | High | 64,000 | high → `claude-opus-4-6-thinking` |
| `gpt-oss-120b` | Text | Medium | 32,768 | medium → `gpt-oss-120b-medium` |

To limit which models Pi cycles through, enable specific entries in `~/.pi/agent/settings.json`:

```json
{
  "models": {
    "antigravity/gemini-4-hydrogen": { "enabled": true }
  }
}
```

## Configuration

All environment variables start with `ANTIGRAVITY_` (the legacy `NOAGY_` prefix is also accepted).

<!-- prettier-ignore -->
| Variable | Purpose |
| --- | --- |
| `ANTIGRAVITY_ACP_BIN` | Explicit path or command name for the official `agy` CLI executable. Defaults to `agy` on `PATH` (or `~/.local/bin/agy`). |
| `ANTIGRAVITY_ACP_MODE` | Initial ACP mode: `default` (ask per permissions), `accept-edits`, `auto`, or `plan`. |
| `ANTIGRAVITY_ACP_AUTO_APPROVE` | Set to `1` to automatically approve native ACP permission requests (useful for headless / `pi -p` runs). Also honors `ANTIGRAVITY_ACP_DANGEROUSLY_SKIP_PERMISSIONS=1`. |
| `ANTIGRAVITY_ACP_SANDBOX` | Set to `1` to pass `--sandbox` when launching `agy acp`. |
| `ANTIGRAVITY_ACP_ADD_DIRS` | Path-delimiter-separated extra workspace directories passed via `--add-dir` to `agy acp`. |
| `ANTIGRAVITY_WEB_FETCH_MAX_CHARS` | Character budget for `read_url_content` / `/antigravity.fetch` before spilling to a temp file (default `60000`). |
| `ANTIGRAVITY_NO_EXTRA_TOOLS` | Set to `1` to disable registering `google_search`, `generate_image`, and `read_url_content` tools (slash commands stay available). |
| `ANTIGRAVITY_NO_SEARCH_TOOL` | Set to `1` to disable only `google_search`. |
| `ANTIGRAVITY_NO_FETCH_TOOL` | Set to `1` to disable only `read_url_content`. |
| `ANTIGRAVITY_NO_IMAGE_TOOL` | Set to `1` to disable only `generate_image`. |
| `ANTIGRAVITY_DEFER_TOOLS` | Set to `1` to register extra tools with `exposure: "deferred"`. |

## Upgrading from 0.16.x

Starting in **0.17.0**, `pi-antigravity` is strictly ACP-only:

By default, the provider tries `https://daily-cloudcode-pa.googleapis.com` and then `https://cloudcode-pa.googleapis.com`. Prefer the built-in OAuth client unless you have a reason to use your own credentials.

### Explicit proxy

Set `ANTIGRAVITY_PROXY` to route OAuth exchanges and Antigravity Google API traffic through one provider-local proxy. This includes token refresh, model discovery, streaming, usage, search generation, and Google-side page retrieval. Browser sign-in uses the browser's own network settings. The provider proxy does not change the process-global dispatcher or rewrite `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY`.

```sh
# HTTP or HTTPS proxy
export ANTIGRAVITY_PROXY="http://127.0.0.1:7890"

# Alternatively, use a SOCKS5 proxy (experimental in Undici)
export ANTIGRAVITY_PROXY="socks5://127.0.0.1:7890"
```

Search-source requests, such as grounding redirects and public page-title lookups, keep their original direct / standard-proxy behavior. Unset `ANTIGRAVITY_PROXY` to restore the default networking behavior for provider requests. The cached proxy agent is retired after active requests finish.

### System prompt placement

Requests normally send short system prompts in the wire-native `request.systemInstruction` field. Some consumer endpoints reject `systemInstruction` exceeding 126 characters (whether in one part or split across multiple parts) with a generic 429 `RESOURCE_EXHAUSTED`, regardless of wording, while accepting the same text inside `contents` at any length.

All assembled system parts (including extracted Skill blocks) are measured together. Whenever the total exceeds 126 characters, `buildRequest()` automatically folds the system prompt into the first user turn and omits `systemInstruction`. Tool declarations, thinking config, and multi-turn conversion are unaffected.

`ANTIGRAVITY_INLINE_SYSTEM` overrides the automatic decision: `1` (or `true` / `on`) forces folding even for short prompts, while `0` (or `false` / `off`, or `ANTIGRAVITY_PROMPT_GUARD=off`) keeps wire-native `systemInstruction` (with Pi / Pi-Bolt opener and `<docs>` phrase sanitization still applied).

### Latency

Provider requests reuse a keep-alive connection pool when the runtime supports it, so consecutive turns do not repeat the DNS, TCP, and TLS handshake. When `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY` is set, that pool is skipped so Pi's proxy-aware dispatcher is used instead. The connection is opened on the first Antigravity request rather than at Pi startup, so other extensions are not stalled by an unauthenticated handshake. When `ANTIGRAVITY_PROXY` is set, OAuth and provider API requests instead use npm Undici fetch with a request-local `ProxyAgent`; this explicit provider proxy takes precedence for those requests without mutating the standard proxy environment variables or the process-global dispatcher. For the lowest time-to-first-token, pick `gemini-4-hydrogen` with reasoning off: the `off` effort routes to `gemini-4-hydrogen-low`. Setting `ANTIGRAVITY_PROJECT_ID` also removes the project-discovery round-trip when credentials do not already carry a project ID.

## Troubleshooting

- **No credentials / 401 / 403:** Run `/login antigravity` again, then check `/antigravity.doctor`.
- **403 `VALIDATION_REQUIRED` / "Verify your account":** Open the `accounts.google.com` link in the error, in a browser signed in to the same Google account, and finish verification. Re-login alone does not clear it. `/antigravity.doctor` omits that link because it carries session parameters.
- **Remote/headless machine — browser can't reach `localhost:51121`:** The callback binds to loopback only, so a browser on another machine can't hit it. You have two options:
  - **Paste (no extra setup):** Run `/login antigravity`, open the shown URL and complete Google sign-in in _any_ browser. When it redirects to `http://localhost:51121/oauth-callback?…` and fails to load, copy that full URL from the address bar and paste it into the prompt Pi shows. The code is single-use and expires quickly, so paste promptly.
  - **SSH tunnel (reusable):** From the machine with the browser, run `ssh -N -L 51121:127.0.0.1:51121 <user>@<server>` and keep it open, then run `/login antigravity` on the server. The redirect to `localhost:51121` tunnels through to the local callback automatically.
- **OAuth callback will not start:** Ensure port `51121` is free and `ANTIGRAVITY_CALLBACK_HOST` is a permitted loopback address.
- **Model is unavailable:** Run `/antigravity.refresh`, then select a model from the updated list. Availability is account- and service-dependent; a generic resource-exhausted response alone does not prove a model was retired. Discovery uses the backend's recommended model list when supplied, since the raw catalog can retain old runtime IDs. If a resumed session selects a model removed by discovery, select another model; static routes and compatibility fallbacks do not restore models absent from the refreshed catalog. In this fork, a model id outside the lineup errors with "absent from the current catalog" and sends no request; switch to `antigravity/gemini-4-hydrogen`.
- **Claude/GPT tool-call schema error:** Upgrade to the latest package release. The provider adapts Pi's JSON Schema tool definitions for the Cloud Code Assist custom-tool bridge.
- **Quota or rate limit:** Run `/antigravity.usage`. A `429` response usually indicates quota or rate limiting; changing models may still draw from the same shared pool.
- **Need a safe diagnostic:** `/antigravity.doctor` redacts recognized secrets from its error output. Still review output before sharing it publicly.
- **Oh My Pi says `registerApiProvider` is not exported:** Upgrade to 0.8.1 or later. Older builds statically import a Pi compat export that Oh My Pi's bundled runtime does not provide. The provider still registers through `pi.registerProvider` on that host.

## Development

This repo uses [Yarn 4](https://yarnpkg.com/) via Corepack for install, scripts, and CI:

```bash
corepack enable
yarn install --immutable
yarn check
```

To run the live 7-feature ACP smoke test against your local `agy` binary:

```bash
yarn smoke:acp
```

## Support the project

If `pi-antigravity` is useful to you, consider [sponsoring the project on GitHub](https://github.com/sponsors/Rahularya01).

## License

[MIT](LICENSE)
