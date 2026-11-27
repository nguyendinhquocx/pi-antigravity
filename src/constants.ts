// Zero-dependency constants needed synchronously at extension start.
// Registration (registerCompatApiProvider + pi.registerProvider) must stay
// sync for Print/RPC --model resolution (issue #93), so nothing in this file
// may import a runtime module — only literal values and static lists.

export const PROVIDER_ID = "antigravity";
export const PROVIDER_NAME = "Antigravity";

export const ANTIGRAVITY_API = "antigravity-api" as const;
export type AntigravityApi = typeof ANTIGRAVITY_API;

export const ANTIGRAVITY_IMAGE_API = "antigravity-images";

export const DEFAULT_ENDPOINT = "https://daily-cloudcode-pa.googleapis.com";

export const DEFAULT_IMAGE_MODEL = "gemini-3.1-flash-image";

export const IMAGE_ASPECT_RATIOS = [
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
] as const;

export type ImageAspectRatio = (typeof IMAGE_ASPECT_RATIOS)[number];

export const ANTIGRAVITY_IMAGE_MODELS = [
  {
    type: "image" as const,
    id: DEFAULT_IMAGE_MODEL,
    name: "Gemini 3.1 Flash Image (Antigravity)",
    api: ANTIGRAVITY_IMAGE_API,
    input: ["text", "image"] as ("text" | "image")[],
    output: ["text", "image"] as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
];

/** Env override lookup shared by the lazy graph; moved here so start-time
 * modules (auth/api-key) do not pull the full utils/models chain. */
export function antigravityEnv(name: string): string | undefined {
  return process.env[`ANTIGRAVITY_${name}`] || process.env[`NOAGY_${name}`];
}
