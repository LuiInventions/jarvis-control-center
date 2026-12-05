import type { NextRequest } from "next/server";
import path from "node:path";
import { readGithubState } from "@/lib/github-store";
import { readGithubToken } from "@/lib/github-secret";
import { gitDiscardPending, gitSyncAndPush } from "@/lib/git";
import { withCloneLock } from "@/lib/github-place";
import { listPtySessions } from "@/lib/server/claude-pty";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  let body: { fullName?: string; discard?: boolean; branch?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }
  const fullName = (body.fullName ?? "").trim();
  if (!fullName) return Response.json({ error: "fullName is missing." }, { status: 400 });
  if (body.discard && !req.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Discard requires a JSON request." }, { status: 415 });
  }

  const token = readGithubToken();
  if (!token)
    return Response.json({ error: "Not connected to GitHub." }, { status: 400 });

  const res = await withCloneLock(async () => {
    const repo = readGithubState().repos.find((item) => item.fullName === fullName);
    if (!repo?.localPath) return { ok: false, message: "Repo not found.", conflict: false };
    if (!body.discard) return gitSyncAndPush(repo.localPath, token, "Update via Control Center");
    const branch = typeof body.branch === "string" ? body.branch.trim() : "";
    if (!branch || repo.cloneStatus !== "cloned") {
      return { ok: false, message: "Reopen Update once the repo is cloned.", conflict: false };
    }
    const active = listPtySessions().some((session) => {
      if (session.status !== "running" || session.where === "remote") return false;
      const relative = path.relative(repo.localPath, session.cwd);
      return session.repoFullName === fullName || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..");
    });
    if (active) return { ok: false, message: "Stop this repo's running sessions before discarding changes.", conflict: false };
    const result = await gitDiscardPending(repo.localPath, repo.cloneUrl, branch, token);
    return { ...result, conflict: false };
  });
  if (!res.ok)
    return Response.json({ error: res.message, conflict: res.conflict }, { status: 400 });
  return Response.json({ ok: true, message: res.message });
}
