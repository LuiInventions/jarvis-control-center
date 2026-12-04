"use client";

import { useCallback, useEffect, useState } from "react";
import type { LocalModelDef } from "@/lib/local-models";

export interface InstallJob {
  id: string;
  status: "running" | "done" | "error";
  progress: number | null;
  detail: string;
  error?: string;
}

export interface LocalModelsStatus {
  ollama: { installed: boolean; running: boolean };
  opencode: { installed: boolean };
  models: (LocalModelDef & { installed: boolean })[];
  jobs: InstallJob[];
}

/**
 * Ollama, OpenCode, and the local model catalog, polled while an install runs.
 * Every view that shows models uses this, so an install started in one place
 * shows its progress everywhere.
 */
export function useLocalModels() {
  const [status, setStatus] = useState<LocalModelsStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/local-models");
      setStatus((await res.json()) as LocalModelsStatus);
    } catch {
      setError("Could not read the local models.");
    }
  }, []);

  const busy = status?.jobs.some((j) => j.status === "running") ?? false;

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  const start = useCallback(async (body: { action: "model"; tag: string } | { action: "ollama" | "opencode" | "stack" }) => {
    setError(null);
    try {
      const res = await fetch("/api/local-models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as LocalModelsStatus & { error?: string };
      if (!res.ok) throw new Error(data.error || "The install did not start.");
      setStatus(data);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const job = useCallback((id: string) => status?.jobs.find((j) => j.id === id), [status]);
  const installModel = useCallback((tag: string) => start({ action: "model", tag }), [start]);
  const installOpencode = useCallback(() => start({ action: "opencode" }), [start]);
  /** OpenCode and Ollama in the background, whatever is missing. */
  const installStack = useCallback(() => start({ action: "stack" }), [start]);

  return {
    status,
    error,
    refresh,
    installModel,
    installOpencode,
    installStack,
    modelJob: (tag: string) => job(`model:${tag}`),
    opencodeJob: () => job("opencode"),
    ollamaJob: () => job("ollama"),
  };
}

export type LocalModels = ReturnType<typeof useLocalModels>;
