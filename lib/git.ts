import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";

const pexec = promisify(execFile);

export interface GitCommit {
  hash: string;
  subject: string;
  relTime: string;
  author: string;
}

export interface GitStatus {
  isRepo: boolean;
  branch: string | null;
  dirty: boolean;
  ahead: number;
  behind: number;
  commits: GitCommit[];
}

async function git(dir: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await pexec("git", ["-C", dir, ...args], {
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout;
  } catch {
    return null;
  }
}

/**
 * Working-tree changes, including new files. `--untracked-files=normal`
 * overrides a global `status.showUntrackedFiles=no`, which would otherwise
 * hide files the user or the CLI created and the Repos tab would not offer them.
 */
const PORCELAIN_ARGS = ["status", "--porcelain", "--untracked-files=normal"] as const;

async function gitPorcelain(dir: string): Promise<string | null> {
  return git(dir, [...PORCELAIN_ARGS]);
}

export async function gitStatus(dir: string): Promise<GitStatus> {
  const inside = await git(dir, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside || inside.trim() !== "true") {
    return { isRepo: false, branch: null, dirty: false, ahead: 0, behind: 0, commits: [] };
  }
  const branch = (await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]))?.trim() || null;
  const porcelain = await gitPorcelain(dir);
  const dirty = !!porcelain && porcelain.trim().length > 0;
  const log = await git(dir, [
    "log",
    "-3",
    "--pretty=format:%h%x1f%s%x1f%cr%x1f%an",
  ]);
  const commits = parseGitLog(log ?? "");
  const ab = await git(dir, ["rev-list", "--left-right", "--count", "HEAD...@{u}"]);
  const { ahead, behind } = parseAheadBehind(ab);
  return { isRepo: true, branch, dirty, ahead, behind, commits };
}

export function parseGitLog(s: string): GitCommit[] {
  return s
    .split("\n")
    .filter((l) => l.length > 0)
    .map((line) => {
      const [hash, subject, relTime, author] = line.split("\x1f");
      return {
        hash: hash ?? "",
        subject: subject ?? "",
        relTime: relTime ?? "",
        author: author ?? "",
      };
    });
}

export function parseAheadBehind(s: string | null): { ahead: number; behind: number } {
  if (!s) return { ahead: 0, behind: 0 };
  const parts = s.trim().split(/\s+/);
  return {
    ahead: Number.parseInt(parts[0] ?? "0", 10) || 0,
    behind: Number.parseInt(parts[1] ?? "0", 10) || 0,
  };
}

/**
 * Builds a per-invocation auth header so the PAT is never written to .git/config.
 * GitHub accepts basic auth with any username and the token as the password.
 */
export function buildAuthHeaderArg(token: string): string[] {
  const b64 = Buffer.from(`x-access-token:${token}`).toString("base64");
  return ["-c", `http.extraheader=AUTHORIZATION: basic ${b64}`];
}

export async function gitClone(
  cloneUrl: string,
  dest: string,
  token: string,
): Promise<boolean> {
  const out = await git(".", [
    ...buildAuthHeaderArg(token),
    "clone",
    "--depth",
    "1",
    cloneUrl,
    dest,
  ]);
  return out !== null;
}

/**
 * Fast-forward the local repo to the latest remote state. Refuses to touch a
 * dirty working tree (so in-progress local edits are never clobbered) and only
 * fast-forwards (never creates a merge), so diverged branches are left alone.
 */
export async function gitPull(
  dir: string,
  token: string,
): Promise<{ ok: boolean; message: string }> {
  const porcelain = await gitPorcelain(dir);
  if (porcelain && porcelain.trim().length > 0)
    return { ok: false, message: "local changes — pull skipped" };
  const out = await git(dir, [...buildAuthHeaderArg(token), "pull", "--ff-only"]);
  return out === null
    ? { ok: false, message: "git pull failed (diverged, or no upstream?)." }
    : { ok: true, message: "updated" };
}

export async function gitCurrentBranch(dir: string): Promise<string | null> {
  return (await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]))?.trim() || null;
}

/** Commit time of HEAD as epoch ms, or null if unavailable. */
export async function gitLastCommitTime(dir: string): Promise<number | null> {
  const out = await git(dir, ["log", "-1", "--format=%ct"]);
  if (!out) return null;
  const secs = Number.parseInt(out.trim(), 10);
  return Number.isFinite(secs) ? secs * 1000 : null;
}

