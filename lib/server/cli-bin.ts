import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCodeCli, type CodeCliId } from "../code-clis";

/**
 * PATH lookup for a coding CLI. Server-only: the client bundle must not import
 * `node:child_process` (the launcher imports the pure option lists).
 */

const binCache = new Map<string, string | null>();

/** Absolute path of `bin`, or null when it is not on PATH. Cached per process. */
export function resolveCliBin(bin: string): string | null {
  if (binCache.has(bin)) return binCache.get(bin) ?? null;
  const cmd = process.platform === "win32" ? "where" : "which";
  let found: string | null = null;
  try {
    const out = execFileSync(cmd, [bin], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 4000,
    });
    found = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? null;
  } catch {
    found = null;
  }
  binCache.set(bin, found);
  return found;
}

/** Drop a cached lookup, e.g. right after the app installed that binary. */
export function forgetCliBin(bin: string): void {
  binCache.delete(bin);
}

/** Folder for tools the app installs itself. Survives app updates. */
export function managedToolsDir(): string {
  const base = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), "AppData", "Local");
  return path.join(base, "Jarvis Control Center", "tools");
}

/** Where the app puts the OpenCode binary it downloads. */
export function managedOpencodePath(): string {
  return path.join(managedToolsDir(), "opencode", process.platform === "win32" ? "opencode.exe" : "opencode");
}

/** The app's own OpenCode first, then one on PATH. */
export function resolveOpencodeBin(): string | null {
  const own = managedOpencodePath();
  if (existsSync(own)) return own;
  return resolveCliBin("opencode");
}

/** Ollama on PATH, or where its per-user installer puts it. */
export function resolveOllamaBin(): string | null {
  const onPath = resolveCliBin("ollama");
  if (onPath) return onPath;
  const local = process.env.LOCALAPPDATA?.trim();
  if (local) {
    const installed = path.join(local, "Programs", "Ollama", "ollama.exe");
    if (existsSync(installed)) return installed;
  }
  return null;
}

/** True when the CLI executable is on PATH (or, for OpenCode, installed by the app). */
export function codeCliInstalled(id: CodeCliId): boolean {
  if (id === "opencode") return resolveOpencodeBin() !== null;
  return resolveCliBin(getCodeCli(id).bin) !== null;
}
