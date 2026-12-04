import type { NextRequest } from "next/server";
import { isEnvName, secretsStatus, writeSecrets } from "@/lib/secrets";
import { configuredProviderIds, opencodeProviders } from "@/lib/server/opencode-config";

export const dynamic = "force-dynamic";

/**
 * Every OpenCode API provider, which of its variables are set (names only,
 * never values), and the tool-capable models of the providers that are set up.
 */
async function payload() {
  const providers = await opencodeProviders();
  const setNames = new Set(secretsStatus().opencodeEnv);
  const configured = new Set(configuredProviderIds(providers, setNames));
  return {
    providers: providers.map((p) => ({
      id: p.id,
      name: p.name,
      doc: p.doc ?? "",
      env: p.env.map((name) => ({ name, set: setNames.has(name) })),
      configured: configured.has(p.id),
      models: configured.has(p.id) ? p.models : [],
    })),
  };
}

export async function GET() {
  return Response.json(await payload());
}

/** Body: `{ env: { NAME: "value" | "" } }`. An empty string clears that variable. */
export async function POST(req: NextRequest) {
  let body: { env?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }
  const providers = await opencodeProviders();
  const known = new Set(providers.flatMap((p) => p.env));
  const patch: Record<string, string> = {};
  for (const [name, value] of Object.entries(body.env ?? {})) {
    if (typeof value !== "string" || !isEnvName(name) || !known.has(name)) {
      return Response.json({ error: `Not an OpenCode provider variable: ${name}` }, { status: 400 });
    }
    patch[name] = value.trim();
  }
  writeSecrets({ opencodeEnv: patch });
  return Response.json(await payload());
}