export async function gitChangedFiles(dir: string): Promise<string[]> {
  const porcelain = await gitPorcelain(dir);
  if (!porcelain) return [];
  return porcelain
    .split("\n")
    .map((l) => l.slice(3).trim())
    .filter(Boolean);
}

export interface ChangedFile {
  path: string;
  /** Normalized single-letter status: M·A·D·R·C·U·T·? */
  status: string;
}

/** Collapse a porcelain XY code to one normalized status letter. */
function normalizeStatus(code: string): string {
  if (code.includes("?")) return "?";
  if (code.includes("U")) return "U";
  const c = code.trim()[0] ?? "M";
  return "MADRCT".includes(c) ? c : "M";
}

/**
 * Parse `git status --porcelain` into changed-file entries. Renames
 * (`R  old -> new`) are reported under their new path.
 */
export function parsePorcelainStatus(porcelain: string): ChangedFile[] {
  return porcelain
    .split("\n")
    .filter((l) => l.length > 3)
    .map((line) => {
      const code = line.slice(0, 2);
      let path = line.slice(3).trim();
      const arrow = path.indexOf(" -> ");
      if (arrow !== -1) path = path.slice(arrow + 4).trim();
      return { path, status: normalizeStatus(code) };
    })
    .filter((f) => f.path.length > 0);
}

/** Parse `git diff --name-status` (committed-but-unpushed files). */
export function parseDiffNameStatus(diff: string): ChangedFile[] {
  return diff
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const parts = line.split("\t");
      const status = (parts[0]?.trim()[0] ?? "M").toUpperCase();
      // Renames/copies carry both old and new paths; report the new one.
      const path = (parts[parts.length - 1] ?? "").trim();
      return { path, status: "MADRCT".includes(status) ? status : "M" };
    })
    .filter((f) => f.path.length > 0);
}

/**
 * List every file the Update button would push: uncommitted working-tree
 * changes plus any already-committed-but-unpushed files. No network access —
 * compares against the last-known `origin/<branch>` ref.
 */
export async function gitPushPreview(
  dir: string,
): Promise<{ branch: string | null; files: ChangedFile[]; commits: number }> {
  const branch = await gitCurrentBranch(dir);
  const porcelain = (await gitPorcelain(dir)) ?? "";
  const working = parsePorcelainStatus(porcelain);

  let committed: ChangedFile[] = [];
  let commits = 0;
  if (branch) {
    const [diff, ahead] = await Promise.all([
      git(dir, ["diff", "--name-status", `origin/${branch}...HEAD`]),
      git(dir, ["rev-list", "--count", `origin/${branch}..HEAD`]),
    ]);
    if (diff) committed = parseDiffNameStatus(diff);
    commits = Number(ahead?.trim()) || 0;
  }

  // Union by path; working-tree status wins (it is the most recent state).
  const byPath = new Map<string, ChangedFile>();
  for (const f of committed) byPath.set(f.path, f);
  for (const f of working) byPath.set(f.path, f);
  const files = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
  return { branch, files, commits };
}

/** Remove the current branch's pending push, retaining recoverable local Git objects. */
export async function gitDiscardPending(
  dir: string,
  cloneUrl: string,
  expectedBranch: string,
  token: string,
): Promise<{ ok: boolean; message: string }> {
  const [root, branch, remote] = await Promise.all([
    git(dir, ["rev-parse", "--show-toplevel"]),
    git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
    git(dir, ["remote", "get-url", "origin"]),
  ]);
  const normalize = (url: string) => url.trim().replace(/\/$/, "").replace(/\.git$/i, "").toLowerCase();
  const asPath = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  if (!root || asPath(root.trim()) !== asPath(dir) || branch?.trim() !== expectedBranch) {
    return { ok: false, message: "The repo or current branch has changed. Reopen Update and check again." };
  }
  if (!remote || !cloneUrl || normalize(remote) !== normalize(cloneUrl)) {
    return { ok: false, message: "Origin does not match the GitHub repo. Check the clone before discarding changes." };
  }
  const remoteRef = `refs/remotes/origin/${expectedBranch}`;
  const fetchArgs = ["fetch", "--no-tags", "origin", `+refs/heads/${expectedBranch}:${remoteRef}`];
  if ((await git(dir, [...buildAuthHeaderArg(token), ...fetchArgs])) === null) {
    return { ok: false, message: "Could not verify the current branch on GitHub." };
  }
  return gitDiscardPendingFromOrigin(dir, expectedBranch);
}

