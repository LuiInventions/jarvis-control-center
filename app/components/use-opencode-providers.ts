"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PickerOption } from "./ModelPicker";

export interface ProviderRow {
  id: string;
  name: string;
  doc: string;
  env: { name: string; set: boolean }[];
  configured: boolean;
  models: { id: string; name: string }[];
}

/** OpenCode's API providers (names of set variables only, never values). */
export function useOpencodeProviders() {
  const [providers, setProviders] = useState<ProviderRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/opencode/providers")
      .then((r) => r.json())
      .then((d: { providers?: ProviderRow[] }) => setProviders(d.providers ?? []))
      .catch(() => setError("Could not load the OpenCode providers."));
  }, []);

  /** `{ NAME: "value" }`; an empty string clears that variable. */
  const save = useCallback(async (env: Record<string, string>) => {
    setError(null);
    const res = await fetch("/api/opencode/providers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ env }),
    });
    const d = (await res.json()) as { providers?: ProviderRow[]; error?: string };
    if (!res.ok) {
      setError(d.error || "Could not save the key.");
      return false;
    }
    setProviders(d.providers ?? []);
    return true;
  }, []);

  /** Models of the providers that have a key, as dropdown options. */
  const modelOptions = useMemo<PickerOption[]>(
    () =>
      (providers ?? [])
        .filter((p) => p.configured)
        .flatMap((p) => p.models.map((m) => ({ value: `${p.id}/${m.id}`, label: m.name, hint: `${p.id}/${m.id}`, group: p.name }))),
    [providers],
  );

  return { providers, error, save, modelOptions };
}
