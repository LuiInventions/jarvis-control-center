import { opencodeModelRef } from "../local-models";
import { readSecrets } from "../secrets";
import { readSettings } from "../settings";
import { readJson, writeJson } from "../store";
import { trustSystemCertificates } from "./system-ca";

/**
 * OpenCode's provider catalog and the environment each OpenCode session gets.
 *
 * OpenCode reads provider credentials from the environment variables listed in
 * the models.dev catalog (the same catalog it loads itself), so the Settings
 * list and the variable names come from there and stay complete.
 */

const CATALOG_URL = "https://models.dev/api.json";
const CACHE_FILE = "opencode-providers.json";
const MAX_AGE = 6 * 60 * 60 * 1000;

export interface ProviderModel {
  id: string;
  name: string;
}

export interface OpencodeProvider {
  id: string;
  name: string;
  /** Environment variables OpenCode reads for this provider. */
  env: string[];
  doc?: string;
  /** Models that can call tools. OpenCode is useless without them. */
  models: ProviderModel[];
}

interface Cached {
  at: number;
  providers: OpencodeProvider[];
}

const g = globalThis as unknown as { __jcc_providers?: Cached };

export async function opencodeProviders(): Promise<OpencodeProvider[]> {
  const mem = g.__jcc_providers;
  if (mem && Date.now() - mem.at < MAX_AGE) return mem.providers;
  try {
    trustSystemCertificates();
    const res = await fetch(CATALOG_URL, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(String(res.status));
    const providers = parseCatalog(await res.json());
    if (providers.length === 0) throw new Error("empty catalog");
    const cached = { at: Date.now(), providers };
    g.__jcc_providers = cached;
    writeJson(CACHE_FILE, cached);
    return providers;
  } catch {
    // Offline: the last catalog that loaded, however old.
    const disk = readJson<Cached | null>(CACHE_FILE, null);
    if (disk?.providers?.length) {
      g.__jcc_providers = disk;
      return disk.providers;
    }
    return [];
  }
}

export function parseCatalog(raw: unknown): OpencodeProvider[] {
  if (!raw || typeof raw !== "object") return [];
  const out: OpencodeProvider[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const p = value as {
      id?: string;
      name?: string;
      env?: unknown;
      doc?: string;
      models?: Record<string, { id?: string; name?: string; tool_call?: boolean }>;
    };
    const env = Array.isArray(p.env) ? p.env.filter((e): e is string => typeof e === "string" && /^[A-Z][A-Z0-9_]+$/.test(e)) : [];
    // Providers without credentials (a local server) are not configured here.
    if (env.length === 0) continue;
    const models = Object.entries(p.models ?? {})
      .filter(([, m]) => m && m.tool_call !== false)
      .map(([id, m]) => ({ id: m.id || id, name: m.name || id }))
      .sort((a, b) => a.name.localeCompare(b.name));
    out.push({ id: p.id || key, name: p.name || key, env, doc: p.doc, models });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** A provider counts as set up when any of its variables has a value. */
export function configuredProviderIds(providers: OpencodeProvider[], setNames: Set<string>): string[] {
  return providers.filter((p) => p.env.some((name) => setNames.has(name))).map((p) => p.id);
}

/**
 * Extra environment for one OpenCode session: the stored provider keys and an
 * inline config that pins the model from Settings. The user's own
 * ~/.config/opencode files are left alone; OpenCode merges this on top.
 */
export function opencodeSessionEnv(): Record<string, string> {
  const env: Record<string, string> = { ...(readSecrets().opencodeEnv as Record<string, string> | undefined) };
  const ref = opencodeModelRef(readSettings().opencodeModel);
  const config: Record<string, unknown> = { $schema: "https://opencode.ai/config.json" };
  if (ref) config.model = ref;
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify(config);
  return env;
}
