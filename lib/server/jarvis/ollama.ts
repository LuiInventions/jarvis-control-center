import { randomUUID } from "node:crypto";
import type OpenAI from "openai";
import { OLLAMA_URL, readNdjson } from "../local-ai";
import type { LoopEvent, LoopItem, ModelStep } from "./turn";

type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters: Record<string, unknown> | null;
  };
};

type ToolCall = {
  type: "function";
  function: { name: string; arguments: Record<string, unknown> };
};

type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; thinking?: string; tool_calls?: ToolCall[] }
  | { role: "tool"; content: string; tool_name: string };

type Chunk = {
  error?: string;
  done?: boolean;
  message?: { content?: string; thinking?: string; tool_calls?: ToolCall[] };
};

export class OllamaChatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OllamaChatError";
  }
}

// Keep using the CPU for a model whose GPU runner crashed in this process.
const cpuModels = new Set<string>();

export async function callOllama(
  model: string,
  prompt: string,
  functions: OpenAI.Responses.FunctionTool[],
  items: LoopItem[],
  emit: (event: LoopEvent) => void,
): Promise<ModelStep> {
  const tools: Tool[] = functions.map(({ name, description, parameters }) => ({
    type: "function",
    function: { name, description: description ?? undefined, parameters },
  }));
  const messages: Message[] = [{ role: "system", content: prompt }];
  for (const item of items) {
    if (item.kind === "raw") messages.push(item.value as Message);
    else if (item.kind === "tool") messages.push({ role: "tool", content: item.output, tool_name: item.name });
    else messages.push({ role: item.kind, content: item.text });
  }

  const request = { model, messages, tools };
  const cpu = cpuModels.has(model);
  try {
    return await streamOllama(request, cpu, emit);
  } catch (error) {
    if (!cpu && error instanceof OllamaChatError && /\bCUDA\b/i.test(error.message)) {
      // Ollama's native API can select the CPU for this request. A failed
      // model step has not executed any of its pending tool calls yet.
      emit({ type: "thinking" });
      emit({ type: "text", text: "" });
      emit({ type: "reasoning", text: "The Ollama GPU runner failed. Retrying on the CPU." });
      try {
        const reply = await streamOllama(request, true, emit);
        cpuModels.add(model);
        return reply;
      } catch (cpuError) {
        const detail = cpuError instanceof Error ? cpuError.message : String(cpuError);
        throw new OllamaChatError(`The Ollama GPU runner failed, and the CPU retry also failed. ${detail}`);
      }
    }
    throw error;
  }
}

async function streamOllama(
  request: { model: string; messages: Message[]; tools: Tool[] },
  cpu: boolean,
  emit: (event: LoopEvent) => void,
): Promise<ModelStep> {
  let response: Response;
  try {
    response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...request, stream: true, ...(cpu ? { options: { num_gpu: 0 } } : {}) }),
      signal: AbortSignal.timeout(900_000),
    });
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError"
      ? "Ollama timed out while answering."
      : "Could not reach Ollama on this PC.";
    throw new OllamaChatError(message);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    throw new OllamaChatError(
      typeof body?.error === "string" ? `Ollama (${response.status}): ${body.error}` : `Ollama returned HTTP ${response.status}.`,
    );
  }
  if (!response.body) throw new OllamaChatError("Ollama returned an empty response.");

  let text = "";
  let thinking = "";
  let done = false;
  const toolCalls: ToolCall[] = [];
  try {
    await readNdjson<Chunk>(response.body, (chunk) => {
      if (chunk.error) throw new OllamaChatError(`Ollama: ${chunk.error}`);
      if (chunk.message?.thinking) {
        thinking += chunk.message.thinking;
        emit({ type: "reasoning", text: thinking });
      }
      if (chunk.message?.content) {
        text += chunk.message.content;
        emit({ type: "text", text });
      }
      if (chunk.message?.tool_calls) toolCalls.push(...chunk.message.tool_calls);
      if (chunk.done) done = true;
    });
  } catch (error) {
    if (error instanceof OllamaChatError) throw error;
    throw new OllamaChatError("Ollama interrupted the reply.");
  }
  if (!done) throw new OllamaChatError("Ollama stopped before the reply was complete.");

  const calls = toolCalls.map(({ function: call }) => ({
    id: randomUUID(),
    name: call.name,
    arguments: JSON.stringify(call.arguments),
  }));
  const assistant: Message = { role: "assistant", content: text, thinking, tool_calls: toolCalls };
  return { text, calls, carried: calls.length > 0 ? [assistant] : undefined };
}
