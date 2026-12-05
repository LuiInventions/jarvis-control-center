import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { getLocalModel, LOCAL_MODELS, runtimeName, type LocalModelDef } from "../local-models";
import { getCodeCli, spawnEnv, type CodeCliId } from "../code-clis";
import { codeCliInstalled, forgetCliBin, managedCodeCliDir, resolveOllamaBin, resolveOpencodeBin } from "./cli-bin";
import { CLI_PACKAGES } from "./cli-packages";
import { trustSystemCertificates } from "./system-ca";

/**
 * Ollama and OpenCode, installed and driven by the app.
 *
 * Both are fetched from their publishers at the moment the user asks for them
 * (Ollama's own installer from ollama.com, OpenCode's binary from npm) and are
 * never shipped inside this app's installer. Model weights come from the
 * Ollama registry through `ollama pull`.
 */

export const OLLAMA_URL = "http://127.0.0.1:11434";
const OLLAMA_SETUP_URL = "https://ollama.com/download/OllamaSetup.exe";

export type JobStatus = "running" | "done" | "error";

export interface InstallJob {
  /** `ollama`, `opencode`, or `model:<tag>`. */
  id: string;
  status: JobStatus;
  /** 0..1, or null while the size is unknown. */
  progress: number | null;
  detail: string;
  error?: string;
  finishedAt?: number;
}

// Route handlers and the custom server can load this module twice. One map.
const g = globalThis as unknown as {
  __jcc_jobs?: Map<string, InstallJob>;
  __jcc_ollama_install?: Promise<void> | null;
  /** Job that runs the Ollama installer and carries its progress. */
  __jcc_ollama_owner?: string;
  __jcc_ollama_start?: Promise<boolean> | null;
};
const jobs = (g.__jcc_jobs ??= new Map<string, InstallJob>());

function startJob(id: string, run: (job: InstallJob) => Promise<void>): InstallJob {
  const current = jobs.get(id);
  if (current?.status === "running") return current;
  const job: InstallJob = { id, status: "running", progress: null, detail: "Starting…" };
  jobs.set(id, job);
  run(job).then(
    () => {
      job.status = "done";
      job.progress = 1;
      job.detail = "Installed";
      job.finishedAt = Date.now();
    },
    (err: unknown) => {
      job.status = "error";
      job.error = err instanceof Error ? err.message : String(err);
      job.detail = "Failed";
      job.finishedAt = Date.now();
    },
  );
  return job;
}

/** Running jobs, plus finished ones from the last two minutes. */
export function listJobs(): InstallJob[] {
  const cutoff = Date.now() - 120_000;
  return [...jobs.values()].filter((j) => j.status === "running" || (j.finishedAt ?? 0) > cutoff);
}

/* ------------------------------------------------------------------ Ollama */

