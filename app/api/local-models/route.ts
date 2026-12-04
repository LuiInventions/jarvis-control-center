import type { NextRequest } from "next/server";
import {
  ensureOpencodeStack,
  localAiStatus,
  startModelInstall,
  startOllamaInstall,
  startOpencodeInstall,
} from "@/lib/server/local-ai";

export const dynamic = "force-dynamic";

/** Ollama, OpenCode, the local model catalog, and running installs. */
export async function GET() {
  return Response.json(await localAiStatus());
}

/** Start an install. Returns at once; poll GET for progress. */
export async function POST(req: NextRequest) {
  let body: { action?: string; tag?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }
  try {
    if (body.action === "model" && typeof body.tag === "string") startModelInstall(body.tag);
    else if (body.action === "ollama") startOllamaInstall();
    else if (body.action === "opencode") startOpencodeInstall();
    // OpenCode + Ollama in the background, whatever is still missing.
    else if (body.action === "stack") ensureOpencodeStack();
    else return Response.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
  return Response.json(await localAiStatus());
}
