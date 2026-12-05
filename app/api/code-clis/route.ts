import type { NextRequest } from "next/server";
import { CODE_CLIS, isCodeCliId } from "@/lib/code-clis";
import { codeCliInstalled } from "@/lib/server/cli-bin";
import { listJobs, startCodeCliInstall } from "@/lib/server/local-ai";

export const dynamic = "force-dynamic";

export function GET() {
  const jobs = listJobs();
  return Response.json({
    clis: CODE_CLIS.map(({ id }) => ({
      id,
      installed: codeCliInstalled(id),
      job: jobs.find((job) => job.id === id),
    })),
  });
}

export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Expected a JSON request." }, { status: 415 });
  }
  const body = await req.json().catch(() => null);
  if (!isCodeCliId(body?.id)) {
    return Response.json({ error: "Unknown coding CLI." }, { status: 400 });
  }
  return Response.json({ job: startCodeCliInstall(body.id) }, { status: 202 });
}