export async function ollamaUp(): Promise<boolean> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/version`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Start `ollama serve` when Ollama is installed but not answering. */
export function ensureOllama(): Promise<boolean> {
  g.__jcc_ollama_start ??= (async () => {
    if (await ollamaUp()) return true;
    // Never start ollama.exe while its installer is still writing files: the
    // running process locks them and the silent installer hangs.
    if (g.__jcc_ollama_install) return false;
    const bin = resolveOllamaBin();
    if (!bin) return false;
    try {
      spawn(bin, ["serve"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    } catch {
      return false;
    }
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      if (await ollamaUp()) return true;
    }
    return false;
  })().finally(() => {
    g.__jcc_ollama_start = null;
  });
  return g.__jcc_ollama_start;
}

/** Names Ollama has on disk, e.g. `jcc-ornith:9b`. Empty when it is not running. */
export async function ollamaModelNames(): Promise<Set<string>> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return new Set();
    const data = (await res.json()) as { models?: { name?: string; model?: string }[] };
    return new Set((data.models ?? []).flatMap((m) => [m.name, m.model].filter((v): v is string => Boolean(v))));
  } catch {
    return new Set();
  }
}

function installOllamaOnce(job: InstallJob): Promise<void> {
  if (!g.__jcc_ollama_install) g.__jcc_ollama_owner = job.id;
  g.__jcc_ollama_install ??= (async () => {
    if (process.platform !== "win32") {
      throw new Error("Install Ollama from ollama.com, then try again.");
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jcc-ollama-"));
    const setup = path.join(dir, "OllamaSetup.exe");
    try {
      job.detail = "Downloading Ollama";
      await download(OLLAMA_SETUP_URL, setup, (done, total) => {
        job.progress = total ? done / total : null;
        job.detail = `Downloading Ollama · ${gb(done)}${total ? ` of ${gb(total)}` : ""}`;
      });
      job.progress = null;
      job.detail = "Installing Ollama";
      // Inno Setup, per-user, no admin prompt.
      await run(setup, ["/VERYSILENT", "/NORESTART", "/SUPPRESSMSGBOXES", "/SP-"], 15 * 60_000);
      forgetCliBin("ollama");
      if (!resolveOllamaBin()) throw new Error("Ollama was installed, but ollama.exe was not found.");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  })().finally(() => {
    g.__jcc_ollama_install = null;
  });
  return g.__jcc_ollama_install;
}

export function startOllamaInstall(): InstallJob {
  return startJob("ollama", async (job) => {
    const pending = g.__jcc_ollama_install;
    if (pending) await mirrorJob(pending, job, g.__jcc_ollama_owner ?? "ollama");
    else if (!resolveOllamaBin()) await installOllamaOnce(job);
    job.detail = "Starting Ollama";
    if (!(await ensureOllama())) throw new Error("Ollama did not start.");
  });
}

/**
 * Pull one catalog model and create its runtime copy with a larger context.
 * Installs Ollama first when it is missing, so one click is enough.
 */
export function startModelInstall(tag: string): InstallJob {
  const model = getLocalModel(tag);
  if (!model) throw new Error(`Unknown model: ${tag}`);
  return startJob(`model:${tag}`, async (job) => {
    const pending = g.__jcc_ollama_install;
    if (pending) await mirrorJob(pending, job, g.__jcc_ollama_owner ?? "ollama");
    else if (!resolveOllamaBin()) await installOllamaOnce(job);
    job.progress = null;
    job.detail = "Starting Ollama";
    if (!(await ensureOllama())) throw new Error("Ollama did not start.");
    await pull(model, job);
    job.progress = null;
    job.detail = "Preparing model";
    await createRuntime(model);
  });
}

async function pull(model: LocalModelDef, job: InstallJob): Promise<void> {
  const res = await fetch(`${OLLAMA_URL}/api/pull`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: model.tag, stream: true }),
  });
  if (!res.ok || !res.body) throw new Error(`Ollama refused the download (${res.status}).`);
  const layers = new Map<string, { total: number; completed: number }>();
  await readNdjson(res.body, (line: { status?: string; digest?: string; total?: number; completed?: number; error?: string }) => {
    if (line.error) throw new Error(line.error);
    if (line.digest && line.total) {
      layers.set(line.digest, { total: line.total, completed: line.completed ?? 0 });
    }
    let total = 0;
    let done = 0;
    for (const layer of layers.values()) {
      total += layer.total;
      done += layer.completed;
    }
    job.progress = total ? done / total : null;
    job.detail = total ? `Downloading · ${gb(done)} of ${gb(total)}` : capitalize(line.status ?? "Downloading");
  });
}

async function createRuntime(model: LocalModelDef): Promise<void> {
  const res = await fetch(`${OLLAMA_URL}/api/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: runtimeName(model.tag),
      from: model.tag,
      parameters: { num_ctx: model.numCtx },
      stream: false,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Could not prepare the model: ${text || res.status}`);
  }
}

/* ---------------------------------------------------------------- OpenCode */

export function startOpencodeInstall(): InstallJob {
  return startCodeCliInstall("opencode");
}

/** Activate only the CLI the user requested once its executable has been checked. */
export function startCodeCliInstall(id: CodeCliId): InstallJob {
  return startJob(id, async (job) => {
    if (codeCliInstalled(id)) return;
    if (process.platform !== "win32" || process.arch !== "x64") {
      throw new Error("In-app CLI downloads require the Windows x64 build.");
    }
    const label = getCodeCli(id).label;
    const { entry, extract, artifacts } = CLI_PACKAGES[id];
    const root = managedCodeCliDir(id);
    await fs.promises.mkdir(root, { recursive: true });
    const dir = await fs.promises.mkdtemp(path.join(root, "install-"));
    let active = false;
    try {
      for (const artifact of artifacts) {
        job.detail = "Downloading " + label;
        const file = path.join(dir, artifact.name);
        const checksum = await download(artifact.url, file, (done, total) => {
          job.progress = total ? done / total : null;
        });
        if (checksum !== artifact.sha256) throw new Error(label + " failed SHA-256 verification.");
        if (extract) {
          const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
          job.detail = "Unpacking " + label;
          await run(tar, ["-xzf", file, "-C", dir, extract], 3 * 60_000);
          await fs.promises.unlink(file);
        }
      }
      job.detail = "Checking " + label;
      job.progress = null;
      const env = spawnEnv(id);
      const profile = path.join(dir, "version-check");
      if (id === "opencode") {
        for (const folder of ["DATA", "CONFIG", "CACHE", "STATE"]) {
          env["XDG_" + folder + "_HOME"] = path.join(profile, folder.toLowerCase());
        }
      }
      await run(path.join(dir, entry), ["--version"], 30_000, env);
      await fs.promises.rm(profile, { recursive: true, force: true });
      const pointer = path.join(root, path.basename(dir) + ".txt");
      await fs.promises.writeFile(pointer, path.basename(dir));
      await fs.promises.rename(pointer, path.join(root, "current.txt"));
      active = true;
    } finally {
      if (!active) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

/** The explicit install action in the local-models settings. */
export function ensureOpencodeStack(): void {
  if (process.platform !== "win32") return;
  if (!resolveOpencodeBin()) startOpencodeInstall();
  if (!resolveOllamaBin()) startOllamaInstall();
}

/* ------------------------------------------------------------------ Status */

export interface LocalAiStatus {
  ollama: { installed: boolean; running: boolean };
  opencode: { installed: boolean };
  models: (LocalModelDef & { installed: boolean })[];
  jobs: InstallJob[];
}

export async function localAiStatus(): Promise<LocalAiStatus> {
  // ollama.exe appears on disk before its installer finishes; that is not installed yet.
  const installed = resolveOllamaBin() !== null && !g.__jcc_ollama_install;
  let running = await ollamaUp();
  // Installed but stopped (e.g. after a reboot without the tray app): start it
  // so the installed models can be listed.
  if (installed && !running) running = await ensureOllama();
  const names = running ? await ollamaModelNames() : new Set<string>();
  return {
    ollama: { installed, running },
    opencode: { installed: resolveOpencodeBin() !== null },
    models: LOCAL_MODELS.map((m) => ({ ...m, installed: names.has(runtimeName(m.tag)) })),
    jobs: listJobs(),
  };
}

/* ----------------------------------------------------------------- helpers */

/** Show another job's progress (e.g. the Ollama install) on `job` until `work` settles. */
async function mirrorJob(work: Promise<void>, job: InstallJob, sourceId: string): Promise<void> {
  const copy = () => {
    const src = jobs.get(sourceId);
    if (src) {
      job.progress = src.progress;
      job.detail = src.detail;
    }
  };
  copy();
  const timer = setInterval(copy, 500);
  try {
    await work;
  } finally {
    clearInterval(timer);
  }
}

async function download(url: string, dest: string, onProgress: (done: number, total: number) => void) {
  trustSystemCertificates();
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok || !res.body || new URL(res.url).protocol !== "https:") {
    throw new Error("Download failed (" + res.status + ").");
  }
  const total = Number(res.headers.get("content-length")) || 0;
  const hash = createHash("sha256");
  let done = 0;
  let last = 0;
  const body = res.body as unknown as AsyncIterable<Uint8Array>;
  await pipeline(async function* () {
    for await (const chunk of body) {
      hash.update(chunk);
      done += chunk.length;
      if (done - last > 1_000_000) {
        last = done;
        onProgress(done, total);
      }
      yield chunk;
    }
  }, fs.createWriteStream(dest));
  onProgress(done, total);
  return hash.digest("hex");
}

function run(file: string, args: string[], timeout: number, env?: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout, env }, (err) => (err ? reject(err) : resolve()));
  });
}

export async function readNdjson<T>(body: ReadableStream<Uint8Array>, onLine: (line: T) => void): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onLine(JSON.parse(line) as T);
  }
  if (buffer.trim()) onLine(JSON.parse(buffer) as T);
}

function gb(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
