"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Download, Search } from "lucide-react";
import { localValue, TIER_LABEL } from "@/lib/local-models";
import { cn } from "./ui";
import type { InstallJob, LocalModels, LocalModelsStatus } from "./use-local-models";

type LocalModel = LocalModelsStatus["models"][number];

/** A choice that is not a local model: GPT 6 Luna, an API provider model, or a default. */
export interface PickerOption {
  value: string;
  label: string;
  hint?: string;
  group: string;
}

/**
 * Dropdown of models. Installed local models are selectable; the others are
 * greyed out with a blue Install button that downloads them in place.
 */
export function ModelPicker({
  value,
  onChange,
  local,
  options = [],
  localGroup = "Local · Ollama",
  disabled,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  local: LocalModels;
  options?: PickerOption[];
  localGroup?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const models = local.status?.models ?? [];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectedLocal = models.find((m) => localValue(m.tag) === value);
  const selectedOption = options.find((o) => o.value === value);
  const label = selectedLocal?.label ?? selectedOption?.label ?? (value || "Choose a model");
  const sub = selectedLocal ? `${TIER_LABEL[selectedLocal.tier]} · local` : selectedOption?.group;

  const searchable = options.length > 8;
  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () => (q ? options.filter((o) => `${o.label} ${o.value} ${o.group}`.toLowerCase().includes(q)) : options),
    [options, q],
  );
  const groups = useMemo(() => {
    const map = new Map<string, PickerOption[]>();
    for (const o of shown) map.set(o.group, [...(map.get(o.group) ?? []), o]);
    return [...map.entries()];
  }, [shown]);
  const shownLocal = q ? models.filter((m) => `${m.label} ${m.tag}`.toLowerCase().includes(q)) : models;

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQuery("");
  };

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 w-full cursor-pointer items-center gap-3 rounded-lg border border-line bg-raised px-3 text-left transition-colors hover:border-accent/60 focus:border-accent focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-ink">{label}</span>
        </span>
        {sub && <span className="shrink-0 text-[11px] text-faint">{sub}</span>}
        <ChevronDown className={cn("size-4 shrink-0 text-faint transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute right-0 left-0 z-50 mt-1.5 max-h-[26rem] min-w-[22rem] overflow-auto rounded-xl border border-line bg-elevated p-1.5 shadow-2xl shadow-black/40"
        >
          {searchable && (
            <div className="sticky top-0 z-10 mb-1 flex items-center gap-2 rounded-lg border border-line bg-raised px-2.5">
              <Search className="size-3.5 text-faint" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models"
                className="h-8 w-full bg-transparent text-[13px] text-ink outline-none placeholder:text-faint"
              />
            </div>
          )}

          {groups.map(([group, rows]) => (
            <div key={group} className="mb-1">
              <GroupLabel>{group}</GroupLabel>
              {rows.map((o) => (
                <button
                  key={o.value || "__default"}
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  onClick={() => pick(o.value)}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-white/5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{o.label}</span>
                    {o.hint && <span className="block truncate text-[11px] text-faint">{o.hint}</span>}
                  </span>
                  {o.value === value && <Check className="size-4 shrink-0 text-accent" />}
                </button>
              ))}
            </div>
          ))}

          {shownLocal.length > 0 && (
            <div>
              <GroupLabel>{localGroup}</GroupLabel>
              {shownLocal.map((m) => (
                <LocalModelRow
                  key={m.tag}
                  model={m}
                  job={local.modelJob(m.tag)}
                  selected={localValue(m.tag) === value}
                  onSelect={() => pick(localValue(m.tag))}
                  onInstall={() => void local.installModel(m.tag)}
                />
              ))}
            </div>
          )}
          {!local.status && <p className="px-3 py-2 text-[12px] text-faint">Loading local models…</p>}
        </div>
      )}
      {local.error && <p className="mt-1.5 text-[12px] text-danger">{local.error}</p>}
    </div>
  );
}

/** The four local models as a plain list, for the setup screen and Settings. */
export function LocalModelList({
  local,
  value,
  onSelect,
}: {
  local: LocalModels;
  value?: string;
  onSelect?: (value: string) => void;
}) {
  const models = local.status?.models ?? [];
  return (
    <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised/40">
      {models.map((m) => (
        <LocalModelRow
          key={m.tag}
          model={m}
          job={local.modelJob(m.tag)}
          selected={value === localValue(m.tag)}
          onSelect={onSelect ? () => onSelect(localValue(m.tag)) : undefined}
          onInstall={() => void local.installModel(m.tag)}
          roomy
        />
      ))}
      {!local.status && <p className="px-4 py-3 text-[12px] text-faint">Loading local models…</p>}
    </div>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-3 pt-2 pb-1 text-[10px] font-medium tracking-[0.14em] text-faint uppercase">{children}</div>
  );
}

function LocalModelRow({
  model,
  job,
  selected,
  onSelect,
  onInstall,
  roomy,
}: {
  model: LocalModel;
  job?: InstallJob;
  selected: boolean;
  onSelect?: () => void;
  onInstall: () => void;
  roomy?: boolean;
}) {
  const running = job?.status === "running";
  const failed = job?.status === "error";
  const selectable = model.installed && Boolean(onSelect);
  const pct = job?.progress != null ? Math.round(job.progress * 100) : null;

  return (
    <div
      role="option"
      aria-selected={selected}
      aria-disabled={!model.installed}
      onClick={selectable ? onSelect : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg transition-colors",
        roomy ? "px-4 py-3" : "px-3 py-2",
        selectable && "cursor-pointer hover:bg-white/5",
        selected && "bg-[color-mix(in_oklab,var(--accent)_12%,transparent)]",
      )}
    >
      <div className={cn("min-w-0 flex-1", !model.installed && !running && "opacity-45")}>
        <div className="flex items-center gap-2">
          <span className="truncate text-sm text-ink">{model.label}</span>
          <span className="rounded-full border border-line px-1.5 py-px text-[10px] text-faint">
            {TIER_LABEL[model.tier]}
          </span>
        </div>
        <div className="truncate text-[11px] text-faint">
          {model.sizeGb} GB · {model.hint}
        </div>
        {running && (
          <div className="mt-1.5">
            <div className="h-1 overflow-hidden rounded-full bg-white/10">
              <div
                className={cn(
                  "h-full rounded-full bg-blue-500 transition-[width] duration-500",
                  pct == null && "w-1/3 motion-safe:animate-pulse",
                )}
                style={pct != null ? { width: `${pct}%` } : undefined}
              />
            </div>
            <div className="mt-1 truncate text-[11px] text-blue-300">{job?.detail}</div>
          </div>
        )}
        {failed && <div className="mt-1 text-[11px] text-danger">{job?.error}</div>}
      </div>

      {model.installed ? (
        selected ? (
          <Check className="size-4 shrink-0 text-accent" />
        ) : (
          <span className="shrink-0 text-[11px] text-faint">Installed</span>
        )
      ) : running ? (
        <span className="w-14 shrink-0 text-right font-mono text-[11px] text-blue-300">
          {pct != null ? `${pct}%` : "…"}
        </span>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInstall();
          }}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-blue-500 px-2.5 text-[12px] font-medium text-white shadow-sm shadow-blue-500/30 transition-colors hover:bg-blue-400"
        >
          <Download className="size-3.5" />
          {failed ? "Retry" : "Install"}
        </button>
      )}
    </div>
  );
}