/** Reset against the already verified origin reference. */
export async function gitDiscardPendingFromOrigin(
  dir: string,
  expectedBranch: string,
): Promise<{ ok: boolean; message: string }> {
  const remoteRef = `refs/remotes/origin/${expectedBranch}`;
  const [head, current, dirty, ahead] = await Promise.all([
    git(dir, ["rev-parse", "HEAD"]),
    git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
    gitPorcelain(dir),
    git(dir, ["rev-list", "--count", `${remoteRef}..HEAD`]),
  ]);
  if (!head || current?.trim() !== expectedBranch || dirty === null || ahead === null) {
    return { ok: false, message: "Could not read the branch and its pending changes." };
  }
  if (!dirty.trim() && Number(ahead) === 0) return { ok: true, message: "There are no pending changes." };

  const backupRef = `refs/jarvis/discarded/${randomUUID()}`;
  if (Number(ahead) > 0 && (await git(dir, ["update-ref", backupRef, head.trim()])) === null) {
    return { ok: false, message: "Could not save a local recovery ref. Nothing was discarded." };
  }
  if (dirty.trim()) {
    const stashed = await git(dir, ["stash", "push", "--include-untracked", "-m", "Discarded via Jarvis Control Center"]);
    const remaining = await gitPorcelain(dir);
    if (stashed === null || remaining === null || remaining.trim()) {
      return { ok: false, message: "Some changes could not be stashed. Check Git status and the local stash." };
    }
  }
  if (Number(ahead) > 0 && (await git(dir, ["reset", "--keep", remoteRef])) === null) {
    return { ok: false, message: "Could not reset the branch. Any stashed edits and the recovery ref are local." };
  }
  return { ok: true, message: "Pending changes removed from this branch. A local recovery copy was kept." };
}

/**
 * Lightweight check for the GitHub tab's per-repo "pushable" hint: true when the
 * working tree has uncommitted changes, or there are committed-but-unpushed
 * commits ahead of the upstream. No network access. Returns early on a dirty
 * tree so the common case costs a single git call.
 */
/**
 * What the Repos tab offers for one clone: every uncommitted path, plus
 * whether commits are already ahead of `origin/<branch>`. One status call.
 */
export async function gitLocalSummary(
  dir: string,
): Promise<{ pending: boolean; files: ChangedFile[] }> {
  const files = parsePorcelainStatus((await gitPorcelain(dir)) ?? "");
  if (files.length > 0) return { pending: true, files };
  const branch = await gitCurrentBranch(dir);
  if (!branch) return { pending: false, files: [] };
  const aheadRaw = await git(dir, ["rev-list", "--count", `origin/${branch}..HEAD`]);
  const ahead = Number.parseInt((aheadRaw ?? "0").trim(), 10) || 0;
  return { pending: ahead > 0, files: [] };
}

export async function gitHasPendingPush(dir: string): Promise<boolean> {
  return (await gitLocalSummary(dir)).pending;
}

export async function gitCommitAll(dir: string, message: string): Promise<boolean> {
  const added = await git(dir, ["add", "-A"]);
  if (added === null) return false;
  const committed = await git(dir, ["commit", "-m", message]);
  return committed !== null;
}

/**
 * Publish a local folder to a freshly created (empty) GitHub repo: init the
 * repo if needed, ensure at least one commit, wire up `origin`, then push.
 * Idempotent enough to re-run: an existing repo/commit/remote is reused.
 */
