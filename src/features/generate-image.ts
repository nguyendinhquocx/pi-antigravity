/**
 * Optional model-facing image generation tool routed strictly through official `agy acp`.
 * Disable this extension resource in `pi config` (or set ANTIGRAVITY_NO_IMAGE_TOOL=1)
 * to keep `/antigravity.image` without registering `generate_image`.
 */
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { DEFAULT_IMAGE_MODEL, IMAGE_ASPECT_RATIOS } from "../constants.js";
import { extraToolExposure, isExtraToolEnabled } from "../utils/util.js";
import type * as imageToolsModule from "../image/index.js";
import type * as piCodingAgentModule from "@earendil-works/pi-coding-agent";

// Cache the lazy module per process (jiti moduleCache:false would re-execute
// the image graph + host SDK re-entry on every call otherwise).
let modulesPromise: Promise<[typeof imageToolsModule, typeof piCodingAgentModule]> | undefined;
// NOTE: this cache is per extension entry — the command world (src/index.ts)
// and this tool world load the same specifiers through separate jiti instances
// (moduleCache:false). Any module-scope cache added inside these graphs must
// go through runtime-state.ts sharedState, or the two worlds will drift.
function loadModules() {
  modulesPromise ??= Promise.all([
    import("../image/index.js"),
    import("@earendil-works/pi-coding-agent"),
  ]).catch((error) => {
    modulesPromise = undefined; // transient import failures stay retryable
    throw error;
  });
  return modulesPromise;
}

export default function (pi: ExtensionAPI): void {
  if (!isExtraToolEnabled("IMAGE")) return;
  pi.registerTool({
    ...extraToolExposure(),
    name: "generate_image",
    label: "Generate image",
    description:
      "Generate an image via official Antigravity ACP (`agy acp`), optionally guided by project-relative reference images. Saves under .pi/generated-images/ unless path is set.",
    promptSnippet: "Generate images via official Antigravity ACP",
    promptGuidelines: [
      "Use generate_image when the user asks to create, draw, or generate an image.",
    ],
    parameters: Type.Object({
      prompt: Type.String({ description: "Image description." }),
      aspectRatio: Type.Optional(
        Type.Unsafe<(typeof IMAGE_ASPECT_RATIOS)[number]>({
          type: "string",
          enum: [...IMAGE_ASPECT_RATIOS],
        }),
      ),
      referenceImages: Type.Optional(
        Type.Array(
          Type.String({
            description: "Project-relative reference image path (PNG, JPEG, WebP, or GIF).",
          }),
          { description: "Optional reference images to guide generation." },
        ),
      ),
      path: Type.Optional(
        Type.String({
          description: "Project-relative file or directory to save the image.",
        }),
      ),
    }),
    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const apiKey = await ctx.modelRegistry.getApiKeyForProvider("antigravity");
      if (!apiKey) {
        throw new Error("No Antigravity credentials. Run /login antigravity first.");
      }
      // Image SDK graph loads on first call, not at extension start.
      const [{ generateAntigravityImage }, piCodingAgent] = await loadModules();
      const { detectSupportedImageMimeTypeFromFile } = piCodingAgent;
      const inputImages = [];
      const MAX_REFERENCE_IMAGES = 4;
      const MAX_REFERENCE_BYTES = 10 * 1024 * 1024;
      if (params.referenceImages && params.referenceImages.length > MAX_REFERENCE_IMAGES) {
        throw new Error(`At most ${MAX_REFERENCE_IMAGES} reference images are allowed.`);
      }
      if (params.referenceImages?.length) {
        const root = await realpath(ctx.cwd);
        for (const imagePath of params.referenceImages) {
          const target = await realpath(resolve(root, imagePath));
          const rel = relative(root, target);
          if (
            isAbsolute(imagePath) ||
            !rel ||
            rel === ".." ||
            rel.startsWith(`..${sep}`) ||
            isAbsolute(rel)
          ) {
            throw new Error(
              "Reference image paths must be project-relative and inside the working directory.",
            );
          }
          const mimeType = await detectSupportedImageMimeTypeFromFile(target);
          if (
            !mimeType ||
            !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mimeType)
          ) {
            throw new Error(
              `Unsupported reference image: ${imagePath}. Use PNG, JPEG, WebP, or GIF.`,
            );
          }
          const data = await readFile(target, { signal });
          if (data.byteLength > MAX_REFERENCE_BYTES) {
            throw new Error(
              `Reference image is too large: ${imagePath}. Each reference must be at most 10 MB.`,
            );
          }
          inputImages.push({ data: data.toString("base64"), mimeType });
        }
      }
      onUpdate?.({ content: [{ type: "text", text: "Generating image…" }], details: {} });
      const result = await generateAntigravityImage({
        apiKey,
        cwd: ctx.cwd,
        prompt: params.prompt,
        aspectRatio: params.aspectRatio,
        model: params.model,
        path: params.path,
        inputImages,
        signal,
      });
      try {
        const result = await generateAcpImage({
          prompt: params.prompt,
          cwd: ctx.cwd,
          aspectRatio: params.aspectRatio,
          path: params.path,
          referenceImages: params.referenceImages,
          signal,
          onStatus: (status) => {
            onUpdate?.({
              content: [{ type: "text", text: `Antigravity ACP image: ${status}` }],
              details: {},
            });
          },
        });
        return {
          content: [
            { type: "text", text: `Saved generated image to ${result.savedPath}` },
            { type: "image", data: result.dataBase64, mimeType: result.mimeType },
          ],
          details: { savedPath: result.savedPath, mimeType: result.mimeType },
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new Error(redactSecrets(msg), { cause: error });
      }
    },
  });
}
