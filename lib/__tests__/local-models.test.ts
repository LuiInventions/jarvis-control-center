import { describe, expect, it } from "vitest";
import { LOCAL_MODELS, localTagOf, localValue, opencodeModelRef, runtimeName } from "../local-models";
import { configuredProviderIds, parseCatalog } from "../server/opencode-config";

describe("local models", () => {
  it("has four tiers, smallest first", () => {
    expect(LOCAL_MODELS.map((m) => m.tier)).toEqual(["tiny", "small", "medium", "large"]);
    const sizes = LOCAL_MODELS.map((m) => m.sizeGb);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
  });

  it("maps settings values to tags and OpenCode refs", () => {
    const tag = LOCAL_MODELS[0].tag;
    expect(localTagOf(localValue(tag))).toBe(tag);
    expect(localTagOf("local:not-a-model")).toBeNull();
    expect(localTagOf("")).toBeNull();
    expect(opencodeModelRef(localValue(tag))).toBe(`ollama/${runtimeName(tag)}`);
    expect(opencodeModelRef("anthropic/claude-sonnet-4-5")).toBe("anthropic/claude-sonnet-4-5");
    expect(opencodeModelRef("")).toBeNull();
    expect(opencodeModelRef("no-slash")).toBeNull();
  });
});

describe("OpenCode provider catalog", () => {
  const raw = {
    anthropic: {
      id: "anthropic",
      name: "Anthropic",
      env: ["ANTHROPIC_API_KEY"],
      models: {
        a: { id: "a", name: "A", tool_call: true },
        b: { id: "b", name: "B", tool_call: false },
      },
    },
    ollama: { id: "ollama", name: "Ollama", env: [], models: {} },
    azure: { id: "azure", name: "Azure", env: ["AZURE_RESOURCE_NAME", "AZURE_API_KEY", "bad name"], models: {} },
  };

  it("keeps providers that need credentials and only tool-capable models", () => {
    const providers = parseCatalog(raw);
    expect(providers.map((p) => p.id)).toEqual(["anthropic", "azure"]);
    expect(providers[0].models.map((m) => m.id)).toEqual(["a"]);
    expect(providers[1].env).toEqual(["AZURE_RESOURCE_NAME", "AZURE_API_KEY"]);
  });

  it("counts a provider as set up when any of its variables is set", () => {
    const providers = parseCatalog(raw);
    expect(configuredProviderIds(providers, new Set(["AZURE_API_KEY"]))).toEqual(["azure"]);
    expect(configuredProviderIds(providers, new Set())).toEqual([]);
  });
});
