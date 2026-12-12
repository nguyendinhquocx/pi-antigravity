import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

// Namespace import: Oh My Pi rewrites this specifier onto bundled pi-ai, which
// does not export registerApiProvider. A static named import fails plugin load.
// Registration must stay sync (Print/RPC resolve --model before any handler),
// so this is one of the only runtime imports kept at startup.
import * as piAiCompat from "@earendil-works/pi-ai/compat";
import {
  ANTIGRAVITY_API,
  ANTIGRAVITY_IMAGE_API,
  DEFAULT_ENDPOINT,
  PROVIDER_ID,
  PROVIDER_NAME,
} from "./constants.js";
import { getCurrentAntigravityCatalog } from "./models/catalog.js";
import { streamAntigravityLazy } from "./stream/stream-lazy.js";
import { getApiKey as getApiKeySync } from "./auth/api-key.js";
// Type-only imports for lazy module shapes — erased at runtime, zero import cost.
import type { loginAntigravity, refreshAntigravityToken } from "./auth/index.js";
import type { generateAntigravityImages as generateAntigravityImagesType } from "./image/native.js";
import type { refreshAntigravityModels } from "./models/index.js";
import type { fetchAccountUsage, fetchRemainingCredits } from "./usage/index.js";
import type { MultiAccountUsage } from "./usage/index.js";
import type { SavedPage } from "./web-fetch/index.js";

/**
 * Cache lazy module loads per process. Li's extension jiti runs with
 * moduleCache:false and rewrites dynamic import() to jitiImport — without this
 * cache every handler call would re-execute (re-transform) the whole module
 * graph AND re-initialize module scope. With the cache the graph loads exactly
 * once; cross-instance state consistency is handled by runtime-state.ts.
 */
