import type { NextRequest } from "next/server";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { getPublicConfig } from "@/lib/config";
import { isCodeCliId, type CodeCliId } from "@/lib/code-clis";
import { writeSettings } from "@/lib/settings";
import { appVersion } from "@/lib/version";
import { isThemeId, type ThemeId } from "@/lib/themes";
import { warmCodeCli } from "@/lib/server/cli-warm";
import { localTagOf, opencodeModelRef } from "@/lib/local-models";
import { ensureOpencodeStack } from "@/lib/server/local-ai";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(getPublicConfig());
}

export async function POST(req: NextRequest) {
  let body: {
    projectsDir?: string;
    aiProvider?: string;
    aiModel?: string;
    openaiModel?: string;
    cartesiaVoice?: string;
    codeCli?: string;
    launcherLocalPath?: string;
    reaDir?: string;
    theme?: string;
    opencodeModel?: string;
    jarvisModel?: string;
    /** Sent by the setup screen on "Loslegen" — stamps this app version. */
    setupComplete?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }

  const patch: {
    projectsDir?: string;
    aiProvider?: string;
    aiModel?: string;
    openaiModel?: string;
    cartesiaVoice?: string;
    codeCli?: CodeCliId;
    setupVersion?: string;
    launcherLocalPath?: string;
    reaDir?: string;
    theme?: ThemeId;
    opencodeModel?: string;
    jarvisModel?: string;
  } = {};

  // "" clears the choice (writeSettings drops empty values).
  if (typeof body.opencodeModel === "string") {
    const v = body.opencodeModel.trim();
    if (v && !opencodeModelRef(v)) {
      return Response.json({ error: `Unknown OpenCode model: ${v}` }, { status: 400 });
    }
    patch.opencodeModel = v;
  }
  if (typeof body.jarvisModel === "string") {
    const v = body.jarvisModel.trim();
    if (v && !localTagOf(v)) {
      return Response.json({ error: `Unknown Jarvis model: ${v}` }, { status: 400 });
    }
    patch.jarvisModel = v;
  }

  if (typeof body.projectsDir === "string") {
    const dir = body.projectsDir.trim();
    // The setup screen suggests a default folder that does not exist on a
    // fresh install. Create it instead of failing.
    if (dir && !existsSync(dir)) {
      if (!path.isAbsolute(dir)) {
        return Response.json({ error: `Use a full path: ${dir}` }, { status: 400 });
      }
      try {
        mkdirSync(dir, { recursive: true });
      } catch (err) {
        return Response.json({ error: `Could not create ${dir}: ${(err as Error).message}` }, { status: 400 });
      }
    }
    patch.projectsDir = dir;
  }
  if (typeof body.aiProvider === "string") patch.aiProvider = body.aiProvider.trim();
  if (typeof body.aiModel === "string") patch.aiModel = body.aiModel.trim();
  if (typeof body.openaiModel === "string") patch.openaiModel = body.openaiModel.trim();
  if (typeof body.cartesiaVoice === "string") patch.cartesiaVoice = body.cartesiaVoice.trim();
  if (typeof body.launcherLocalPath === "string") {
    const dir = body.launcherLocalPath.trim();
    if (dir && !existsSync(dir)) {
      return Response.json({ error: `Folder does not exist: ${dir}` }, { status: 400 });
    }
    patch.launcherLocalPath = dir;
  }
  if (typeof body.reaDir === "string") {
    const dir = body.reaDir.trim();
    if (dir && !existsSync(dir)) {
      return Response.json({ error: `Folder does not exist: ${dir}` }, { status: 400 });
    }
    patch.reaDir = dir;
  }
  if (typeof body.theme === "string" && isThemeId(body.theme)) patch.theme = body.theme;
  if (typeof body.codeCli === "string" && body.codeCli.trim()) {
    const id = body.codeCli.trim();
    if (!isCodeCliId(id)) {
      return Response.json({ error: `Unknown code CLI: ${id}` }, { status: 400 });
    }
    patch.codeCli = id;
  }
  // Mark first-run setup complete for THIS version so the gate (config.ready)
  // doesn't re-show the welcome screen until the next update. Only stamp once a
  // valid, existing projects folder is present — otherwise `ready` would stay
  // false (folder missing) yet setupVersion would be set, leaving the welcome
  // screen reappearing with no clear cause.
  if (body.setupComplete === true) {
    const dir = typeof body.projectsDir === "string" ? body.projectsDir.trim() : "";
    if (!dir || !existsSync(dir)) {
      return Response.json(
        { error: "Project folder is required and must exist." },
        { status: 400 },
      );
    }
    patch.setupVersion = appVersion();
  }

  writeSettings(patch);
  if (patch.codeCli) warmCodeCli();
  // Choosing OpenCode is enough: OpenCode and Ollama install in the background.
  if (patch.codeCli === "opencode") ensureOpencodeStack();
  return Response.json(getPublicConfig());
}
