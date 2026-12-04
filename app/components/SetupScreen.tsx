"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Check, Cpu, FolderOpen, Rocket, Terminal } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { localTagOf } from "@/lib/local-models";
import { LocalModelList } from "./ModelPicker";
import { Button, Card, Input } from "./ui";
import { useLocalModels, type LocalModels } from "./use-local-models";

interface CodeCliOpt {
  id: string;
  label: string;
  bin: string;
  hint: string;
  installed: boolean;
}

export default function SetupScreen({ onReady }: { onReady: () => void }) {
  const [projectsDir, setProjectsDir] = useState("");
  const [codeCli, setCodeCli] = useState("claude");
  const [codeClis, setCodeClis] = useState<CodeCliOpt[]>([]);
  const [step, setStep] = useState<"basics" | "model">("basics");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const local = useLocalModels();

  const desktop = typeof window !== "undefined" ? window.cccDesktop : undefined;

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then(
        (c: {
          projectsDir?: string;
          codeCli?: string;
          codeClis?: CodeCliOpt[];
          opencodeModel?: string;
        }) => {
          setCodeClis(c.codeClis ?? []);
          if (c.projectsDir) setProjectsDir(c.projectsDir);
          if (c.codeCli) setCodeCli(c.codeCli);
          if (localTagOf(c.opencodeModel)) setModel(c.opencodeModel!);
        },
      )
      .catch(() => {});
  }, []);

  // Step two installs OpenCode on its own; the user only picks a model.
  const ocMissing = local.status ? !local.status.opencode.installed : false;
  const ocJobStatus = local.opencodeJob()?.status;
  const { installStack } = local;
  useEffect(() => {
    if (step === "model" && ocMissing && !ocJobStatus) void installStack();
  }, [step, ocMissing, ocJobStatus, installStack]);

  const chooseCli = (id: string) => {
    setCodeCli(id);
    // Start downloading OpenCode and Ollama while the user is still on this page.
    if (id === "opencode") void installStack();
  };

  // The first model that finishes installing becomes the choice.
  const installed = (local.status?.models ?? []).filter((m) => m.installed);
  useEffect(() => {
    if (step === "model" && !model && installed[0]) setModel(`local:${installed[0].tag}`);
  }, [step, model, installed]);

  const pick = async () => {
    const dir = await desktop?.pickFolder();
    if (dir) setProjectsDir(dir);
  };

  const post = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await res.json();
    if (d.error) throw new Error(d.error);
  };

  const finish = async (opencodeModel?: string) => {
    setBusy(true);
    setError(null);
    try {
      if (!projectsDir.trim()) throw new Error("Choose a projects folder.");
      await post({
        projectsDir: projectsDir.trim(),
        codeCli,
        ...(opencodeModel !== undefined ? { opencodeModel } : {}),
        // Stamp this version so the welcome screen doesn't reappear until the
        // next update (config.ready gate). The GitHub token is left intact.
        setupComplete: true,
      });
      onReady();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const next = async () => {
    if (codeCli !== "opencode") return finish();
    setBusy(true);
    setError(null);
    try {
      if (!projectsDir.trim()) throw new Error("Choose a projects folder.");
      // Validates the folder now, so step two cannot fail on it later.
      await post({ projectsDir: projectsDir.trim(), codeCli });
      setStep("model");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (step === "model") {
    const ocJob = local.opencodeJob();
    const ocReady = local.status?.opencode.installed ?? false;
    const chosenInstalled = installed.some((m) => `local:${m.tag}` === model);
    return (
      <Frame title="Choose a local model" sub="OpenCode starts every session with it. It runs on this PC through Ollama, no API key needed.">
        <Card className="space-y-3 p-5">
          <Field
            icon={Cpu}
            title="Local coding models"
            hint="Install one, then select it. Ollama is installed with the first model. You can add more later in Settings."
          />
          <LocalModelList local={local} value={model} onSelect={setModel} />
          <div className="flex items-center gap-2 text-xs">
            <Terminal className="size-3.5 text-faint" />
            {ocReady ? (
              <span className="flex items-center gap-1 text-running">
                <Check className="size-3.5" /> OpenCode is installed
              </span>
            ) : ocJob?.status === "error" ? (
              <span className="text-danger">
                OpenCode: {ocJob.error}{" "}
                <button type="button" className="cursor-pointer underline" onClick={() => void local.installOpencode()}>
                  Retry
                </button>
              </span>
            ) : (
              <span className="text-blue-300">{ocJob?.detail ?? "Installing OpenCode…"}</span>
            )}
          </div>
          <OllamaLine local={local} />
        </Card>

        {(error || local.error) && <p className="text-sm text-danger">{error || local.error}</p>}

        <div className="flex items-center gap-2">
          <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep("basics")} disabled={busy}>
            Back
          </Button>
          <Button variant="ghost" onClick={() => void finish("")} disabled={busy} className="ml-auto">
            Skip for now
          </Button>
          <Button
            variant="primary"
            icon={Rocket}
            onClick={() => void finish(model)}
            loading={busy}
            disabled={!chosenInstalled || !ocReady}
          >
            Get started
          </Button>
        </div>
      </Frame>
    );
  }

  return (
    <Frame title="Welcome" sub="One-time setup. Everything stays on this PC.">
      <Card className="space-y-3 p-5">
        <Field
          icon={FolderOpen}
          title="Projects folder"
          hint="Required. Direct subfolders are listed as local projects."
        />
        <div className="flex gap-2">
          <Input
            value={projectsDir}
            onChange={(e) => setProjectsDir(e.target.value)}
            placeholder="C:\Users\you\projects"
            className="font-mono text-[13px]"
          />
          {desktop && (
            <Button variant="secondary" icon={FolderOpen} onClick={pick}>
              Choose
            </Button>
          )}
        </div>
      </Card>

      <Card className="space-y-2 p-5">
        <Field
          icon={Terminal}
          title="Code CLI"
          hint="Which CLI starts the sessions. You can change it later in Settings."
        />
        <div className="grid gap-2">
          {(codeClis.length ? codeClis : [{ id: "claude", label: "Claude Code", bin: "claude", hint: "", installed: true }]).map(
            (c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => chooseCli(c.id)}
                className={`cursor-pointer rounded-md border px-3 py-2 text-left transition-colors ${
                  codeCli === c.id
                    ? "border-accent bg-surface"
                    : "border-line bg-raised hover:border-line"
                }`}
              >
                <div className="text-sm font-medium text-ink">{c.label}</div>
                {c.hint && <div className="text-xs text-faint">{c.hint}</div>}
                {!c.installed &&
                  (c.id === "opencode" ? (
                    <div className="text-xs text-blue-300">
                      {codeCli === "opencode"
                        ? "Installing OpenCode and Ollama in the background…"
                        : "OpenCode and Ollama are installed for you"}
                    </div>
                  ) : (
                    <div className="text-xs text-danger">`{c.bin}` is not on PATH</div>
                  ))}
              </button>
            ),
          )}
        </div>
      </Card>

      {error && <p className="text-sm text-danger">{error}</p>}

      <Button
        variant="primary"
        icon={codeCli === "opencode" ? undefined : Rocket}
        onClick={() => void next()}
        loading={busy}
        disabled={!projectsDir.trim()}
        className="w-full"
      >
        {codeCli === "opencode" ? "Next: choose a model" : "Get started"}
      </Button>
    </Frame>
  );
}

function OllamaLine({ local }: { local: LocalModels }) {
  const job = local.ollamaJob();
  const ollama = local.status?.ollama;
  if (!ollama) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <Cpu className="size-3.5 text-faint" />
      {ollama.installed && job?.status !== "running" ? (
        <span className="flex items-center gap-1 text-running">
          <Check className="size-3.5" /> Ollama is installed
        </span>
      ) : job?.status === "error" ? (
        <span className="text-danger">Ollama: {job.error}</span>
      ) : job?.status === "running" ? (
        <span className="text-blue-300">
          {job.detail}
          {job.progress != null ? ` · ${Math.round(job.progress * 100)}%` : ""}
        </span>
      ) : (
        <span className="text-faint">Ollama is installed with the first model</span>
      )}
    </div>
  );
}

function Frame({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="flex h-screen items-center justify-center overflow-auto bg-elevated p-6">
      <div className="w-full max-w-lg space-y-4">
        <div className="space-y-1 text-center">
          <h1 className="text-xl font-semibold text-ink">{title}</h1>
          <p className="text-sm text-faint">{sub}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-faint" />
      <div>
        <div className="text-sm font-medium text-ink">{title}</div>
        <div className="text-xs text-faint">{hint}</div>
      </div>
    </div>
  );
}