export async function gitPublishFolder(
  dir: string,
  remoteUrl: string,
  token: string,
  branch = "main",
): Promise<{ ok: boolean; message: string }> {
  const inside = await git(dir, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside || inside.trim() !== "true") {
    // `git init -b <branch>` needs Git 2.28+; fall back for older versions.
    if ((await git(dir, ["init", "-b", branch])) === null) {
      if ((await git(dir, ["init"])) === null)
        return { ok: false, message: "git init failed." };
      await git(dir, ["checkout", "-b", branch]);
    }
  }

  // Ensure there is something to push — create the first commit if HEAD is unborn.
  const head = await git(dir, ["rev-parse", "--verify", "HEAD"]);
  if (head === null) {
    await git(dir, ["add", "-A"]);
    if ((await git(dir, ["commit", "-m", "Initial commit"])) === null) {
      // Empty folder: still give the remote a starting commit.
      if ((await git(dir, ["commit", "--allow-empty", "-m", "Initial commit"])) === null)
        return { ok: false, message: "git commit failed (is git user.name/email set?)." };
    }
  }

  // Point origin at the new remote (add, or repoint an existing one).
  if ((await git(dir, ["remote", "get-url", "origin"])) === null) {
    await git(dir, ["remote", "add", "origin", remoteUrl]);
  } else {
    await git(dir, ["remote", "set-url", "origin", remoteUrl]);
  }

  const curBranch = (await gitCurrentBranch(dir)) || branch;
  const out = await git(dir, [
    ...buildAuthHeaderArg(token),
    "push",
    "-u",
    "origin",
    curBranch,
  ]);
  return out === null
    ? { ok: false, message: "git push failed (auth or existing commits?)." }
    : { ok: true, message: `Pushed to origin/${curBranch}.` };
}

export async function gitPush(
  dir: string,
  token: string,
): Promise<{ ok: boolean; message: string }> {
  const branch = await gitCurrentBranch(dir);
  if (!branch) return { ok: false, message: "No branch found." };
  const out = await git(dir, [
    ...buildAuthHeaderArg(token),
    "push",
    "origin",
    branch,
  ]);
  return out === null
    ? { ok: false, message: "git push failed (conflict, no remote, or auth?)." }
    : { ok: true, message: `Pushed to origin/${branch}.` };
}

/**
 * Commit any local changes, integrate new remote commits (merge), then push.
 * Backs the GitHub tab's "Update" button. The token is passed per-invocation via
 * an auth header (never written to .git/config). On a merge conflict the merge is
 * aborted so the working tree is left clean and nothing is lost.
 */
export async function gitSyncAndPush(
  dir: string,
  token: string,
  message: string,
): Promise<{ ok: boolean; message: string; conflict?: boolean }> {
  const branch = await gitCurrentBranch(dir);
  if (!branch) return { ok: false, message: "No branch found." };

  // 1. Commit local changes if the working tree is dirty.
  const porcelain = await gitPorcelain(dir);
  const dirty = !!porcelain && porcelain.trim().length > 0;
  let committed = false;
  if (dirty) {
    if (!(await gitCommitAll(dir, message)))
      return { ok: false, message: "Commit failed (is git user.name/email set?)." };
    committed = true;
  }

  // 2. Fetch the latest remote state.
  if ((await git(dir, [...buildAuthHeaderArg(token), "fetch", "origin"])) === null)
    return { ok: false, message: "git fetch failed (no remote, or auth?)." };

  // 3. If the remote gained commits, merge them in.
  let merged = false;
  const behindRaw = await git(dir, ["rev-list", "--count", `HEAD..origin/${branch}`]);
  const behind = Number.parseInt((behindRaw ?? "0").trim(), 10) || 0;
  if (behind > 0) {
    if ((await git(dir, ["merge", "--no-edit", `origin/${branch}`])) === null) {
      await git(dir, ["merge", "--abort"]);
      return {
        ok: false,
        conflict: true,
        message: "Merge conflict — please resolve files manually.",
      };
    }
    merged = true;
  }

  // 4. Push.
  if ((await git(dir, [...buildAuthHeaderArg(token), "push", "origin", branch])) === null)
    return { ok: false, message: "git push failed (auth or conflict?)." };

  // 5. Describe what happened.
  if (!committed && !merged) {
    const aheadRaw = await git(dir, ["rev-list", "--count", `origin/${branch}..HEAD`]);
    const ahead = Number.parseInt((aheadRaw ?? "0").trim(), 10) || 0;
    if (ahead === 0) return { ok: true, message: "Nothing to push." };
  }
  const parts = [committed && "committed", merged && "merged", "pushed"].filter(Boolean);
  return { ok: true, message: `${parts.join(" + ")} ✓` };
}
