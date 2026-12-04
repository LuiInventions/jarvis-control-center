"use client";

import { useState } from "react";
import { Bot, ChevronRight, Cpu, Download, KeyRound, Search, Terminal } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Badge, Button, Card, Input, cn } from "../ui";
import { LocalModelList, ModelPicker, type PickerOption } from "../ModelPicker";
import { useLocalModels, type LocalModels } from "../use-local-models";
import { useOpencodeProviders, type ProviderRow } from "../use-opencode-providers";

const OPENCODE_DEFAULT: PickerOption = {
  value: "",
  label: "OpenCode default",
  hint: "OpenCode picks the model itself",
  group: "OpenCode",
};

const LUNA: PickerOption = {
  value: "",
  label: "GPT 6 Luna",
  hint: "OpenAI API key, entered on the Jarvis tab",
  group: "OpenAI",
};

/**
 * Local models (Ollama), the OpenCode model and API keys, and the Jarvis model.
 * Works whichever code CLI is active: models can be installed before or after
 * OpenCode is chosen.
 */
export default function LocalAiSettings({
  opencodeModel,
  jarvisModel,
  save,
}: {
  opencodeModel: string;
  jarvisModel: string;
  save: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const local = useLocalModels();
  const providers = useOpencodeProviders();
  const ollama = local.status?.ollama;

  return (
    <>
      <Card className="space-y-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <Label
            icon={Cpu}
            title="Local models"
            hint="Run on this PC through Ollama. Install one and it is ready for Jarvis and OpenCode. Ollama is installed with the first model."
          />
          {ollama && (
            <Badge tone={ollama.running ? "running" : ollama.installed ? "warn" : "neutral"} dot>
              {ollama.running ? "Ollama running" : ollama.installed ? "Ollama stopped" : "Ollama not installed"}
            </Badge>
          )}
        </div>
        <LocalModelList local={local} />
      </Card>

      <Card className="space-y-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <Label
            icon={Terminal}
            title="OpenCode model"
            hint="Every OpenCode session starts with this model. API provider models appear once their key is set below."
          />
          <OpencodeInstall local={local} />
        </div>
        <ModelPicker
          value={opencodeModel}
          onChange={(v) => void save({ opencodeModel: v })}
          local={local}
          options={[OPENCODE_DEFAULT, ...providers.modelOptions]}
        />
      </Card>

      <ProviderKeys providers={providers.providers} error={providers.error} save={providers.save} />

      <Card className="space-y-3 p-5">
        <Label
          icon={Bot}
          title="Jarvis model"
          hint="GPT 6 Luna through OpenAI, or a local model that needs no key. Also switchable on the Jarvis tab."
        />
        <ModelPicker value={jarvisModel} onChange={(v) => void save({ jarvisModel: v })} local={local} options={[LUNA]} />
      </Card>
    </>
  );
}

function OpencodeInstall({ local }: { local: LocalModels }) {
  const job = local.opencodeJob();
  if (!local.status) return null;
  if (job?.status === "running") {
    return <span className="shrink-0 text-[11px] text-blue-300">{job.detail}</span>;
  }
  if (local.status.opencode.installed) {
    return (
      <Badge tone="running" dot>
        OpenCode installed
      </Badge>
    );
  }
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void local.installOpencode()}
        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-blue-500 px-2.5 text-[12px] font-medium text-white shadow-sm shadow-blue-500/30 transition-colors hover:bg-blue-400"
      >
        <Download className="size-3.5" />
        Install OpenCode
      </button>
      {job?.status === "error" && <span className="text-[11px] text-danger">{job.error}</span>}
    </div>
  );
}

function ProviderKeys({
  providers,
  error,
  save,
}: {
  providers: ProviderRow[] | null;
  error: string | null;
  save: (env: Record<string, string>) => Promise<boolean>;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const list = (providers ?? [])
    .filter((p) => !q || `${p.name} ${p.id}`.toLowerCase().includes(q))
    // Providers with a key first, then alphabetical.
    .sort((a, b) => Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name));
  const count = (providers ?? []).filter((p) => p.configured).length;

  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <Label
          icon={KeyRound}
          title="OpenCode API keys"
          hint="Every provider OpenCode supports. Keys are encrypted on this PC and only passed to OpenCode sessions started here."
        />
        {count > 0 && <Badge tone="accent">{count} set</Badge>}
      </div>
      <div className="flex items-center gap-2 rounded-lg border border-line bg-raised px-3">
        <Search className="size-3.5 text-faint" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={providers ? `Search ${providers.length} providers` : "Loading providers…"}
          className="h-9 w-full bg-transparent text-sm text-ink outline-none placeholder:text-faint"
        />
      </div>
      {error && <p className="text-[12px] text-danger">{error}</p>}
      <div className="max-h-80 divide-y divide-line overflow-auto rounded-xl border border-line bg-raised/40">
        {list.map((p) => (
          <ProviderItem
            key={p.id}
            provider={p}
            open={open === p.id}
            onToggle={() => setOpen((o) => (o === p.id ? null : p.id))}
            save={save}
          />
        ))}
        {providers && list.length === 0 && <p className="px-4 py-3 text-[12px] text-faint">No provider matches.</p>}
      </div>
    </Card>
  );
}

function ProviderItem({
  provider,
  open,
  onToggle,
  save,
}: {
  provider: ProviderRow;
  open: boolean;
  onToggle: () => void;
  save: (env: Record<string, string>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const dirty = Object.values(values).some((v) => v.trim());

  const run = async (env: Record<string, string>) => {
    setBusy(true);
    if (await save(env)) setValues({});
    setBusy(false);
  };

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-white/5"
      >
        <ChevronRight className={cn("size-3.5 shrink-0 text-faint transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1 truncate text-sm text-ink">{provider.name}</span>
        <span className="truncate font-mono text-[11px] text-faint">{provider.id}</span>
        {provider.configured && (
          <Badge tone="running" dot>
            Key set
          </Badge>
        )}
      </button>
      {open && (
        <form
          className="space-y-2 px-4 pt-1 pb-4 pl-10"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty) void run(values);
          }}
        >
          {provider.env.map((v) => (
            <label key={v.name} className="block">
              <span className="mb-1 block font-mono text-[11px] text-faint">{v.name}</span>
              <Input
                type="password"
                autoComplete="off"
                value={values[v.name] ?? ""}
                placeholder={v.set ? "•••••••• stored — type to replace" : "Not set"}
                onChange={(e) => setValues((s) => ({ ...s, [v.name]: e.target.value }))}
                className="font-mono text-[13px]"
              />
            </label>
          ))}
          <div className="flex items-center gap-2 pt-1">
            <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!dirty}>
              Save
            </Button>
            {provider.configured && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void run(Object.fromEntries(provider.env.map((v) => [v.name, ""])))}
              >
                Remove keys
              </Button>
            )}
            {provider.doc && (
              <a href={provider.doc} target="_blank" rel="noreferrer" className="ml-auto text-[12px] text-faint hover:text-ink">
                Where to get a key
              </a>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

function Label({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint: string }) {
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
