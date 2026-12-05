import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCodeCli, type CodeCliId } from "../code-clis";
import { CLI_PACKAGES } from "./cli-packages";

/**
 * PATH lookup for a coding CLI. Server-only: the client bundle must not import
 * `node:child_process` (the launcher imports the pure option lists).
 */

const binCache = new Map<string, { path: string | null; checked: number }>();

const WINDOWS_NPM_BINARIES: Record<string, (arch: string) => string[]> = {
  claude: (arch) => [
    `@anthropic-ai/claude-code/node_modules/@anthropic-ai/claude-code-win32-${arch}/claude.exe`,
    `@anthropic-ai/claude-code-win32-${arch}/claude.exe`,
    "@anthropic-ai/claude-code/bin/claude.exe",
  ],
  codex: (arch) => {
    const target = arch === "arm64" ? "aarch64" : "x86_64";
    return [
      `@openai/codex/node_modules/@openai/codex-win32-${arch}/vendor/${target}-pc-windows-msvc/bin/codex.exe`,
      `@openai/codex-win32-${arch}/vendor/${target}-pc-windows-msvc/bin/codex.exe`,
      `@openai/codex/vendor/${target}-pc-windows-msvc/codex/codex.exe`,
    ];
  },
  opencode: (arch) => [
    `@opencode/cli/node_modules/@opencode/cli-windows-${arch}/bin/opencode.exe`,
    `@opencode/cli-windows-${arch}/bin/opencode.exe`,
    `opencode-ai/node_modules/opencode-windows-${arch}/bin/opencode.exe`,
    `opencode-windows-${arch}/bin/opencode.exe`,
  ],
};

/** ConPTY starts PE executables directly. npm shell shims are not executables. */
export function windowsCliExecutable(bin: string, candidates: string[]): string | null {
  for (const candidate of candidates) {
    const ext = path.win32.extname(candidate).toLowerCase();
    if (ext === ".exe" && existsSync(candidate)) return candidate;
    if (ext !== ".cmd" && ext !== "") continue;
    const npm = WINDOWS_NPM_BINARIES[bin];
    if (!npm) continue;
    const found = npm(process.arch)
      .map((relative) => path.win32.join(path.win32.dirname(candidate), "node_modules", relative))
      .find(existsSync);
    if (found) return found;
  }
  return null;
}

/** Absolute path of `bin`, or null when it is not on PATH. Cached per process. */
export function resolveCliBin(bin: string): string | null {
  const cached = binCache.get(bin);
  if (cached?.path && existsSync(cached.path)) return cached.path;
  if (cached && !cached.path && Date.now() - cached.checked < 10_000) return null;
  const windows = process.platform === "win32";
  const cmd = windows ? "where.exe" : "which";
  let found: string | null = null;
  try {
    const out = execFileSync(cmd, [windows ? `$PATH:${bin}` : bin], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 4000,
    });
    const matches = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    found = windows ? windowsCliExecutable(bin, matches) : matches[0] ?? null;
  } catch {
    found = null;
  }
  binCache.set(bin, { path: found, checked: Date.now() });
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

export function managedCodeCliDir(id: CodeCliId): string {
  return path.join(managedToolsDir(), "code-clis", id);
}

/** Downloads from the welcome screen stay outside the app across updates. */
export function resolveCodeCliBin(id: CodeCliId): string | null {
  const bin = getCodeCli(id).bin;
  if (process.platform === "win32") {
    const root = managedCodeCliDir(id);
    try {
      const version = readFileSync(path.join(root, "current.txt"), "utf8").trim();
      if (/^install-[a-zA-Z0-9]+$/.test(version)) {
        const installed = path.join(root, version, CLI_PACKAGES[id].entry);
        if (existsSync(installed)) return installed;
      }
    } catch {
      // Source installs and older releases may have no managed CLI directory.
    }
  }
  if (id === "opencode" && existsSync(managedOpencodePath())) return managedOpencodePath();
  return resolveCliBin(bin);
}

export function resolveOpencodeBin(): string | null {
  return resolveCodeCliBin("opencode");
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
  return resolveCodeCliBin(id) !== null;
}