function cached<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => {
    // Reset on rejection so a transient import failure stays retryable instead
    // of poisoning the cache for the rest of the process.
    pending ??= load().catch((error) => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
}

const loadImages = cached(() => import("./image/native.js"));
const loadAuth = cached(() => import("./auth/index.js"));
const loadUsage = cached(() => import("./usage/index.js"));
const loadDiagnostics = cached(() => import("./diagnostics/index.js"));
const loadModels = cached(() => import("./models/index.js"));
const loadImageTools = cached(() => import("./image/index.js"));
const loadSearch = cached(() => import("./search/index.js"));
const loadWebFetch = cached(() => import("./web-fetch/index.js"));
const loadCredits = cached(() => import("./utils/credits.js"));
const loadSecurity = cached(() => import("./utils/security.js"));
const loadEnterprise = cached(() => import("./client/enterprise.js"));

/**
 * Pi's interactive `notify` writes into the chat transcript. `console.log` in that
 * mode prints to the raw terminal and paints over the TUI. Use one channel only.
 */
function emitCommandOutput(
  ctx: ExtensionCommandContext,
  text: string,
  type: "info" | "warning" | "error" = "info",
): void {
  if (ctx.hasUI) {
    ctx.ui.notify(text, type);
    return;
  }
  if (type === "warning" || type === "error") console.error(text);
  else console.log(text);
}

// Lazy wrappers: registration only captures these function references; the
// heavy SDK/auth/stream graph loads on first use. streamAntigravityLazy and
// getApiKeySync keep the sync contract Pi requires (stream object / api key
// string), while deferring the implementation modules to first call.
const streamAntigravity = streamAntigravityLazy;

const generateAntigravityImagesLazy: typeof generateAntigravityImagesType = (
  model,
  context,
  options,
) => loadImages().then((m) => m.generateAntigravityImages(model, context, options));
const generateAntigravityImages = generateAntigravityImagesLazy;

async function loginAndRemember(
  ...args: Parameters<typeof loginAntigravity>
): ReturnType<typeof loginAntigravity> {
  const auth = await loadAuth();
  const credentials = await auth.loginAntigravity(...args);
  auth.rememberAccount(credentials);
  return credentials;
}

async function refreshAndRemember(
  credentials: Parameters<typeof refreshAntigravityToken>[0],
): ReturnType<typeof refreshAntigravityToken> {
  const auth = await loadAuth();
  const refreshed = await auth.refreshAntigravityToken(credentials);
  auth.updateRememberedAccount(credentials, refreshed);
  return refreshed;
}

const getApiKey = getApiKeySync;

async function withUsage(
  ctx: ExtensionCommandContext,
  fn: (usage: Awaited<ReturnType<typeof fetchAccountUsage>>) => string,
): Promise<void> {
  try {
    const usage = await loadUsage();
    const apiKey = await usage.resolveApiKeyFromContext(ctx);
    if (!apiKey) {
      emitCommandOutput(
        ctx,
        "No Antigravity credentials. Run /login antigravity first.",
        "warning",
      );
      return;
    }
    if (ctx.hasUI) ctx.ui.notify("Fetching Antigravity usage…", "info");
    const { runWithDiagnostics } = await loadDiagnostics();
    const report = await runWithDiagnostics(() => usage.fetchAccountUsage(apiKey));
    emitCommandOutput(ctx, fn(report));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    emitCommandOutput(ctx, `Antigravity usage failed: ${msg}`, "warning");
  }
}

/**
 * Per-account usage report for /antigravity.usage: every linked account in the
 * store (active first), each rendered independently — one account's refresh,
 * timeout or API failure never hides the others.
 */
async function withMultiAccountUsage(
  ctx: ExtensionCommandContext,
  format: (report: MultiAccountUsage) => string,
): Promise<void> {
  try {
    const usage = await loadUsage();
    const apiKey = await usage.resolveApiKeyFromContext(ctx);
    if (!apiKey) {
      emitCommandOutput(
        ctx,
        "No Antigravity credentials. Run /login antigravity first.",
        "warning",
      );
      return;
    }
    if (ctx.hasUI) ctx.ui.notify("Fetching Antigravity usage for all linked accounts…", "info");
    const { runWithDiagnostics } = await loadDiagnostics();
    const report = await runWithDiagnostics(() => usage.fetchMultiAccountUsage(apiKey));
    emitCommandOutput(ctx, format(report));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    emitCommandOutput(ctx, `Antigravity usage failed: ${msg}`, "warning");
  }
  return undefined;
}

const ACP_MARKER_CREDENTIALS: OAuthCredentials = {
  access: ACP_AUTH_SENTINEL,
  refresh: ACP_AUTH_SENTINEL,
  expires: Number.MAX_SAFE_INTEGER,
};

async function loginViaAgy(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials> {
  await runAgyLogin({
    signal: callbacks.signal,
    onProgress: (msg) => callbacks.onProgress?.(msg),
  });
  return { ...ACP_MARKER_CREDENTIALS };
}

async function refreshViaAgy(): Promise<OAuthCredentials> {
  return { ...ACP_MARKER_CREDENTIALS };
}

function getAcpApiKey(): string {
  return ACP_AUTH_SENTINEL;
}

type CompatApiProviderRegistrar = (provider: {
  api: typeof ANTIGRAVITY_API;
  stream: typeof streamAntigravityLazy;
  streamSimple: typeof streamAntigravityLazy;
}) => void;

type CompatImagesProviderRegistrar = (provider: {
  api: typeof ANTIGRAVITY_IMAGE_API;
  generateImages: typeof generateAntigravityImagesLazy;
}) => void;

/**
 * Pi dispatches custom APIs through the compat registry. Oh My Pi does not
 * export `registerApiProvider` and registers the stream inside `registerProvider`.
 * Stays fully sync at startup — the registered stream functions lazily load
 * their implementation on first call.
 */
function registerCompatApiProvider(streamHandler: StreamHandler): void {
  const register = (piAiCompat as { registerApiProvider?: CompatApiProviderRegistrar })
    .registerApiProvider;
  if (typeof register === "function") {
    register({
      api: ANTIGRAVITY_API,
      stream: streamAntigravityLazy,
      streamSimple: streamAntigravityLazy,
    });
  }
  const registerImages = (
    piAiCompat as unknown as {
      registerImagesApiProvider?: CompatImagesProviderRegistrar;
    }
  ).registerImagesApiProvider;
  if (typeof registerImages === "function") {
    registerImages({
      api: ANTIGRAVITY_IMAGE_API,
      generateImages: generateAntigravityImagesLazy,
    });
  }
}

export default function (pi: ExtensionAPI): void {
  const acpManager = new AcpSessionManager();
  let persistedAcpSessionId: string | undefined;

  if (typeof pi.getMcpServers === "function") {
    acpManager.setMcpServersProvider(() => pi.getMcpServers());
  }
  if (typeof pi.appendEntry === "function") {
    acpManager.setSessionPersistenceCallback((sessionId, cwd) => {
      persistedAcpSessionId = sessionId;
      try {
        pi.appendEntry(ACP_SESSION_ENTRY_TYPE, { sessionId, cwd });
      } catch {
        // Session persistence is best-effort (e.g. in-memory print mode).
      }
    });
  }

  const streamAcpOnly: StreamHandler = (model, context, options) =>
    streamAntigravityAcp(model, context, options, acpManager, {
      resumeSessionId: persistedAcpSessionId,
      cwd: acpManager.ui.context?.cwd,
    });

  registerCompatApiProvider(streamAcpOnly);

  // Refresh the catalog from `agy models` on session start so newly enabled models
  // are available in both interactive and headless print modes.
  pi.on("session_start", async (_event, ctx) => {
    acpManager.ui.setContext(ctx);
    persistedAcpSessionId = findPersistedAcpSessionId(ctx);
    if (process.env.PI_OFFLINE !== undefined) return;
    if (typeof ctx.modelRegistry?.refresh !== "function") return;
    try {
      const refresh = ctx.modelRegistry.refresh({ providers: [PROVIDER_ID] });
      if (ctx.hasUI) void refresh.catch(() => {});
      else await refresh;
    } catch {
      // Last-known-good catalog stays in place. Forced refreshes report via /antigravity.refresh.
    }
  });

  pi.on("before_agent_start", (_event, ctx) => {
    acpManager.ui.setContext(ctx);
  });

  pi.on("model_select", async (event, ctx) => {
    acpManager.ui.setContext(ctx);
    if (event.model.provider !== PROVIDER_ID) return;
    if (!acpManager.getSnapshot().alive) return;
    try {
      await acpManager.syncModelAndThinking({
        modelId: event.model.id,
        thinkingLevel: ctx.thinkingLevel,
      });
    } catch {
      // Next prompt will re-sync cleanly.
    }
  });

  pi.on("thinking_level_select", async (event, ctx) => {
    acpManager.ui.setContext(ctx);
    if (ctx.model?.provider !== PROVIDER_ID) return;
    if (!acpManager.getSnapshot().alive) return;
    try {
      await acpManager.syncModelAndThinking({
        modelId: ctx.model.id,
        thinkingLevel: event.level,
      });
    } catch {
      // Next prompt will re-sync cleanly.
    }
  });

  pi.on("session_before_switch", async () => {
    persistedAcpSessionId = undefined;
    await acpManager.resetSession();
  });

  pi.on("session_before_fork", async () => {
    persistedAcpSessionId = undefined;
    await acpManager.resetSession();
  });

  pi.on("session_tree", async () => {
    persistedAcpSessionId = undefined;
    await acpManager.resetSession();
  });

  pi.on("session_shutdown", async () => {
    persistedAcpSessionId = undefined;
    await acpManager.shutdown();
    await shutdownScopedAcpHelper();
  });

  const initialCatalog = getCurrentAntigravityCatalog();

  // Public chat registration carries ONLY the lineup (lineup.ts projection —
  // currently gemini-4-hydrogen). Image models are internal-only: they are
  // reachable through the registered images API provider, never listed as
  // selectable chat models.
  const providerConfig = {
    name: PROVIDER_NAME,
    baseUrl: ACP_BASE_URL,
    api: ANTIGRAVITY_API,
    models: [...initialCatalog.models],
    refreshModels: async (context: Parameters<typeof refreshAntigravityModels>[0]) => {
      const models = await loadModels();
      const refreshed = await models.refreshAntigravityModels(context);
      return [...refreshed];
    },
    oauth: {
      name: PROVIDER_NAME,
      // Antigravity access is quota-backed by the user's official `agy` CLI account.
      isSubscription: true,
      login: loginViaAgy,
      refreshToken: refreshViaAgy,
      getApiKey: getAcpApiKey,
    },
    streamSimple: streamAcpOnly,
  };

  pi.registerProvider(
    PROVIDER_ID,
    providerConfig as unknown as Parameters<typeof pi.registerProvider>[1],
  );

  pi.registerCommand("antigravity.acp", {
    description:
      "Inspect or configure Antigravity ACP (status | mode <default|accept-edits|auto|plan> | auto-approve [on|off] | reset | login)",
    handler: async (args, ctx) => {
      acpManager.ui.setContext(ctx);
      const tokens = (args || "").trim().split(/\s+/).filter(Boolean);
      const sub = (tokens[0] || "status").toLowerCase();

      try {
        if (sub === "mode") {
          const requested = (tokens[1] || "").toLowerCase();
          if (!requested || !isValidAcpMode(requested)) {
            emitCommandOutput(
              ctx,
              `Current ACP mode: ${acpManager.currentMode}\nUsage: /antigravity.acp mode <${ACP_MODES.join("|")}>`,
              "info",
            );
            return;
          }
          await acpManager.setMode(requested);
          emitCommandOutput(ctx, `Antigravity ACP mode set to: ${requested}`, "info");
          return;
        }

        if (sub === "auto-approve" || sub === "autoapprove") {
          const flag = (tokens[1] || "").toLowerCase();
          if (flag === "on" || flag === "true" || flag === "1") {
            acpManager.setAutoApprove(true);
            emitCommandOutput(
              ctx,
              "Antigravity ACP auto-approve: ENABLED. Permission prompts will be approved automatically.",
              "warning",
            );
            return;
          }
          if (flag === "off" || flag === "false" || flag === "0") {
            acpManager.setAutoApprove(false);
            emitCommandOutput(
              ctx,
              "Antigravity ACP auto-approve: DISABLED. Permission prompts will ask in Pi UI.",
              "info",
            );
            return;
          }
          emitCommandOutput(
            ctx,
            `Antigravity ACP auto-approve: ${acpManager.isAutoApprove ? "ENABLED" : "DISABLED"}\nUsage: /antigravity.acp auto-approve <on|off>`,
            "info",
          );
          return;
        }

        if (sub === "reset") {
          persistedAcpSessionId = undefined;
          await acpManager.resetSession();
          emitCommandOutput(
            ctx,
            "Antigravity ACP session reset. The next prompt will start a fresh ACP session.",
            "info",
          );
          return;
        }

        if (sub === "login") {
          if (ctx.hasUI) ctx.ui.notify("Launching `agy acp --login`…", "info");
          await runAgyLogin();
          emitCommandOutput(ctx, "Antigravity CLI (`agy`) login completed.", "info");
          return;
        }

        if (sub === "commands") {
          let snap = acpManager.getSnapshot();
          if (!snap.alive) {
            await acpManager.ensureSession({
              cwd: ctx.cwd,
              resumeSessionId: persistedAcpSessionId,
            });
            snap = acpManager.getSnapshot();
          }
          if (snap.availableCommands.length === 0) {
            emitCommandOutput(ctx, "No slash commands reported by Antigravity ACP yet.", "info");
            return;
          }
          const cmdLines = [
            `Antigravity ACP commands & skills (${snap.availableCommands.length}):`,
            "",
            ...snap.availableCommands.map(
              (c) => `  /${c.name}${c.description ? ` — ${c.description.split("\n")[0]}` : ""}`,
            ),
            "",
            "Run any Antigravity command directly with: /antigravity.acp run /<command> [args]",
          ];
          emitCommandOutput(ctx, cmdLines.join("\n"), "info");
          return;
        }

        if (sub === "run") {
          const forward = (args || "")
            .trim()
            .replace(/^run\s+/i, "")
            .trim();
          if (!forward) {
            emitCommandOutput(
              ctx,
              "Usage: /antigravity.acp run /<agy-command> [args]  (e.g. /antigravity.acp run /plan refactor auth)",
              "warning",
            );
            return;
          }
          const payload = forward.startsWith("/") ? forward : `/${forward}`;
          if (typeof pi.sendUserMessage === "function") {
            pi.sendUserMessage(payload, { expandPromptTemplates: false });
          } else {
            emitCommandOutput(ctx, `Send this prompt in chat: ${payload}`, "info");
          }
          return;
        }

        const snap = acpManager.getSnapshot();
        const lines = [
          "Antigravity ACP",
          `transport=${describeAntigravityTransport()}`,
          `serverAlive=${snap.alive}`,
          `agentVersion=${snap.agentVersion || "not-started"}`,
          `tier=${snap.tierName || "unknown"}`,
          `sessionId=${snap.sessionId || persistedAcpSessionId || "none"}`,
          `mode=${snap.mode}`,
          `autoApprove=${snap.autoApprove ? "enabled" : "disabled"}`,
          `piToolsBridged=${snap.piToolsBridged}`,
          `activeModel=${snap.modelId || "default"}${snap.thoughtLevel ? ` (${snap.thoughtLevel})` : ""}`,
          "",
          "Usage:",
          `  /antigravity.acp mode <${ACP_MODES.join("|")}>`,
          "  /antigravity.acp auto-approve <on|off>",
          "  /antigravity.acp commands",
          "  /antigravity.acp run /<command> [args]",
          "  /antigravity.acp reset",
          "  /antigravity.acp login",
        ];
        emitCommandOutput(ctx, lines.join("\n"), "info");
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        emitCommandOutput(ctx, `Antigravity ACP command failed: ${redactSecrets(msg)}`, "error");
      }
    },
  });

  pi.registerCommand("antigravity.usage", {
    description:
      "Show quota for every linked Antigravity account (paid buckets, family estimates for free tier)",
    handler: async (_args, ctx) => {
      const { formatMultiAccountUsage } = await loadUsage();
      await withMultiAccountUsage(ctx, formatMultiAccountUsage);
    },
  });

  pi.registerCommand("antigravity.models", {
    description: "List Antigravity runtime models + remaining pool fraction",
    handler: async (args, ctx) => {
      const all = /\ball\b/i.test(args || "");
      const { formatModelsList } = await loadUsage();
      await withUsage(ctx, (usage) => formatModelsList(usage, { all }));
    },
  });

  pi.registerCommand("antigravity.accounts", {
    description: "List, switch, or remove linked Antigravity Google accounts",
    handler: async (args, ctx) => {
      const command = args.trim();
      try {
        const auth = await loadAuth();
        if (command.startsWith("switch ")) {
          const account = await auth.activateAccount(command.slice("switch ".length));
          emitCommandOutput(
            ctx,
            `Active Antigravity account: ${account.email || account.accountId}`,
          );
          return;
        }
        if (command.startsWith("remove ")) {
          const remaining = await auth.removeAccount(command.slice("remove ".length));
          const next = remaining
            ? ` Active account is now ${remaining.email || remaining.accountId}.`
            : "";
          emitCommandOutput(ctx, `Antigravity account removed.${next}`);
          return;
        }
        const accounts = auth.listAccounts();
        if (accounts.length === 0) {
          emitCommandOutput(
            ctx,
            "No linked Antigravity accounts. Run /login antigravity to add one.",
            "warning",
          );
          return;
        }
        const lines = accounts.map(
          (account, index) =>
            `${account.active ? "* " : "  "}${index + 1}. ${account.email || account.accountId}`,
        );
        emitCommandOutput(
          ctx,
          `${lines.join("\n")}\nUse /antigravity.accounts switch <index|email> or /antigravity.accounts remove <index|email>.`,
        );
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        emitCommandOutput(ctx, `Antigravity models failed: ${redactSecrets(msg)}`, "warning");
      }
    },
  });

  pi.registerCommand("antigravity.credits", {
    description: "Check or toggle `useG1Credits` in official `agy` CLI settings",
    handler: async (args, ctx) => {
      const mode = (args || "").trim().toLowerCase();
      try {
        if (mode === "on" || mode === "enable" || mode === "true" || mode === "1") {
          const { setCreditsEnabled } = await loadCredits();
          setCreditsEnabled(true);
          emitCommandOutput(
            ctx,
            "Antigravity AI credit overages (`useG1Credits`): ENABLED in official `agy` settings.",
            "info",
          );
          return;
        }
        if (mode === "off" || mode === "disable" || mode === "false" || mode === "0") {
          const { setCreditsEnabled } = await loadCredits();
          setCreditsEnabled(false);
          emitCommandOutput(
            ctx,
            "Antigravity AI credit overages (`useG1Credits`): DISABLED in official `agy` settings.",
            "info",
          );
          return;
        }

        const { getCreditsStatus } = await loadCredits();
        const usage = await loadUsage();
        const apiKey = await usage.resolveApiKeyFromContext(ctx);
        const status = getCreditsStatus();

        let creditsInfo: Awaited<ReturnType<typeof fetchRemainingCredits>> | undefined;
        if (apiKey) {
          try {
            creditsInfo = await usage.fetchRemainingCredits(apiKey);
          } catch {
            // best effort
          }
        }

        const lines: string[] = [];
        if (creditsInfo?.planLabel) {
          lines.push(creditsInfo.planLabel);
        }

        if (creditsInfo?.availableCredits && creditsInfo.availableCredits.length > 0) {
          for (const c of creditsInfo.availableCredits) {
            const amt = c.creditAmount !== undefined ? c.creditAmount.toLocaleString() : "0";
            const typ = c.creditType || "GOOGLE_ONE_AI";
            lines.push(`Remaining AI Credits: ${amt} (${typ})`);
          }
        } else {
          lines.push("Remaining AI Credits: 0 (or not reported by subscription)");
        }

        lines.push(`AI Credit Overages: ${status.enabled ? "ENABLED" : "DISABLED"}`);
        lines.push("");
        lines.push("Usage:");
        lines.push("  /antigravity.credits on   - Enable AI credits overage on quota exhaustion");
        lines.push("  /antigravity.credits off  - Disable AI credits overage");

        emitCommandOutput(ctx, lines.join("\n"), "info");
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        emitCommandOutput(ctx, `Failed to update agy credit settings: ${msg}`, "error");
      }
    },
  });

  pi.registerCommand("antigravity.refresh", {
    description: "Force refresh Antigravity models from the official `agy` CLI",
    handler: async (_args, ctx) => {
      const usage = await loadUsage();
      const apiKey = await usage.resolveApiKeyFromContext(ctx);
      if (!apiKey) {
        emitCommandOutput(
          ctx,
          "No Antigravity credentials. Run /login antigravity first.",
          "warning",
        );
        return;
      }
      if (ctx.hasUI) ctx.ui.notify("Refreshing Antigravity models…", "info");
      try {
        if (typeof ctx.modelRegistry?.refresh === "function") {
          const result = await ctx.modelRegistry.refresh({
            force: true,
            providers: [PROVIDER_ID],
          });
          if (result?.errors?.has(PROVIDER_ID)) {
            throw result.errors.get(PROVIDER_ID)!;
          }
        } else {
          const models = await loadModels();
          const discovered = await models.discoverAntigravityModels(apiKey);
          const next = models.resolvedCatalog(discovered, getCurrentAntigravityCatalog());
          if (discovered.models.length > 0) {
            // Same single projection as refreshAntigravityModels — never apply a
            // raw discovered catalog (it would resurrect retired models and
            // open the retired-gate for the next turn). Fresh ONLINE pass:
            // backend routing wins over the bootstrap.
            models.applyAntigravityCatalog(
              models.applyLineupProjection(next.models, next.routing, { trustSourceRouting: true }),
            );
          }
        }
        const catalog = getCurrentAntigravityCatalog();
        const count = catalog.models.length;
        const sample = catalog.models
          .slice(0, 4)
          .map((m) => m.name || m.id)
          .join(", ");
        emitCommandOutput(
          ctx,
          `Antigravity models refreshed (${count} available: ${sample}${count > 4 ? ", …" : ""})`,
          "info",
        );
      } catch (error) {
        const { redactSecrets } = await loadSecurity();
        const msg = error instanceof Error ? error.message : String(error);
        emitCommandOutput(ctx, `Antigravity model refresh failed: ${redactSecrets(msg)}`, "error");
      }
    },
  });

  pi.registerCommand("antigravity.doctor", {
    description: "Show sanitized Antigravity provider diagnostics",
    handler: async (_args, ctx) => {
      const [diagnostics, auth, credits, enterprise, security] = await Promise.all([
        loadDiagnostics(),
        loadAuth(),
        loadCredits(),
        loadEnterprise(),
        loadSecurity(),
      ]);
      const d = diagnostics.getLastDiagnostics();
      const accounts = auth.listAccounts();
      const active = accounts.find((account) => account.active);
      const activeLabel = active
        ? security.maskEmail(active.email) ||
          (active.accountId.includes("@") ? security.maskEmail(active.accountId) : active.accountId)
        : "none";
      const lines = [
        `provider=${PROVIDER_ID}`,
        `lastResolvedRuntimeModel=${d.resolvedRuntimeModel || "none"}`,
        `availableModels=${d.availableModels || "none"}`,
        `matchedModel=${d.matchedModelDebug || "none"}`,
        `lastEndpoint=${d.endpoint || "none"}`,
        `lastStatus=${d.status ?? "none"}`,
        `lastProjectId=${d.projectId || "none"}`,
        `linkedAccounts=${accounts.length || "none"}`,
        `activeAccount=${activeLabel || "none"}`,
        `aiCreditOverages=${credits.isCreditsEnabled() ? "enabled" : "disabled"}`,
        `routing=${enterprise.describeEnterpriseRouting()}`,
        ...(d.latencyMs !== undefined ? [`lastLatencyMs=${d.latencyMs}`] : []),
        `toolSchemaWarnings=${d.toolSchemaWarnings || "none"}`,
        ...(d.fetchTrace ? [`lastFetch=${d.fetchTrace}`] : []),
        `lastError=${d.error ? security.redactSecrets(d.error) : "none"}`,
        "transport=native-streamSimple",
        "runtimeCli=not-used",
        "commands=/antigravity.usage /antigravity.models /antigravity.accounts /antigravity.credits /antigravity.refresh /antigravity.doctor /antigravity.image /antigravity.search /antigravity.fetch",
      ];
      emitCommandOutput(ctx, `Antigravity doctor\n${lines.join("\n")}`);
    },
  });

  pi.registerCommand("antigravity.image", {
    description:
      "Generate an image via official `agy acp` (usage: /antigravity.image [--ratio 16:9] [--path file.png] <prompt>)",
    handler: async (args, ctx) => {
      const [imageTools, security] = await Promise.all([loadImageTools(), loadSecurity()]);
      const parsed = imageTools.parseImageCommandArgs(args || "");
      if (!parsed.prompt) {
        emitCommandOutput(
          ctx,
          "Usage: /antigravity.image [--ratio 16:9] [--path file.png] <prompt>",
          "warning",
        );
        return;
      }
      try {
        const usage = await loadUsage();
        const apiKey = await usage.resolveApiKeyFromContext(ctx);
        if (!apiKey) {
          emitCommandOutput(
            ctx,
            "No Antigravity credentials. Run /login antigravity first.",
            "warning",
          );
          return;
        }
        if (ctx.hasUI) ctx.ui.notify("Generating Antigravity image…", "info");
        const result = await imageTools.generateAntigravityImage({
          apiKey,
          cwd: ctx.cwd,
          prompt: parsed.prompt,
          cwd: ctx.cwd,
          aspectRatio: parsed.aspectRatio,
          path: parsed.path,
        });
        emitCommandOutput(ctx, `Saved image to ${result.savedPath}`);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        emitCommandOutput(
          ctx,
          `Antigravity image failed: ${security.redactSecrets(msg)}`,
          "warning",
        );
      }
    },
  });

  pi.registerCommand("antigravity.search", {
    description:
      "Search the web via official `agy acp` (usage: /antigravity.search [--thinking] [--url <url>] <query>)",
    handler: async (args, ctx) => {
      const [search, security] = await Promise.all([loadSearch(), loadSecurity()]);
      const parsed = search.parseSearchCommandArgs(args || "");
      if (!parsed.query) {
        emitCommandOutput(
          ctx,
          "Usage: /antigravity.search [--thinking] [--url <url>] <query>",
          "warning",
        );
        return;
      }
      try {
        const usage = await loadUsage();
        const apiKey = await usage.resolveApiKeyFromContext(ctx);
        if (!apiKey) {
          emitCommandOutput(
            ctx,
            "No Antigravity credentials. Run /login antigravity first.",
            "warning",
          );
          return;
        }
        if (ctx.hasUI) ctx.ui.notify("Searching Google via Antigravity Grounding…", "info");
        const result = await search.executeAntigravitySearch({
          apiKey,
          query: parsed.query,
          urls: parsed.urls,
          thinking: parsed.thinking,
          cwd: ctx.cwd,
        });
        emitCommandOutput(ctx, result);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        emitCommandOutput(
          ctx,
          `Antigravity search failed: ${security.redactSecrets(msg)}`,
          "warning",
        );
      }
    },
  });

  pi.registerCommand("antigravity.fetch", {
    description: "Read a public web page as Markdown (usage: /antigravity.fetch [--raw] <url>)",
    handler: async (args, ctx) => {
      const [webFetch, security] = await Promise.all([loadWebFetch(), loadSecurity()]);
      const parsed = webFetch.parseFetchCommandArgs(args || "");
      if (!parsed.url) {
        emitCommandOutput(ctx, "Usage: /antigravity.fetch [--raw] <url>", "warning");
        return;
      }
      try {
        const url = webFetch.validateFetchTarget(parsed.url);
        const usage = await loadUsage();
        const apiKey = await usage.resolveApiKeyFromContext(ctx);
        if (!apiKey) {
          emitCommandOutput(
            ctx,
            "No Antigravity credentials. Run /login antigravity first.",
            "warning",
          );
          return;
        }
        if (ctx.hasUI) ctx.ui.notify("Reading page via Antigravity…", "info");
        const result = await webFetch.executeAntigravityWebFetch({
          apiKey,
          url,
          raw: parsed.raw,
        });
        const whole = result.content;
        let footer = "";
        let saved: SavedPage | undefined;
        if (webFetch.formatWebFetchHeader(result).length + whole.length > (result.maxChars ?? 0)) {
          // Raw output is the crawled source itself; converted output keeps its provenance.
          saved = parsed.raw
            ? await webFetch.savePage(whole, webFetch.looksLikeHtml(whole) ? "html" : "txt")
            : await webFetch.savePage(webFetch.formatWebFetchHeader(result) + whole, "md");
          footer = webFetch.savedPageNote(saved, whole.length, "Open it to read the rest.");
        }
        try {
          emitCommandOutput(ctx, webFetch.formatWebFetchResult(result, footer));
        } catch (error) {
          if (saved) await webFetch.discardSavedPage(saved);
          throw error;
        }
      } catch (caught) {
        const error = await webFetch.withSavedCopy(caught);
        const msg = error instanceof Error ? error.message : String(error);
        const guidance = msg.replace(
          "Do not retry this URL with read_url_content. If permitted, use an available download tool or terminal to download it directly, then read the local file with a PDF reader.",
          "If you have permission, download the URL directly and open the local file with a PDF reader.",
        );
        emitCommandOutput(ctx, security.redactSecrets(guidance), "warning");
      }
    },
  });

  pi.registerCommand("antigravity.doctor", {
    description: "Show sanitized Antigravity ACP provider diagnostics",
    handler: async (_args, ctx) => {
      const d = getLastDiagnostics();
      const acpSnap = acpManager.getSnapshot();
      const credits = getAgyCreditsStatus();
      const lines = [
        `provider=${PROVIDER_ID}`,
        `transport=${describeAntigravityTransport()}`,
        `runtimeCli=${acpSnap.binaryPath || "agy"}`,
        `acpServerAlive=${acpSnap.alive}`,
        `acpAgentVersion=${acpSnap.agentVersion || "not-started"}`,
        `acpSessionId=${acpSnap.sessionId || persistedAcpSessionId || "none"}`,
        `acpMode=${acpSnap.mode}`,
        `acpAutoApprove=${acpSnap.autoApprove ? "enabled" : "disabled"}`,
        `piToolsBridged=${acpSnap.piToolsBridged}`,
        `aiCreditOverages=${credits.enabled ? "enabled" : "disabled"}`,
        ...(acpSnap.tierName ? [`acpTier=${acpSnap.tierName}`] : []),
        `lastResolvedRuntimeModel=${d.resolvedRuntimeModel || "none"}`,
        `lastEndpoint=${d.endpoint || "none"}`,
        `lastStatus=${d.status ?? "none"}`,
        ...(d.latencyMs !== undefined ? [`lastLatencyMs=${d.latencyMs}`] : []),
        `lastError=${d.error ? redactSecrets(d.error) : "none"}`,
        "commands=/antigravity.acp /antigravity.usage /antigravity.models /antigravity.credits /antigravity.refresh /antigravity.doctor /antigravity.image /antigravity.search /antigravity.fetch",
      ];
      emitCommandOutput(ctx, `Antigravity doctor\n${lines.join("\n")}`);
    },
  });
}
