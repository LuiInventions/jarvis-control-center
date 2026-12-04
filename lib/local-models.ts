/**
 * Local coding models the app can pull through Ollama.
 *
 * Browser-safe: the setup screen, Settings, and the Jarvis tab import this list.
 * Every model lists "tools" on ollama.com, because OpenCode and Jarvis both work
 * through tool calls. Licenses were checked on 2026-12-04 (all permissive).
 *
 * After a pull the app creates `<RUNTIME_PREFIX><tag>` with a larger context
 * window. Ollama's default window is too small for agent tool calls, and its
 * OpenAI-compatible endpoint has no per-request context setting.
 */

export type LocalModelTier = "tiny" | "small" | "medium" | "large";

export interface LocalModelDef {
  /** Tag pulled from the Ollama registry. */
  tag: string;
  label: string;
  tier: LocalModelTier;
  /** Download size in GB, as listed on ollama.com. */
  sizeGb: number;
  /** Context window baked into the runtime model. */
  numCtx: number;
  /** One line about the hardware it needs. */
  hint: string;
  /** SPDX id of the weights. */
  license: string;
}

export const LOCAL_MODELS: LocalModelDef[] = [
  {
    tag: "qwen3.5:4b-q4_K_M",
    label: "Qwen 3.5 4B",
    tier: "tiny",
    sizeGb: 3.3,
    numCtx: 32768,
    hint: "Smallest. Runs without a graphics card on 8 GB RAM, slowly.",
    license: "Apache-2.0",
  },
  {
    tag: "ornith:9b",
    label: "Ornith 9B",
    tier: "small",
    sizeGb: 5.6,
    numCtx: 32768,
    hint: "8 GB VRAM or 16 GB RAM.",
    license: "MIT",
  },
  {
    tag: "qwen3-coder:30b",
    label: "Qwen3 Coder 30B",
    tier: "medium",
    sizeGb: 19,
    numCtx: 65536,
    hint: "16 GB VRAM or 32 GB RAM.",
    license: "Apache-2.0",
  },
  {
    tag: "flint-1.1:latest",
    label: "Flint 1.1 40B",
    tier: "large",
    sizeGb: 24,
    numCtx: 65536,
    hint: "24 GB VRAM or 64 GB RAM.",
    license: "Apache-2.0",
  },
];

export const TIER_LABEL: Record<LocalModelTier, string> = {
  tiny: "Tiny",
  small: "Small",
  medium: "Medium",
  large: "Large",
};

const RUNTIME_PREFIX = "jcc-";

/** Settings value for a local model: `local:<tag>`. */
export const LOCAL_PREFIX = "local:";

export function getLocalModel(tag: string): LocalModelDef | undefined {
  return LOCAL_MODELS.find((m) => m.tag === tag);
}

/** Name of the model the app creates in Ollama (base tag + larger context). */
export function runtimeName(tag: string): string {
  return `${RUNTIME_PREFIX}${tag}`;
}

/** The tag behind a `local:<tag>` settings value, or null for anything else. */
export function localTagOf(value: string | undefined | null): string | null {
  const v = (value ?? "").trim();
  if (!v.startsWith(LOCAL_PREFIX)) return null;
  const tag = v.slice(LOCAL_PREFIX.length);
  return getLocalModel(tag) ? tag : null;
}

export function localValue(tag: string): string {
  return `${LOCAL_PREFIX}${tag}`;
}

/**
 * OpenCode model reference for a settings value. Local models go through the
 * `ollama` provider OpenCode discovers on 127.0.0.1:11434. Anything else is
 * already `provider/model`.
 */
export function opencodeModelRef(value: string | undefined | null): string | null {
  const tag = localTagOf(value);
  if (tag) return `ollama/${runtimeName(tag)}`;
  const v = (value ?? "").trim();
  return /^[\w.-]+\/.+$/.test(v) ? v : null;
}
