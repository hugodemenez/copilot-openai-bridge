/**
 * OpenAI-compatible API bridge for GitHub Copilot CLI.
 *
 * Uses the official @github/copilot-sdk (Node) which spawns/connects to the
 * Copilot CLI. Single runtime: Node + Copilot CLI.
 *
 * Models are fetched dynamically from client.listModels() at startup.
 * providers.yaml is auto-generated and can be written to PROVIDERS_OUTPUT_PATH.
 */

import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { CopilotClient, approveAll, type ModelInfo } from "@github/copilot-sdk";
import { access, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";

const PORT = parseInt(process.env.PORT ?? "4141", 10);
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}/`;

// Fallback models when listModels() fails (e.g. before auth)
const FALLBACK_MODELS = [
  "gpt-5-nano",
  "gpt-5-mini",
  "gpt-5",
  "gpt-4.1",
  "grok-code-fast-1",
  "claude-haiku-4.5",
  "claude-sonnet-4",
  "raptor-mini",
];

// Known models that may not appear in listModels() (plan/region filters) but work when requested.
// Sources: GitHub docs, Copilot CLI schema (session-events), choosing-the-right-ai-model page.
const KNOWN_ADDITIONAL_MODELS: ModelInfo[] = [
  { id: "gpt-5-nano", name: "GPT-5 Nano", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 128000 } } },
  { id: "grok-code-fast-1", name: "Grok Code Fast 1", capabilities: { supports: { vision: false, reasoningEffort: false }, limits: { max_context_window_tokens: 256000 } } },
  { id: "raptor-mini", name: "Raptor mini", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 200000 } } },
  { id: "gpt-5", name: "GPT-5", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 200000 } } },
  { id: "claude-opus-4.6-fast", name: "Claude Opus 4.6 Fast", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 144000 } } },
  { id: "claude-opus-4.6-1m", name: "Claude Opus 4.6 1M", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 1000000 } } },
];

let modelsCache: ModelInfo[] = [];

/** Merges listModels() result with known models that may be filtered out by plan/region. */
function getMergedModels(): ModelInfo[] {
  const byId = new Map<string, ModelInfo>();
  // Add known models first (so fast models like gpt-5-nano appear even if filtered)
  for (const m of KNOWN_ADDITIONAL_MODELS) byId.set(m.id, m);
  // Override with listModels() data (more accurate when available)
  for (const m of modelsCache) byId.set(m.id, m);
  return [...byId.values()];
}

function messagesToPrompt(messages: Array<{ role: string; content: string | unknown[] }>): string {
  const parts: string[] = [];
  for (const msg of messages) {
    const role = msg.role.toLowerCase();
    let content = msg.content;
    if (Array.isArray(content)) {
      content = content
        .map((p) => (typeof p === "object" && p && "text" in p ? (p as { text: string }).text : ""))
        .join(" ");
    }
    if (role === "system") parts.push(`System: ${content}`);
    else if (role === "user") parts.push(`User: ${content}`);
    else if (role === "assistant") parts.push(`Assistant: ${content}`);
  }
  return parts.join("\n\n") || "";
}

function modelToRaycastEntry(m: ModelInfo): string {
  const context = m.capabilities?.limits?.max_context_window_tokens ?? 200000;
  const vision = m.capabilities?.supports?.vision ?? true;
  return `      - id: ${m.id}
        name: "${m.name.replace(/"/g, '\\"')}"
        context: ${context}
        abilities:
          temperature:
            supported: true
          vision:
            supported: ${vision}
          system_message:
            supported: true
          tools:
            supported: true`;
}

function generateProvidersYaml(models: ModelInfo[] | null): string {
  const header = `# Raycast AI Custom Providers
# Auto-generated from copilot-openai-bridge at ${new Date().toISOString()}
#
# Prerequisites:
# 1. Run: docker compose up -d (or npm run start in copilot-openai-bridge)
# 2. Set GH_TOKEN in .env (GitHub token with copilot scope)
# 3. Enable Custom Providers in Raycast: Settings → AI → Experiments → Custom Providers
#
# Verify available models: curl http://localhost:${PORT}/models
#
providers:
  - id: copilot
    name: Copilot
    base_url: ${BASE_URL}
    # No api_keys - bridge uses GH_TOKEN from .env
    models:
`;
  const modelEntries =
    models && models.length > 0
      ? models.map(modelToRaycastEntry).join("\n")
      : FALLBACK_MODELS.map(
          (id) =>
            `      - id: ${id}
        name: "${id}"
        context: 200000
        abilities:
          temperature:
            supported: true
          vision:
            supported: true
          system_message:
            supported: true
          tools:
            supported: true`
        ).join("\n");
  return header + modelEntries;
}

function clientOpts(): { cliPath?: string; cliUrl?: string; githubToken?: string; useLoggedInUser?: boolean } {
  const opts: Record<string, unknown> = {};
  if (process.env.COPILOT_CLI_PATH) opts.cliPath = process.env.COPILOT_CLI_PATH;
  if (process.env.COPILOT_CLI_URL) opts.cliUrl = process.env.COPILOT_CLI_URL;
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  if (token) {
    opts.githubToken = token;
    opts.useLoggedInUser = false;
  }
  return opts as { cliPath?: string; cliUrl?: string; githubToken?: string; useLoggedInUser?: boolean };
}

const client = new CopilotClient(clientOpts());

async function runCompletion(model: string, prompt: string): Promise<string> {
  const session = await client.createSession({ model, onPermissionRequest: approveAll });
  return new Promise<string>((resolve, reject) => {
    let content = "";
    session.on("assistant.message", (event: { data?: { content?: string } }) => {
      content = event.data?.content ?? "";
    });
    session.on("session.idle", () => resolve(content));
    session.send({ prompt }).catch(reject);
  }).finally(() => session.disconnect());
}

async function* streamCompletion(model: string, prompt: string): AsyncGenerator<string> {
  const session = await client.createSession({ model, streaming: true, onPermissionRequest: approveAll });
  const queue: string[] = [];
  let finished = false;

  session.on("assistant.message_delta", (event: { data?: { deltaContent?: string } }) => {
    queue.push(event.data?.deltaContent ?? "");
  });
  session.on("session.idle", () => {
    finished = true;
  });

  session.send({ prompt });

  while (!finished || queue.length > 0) {
    if (queue.length > 0) {
      yield queue.shift()!;
    } else {
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  await session.disconnect?.();
}

async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const method = req.method;

  // GET /v1/models or /models
  if ((url.pathname === "/v1/models" || url.pathname === "/models") && method === "GET") {
    const models =
      modelsCache.length > 0
        ? getMergedModels().map((m) => ({ id: m.id, object: "model" as const }))
        : FALLBACK_MODELS.map((id) => ({ id, object: "model" as const }));
    return Response.json({ object: "list", data: models });
  }

  // GET /providers - Raycast providers.yaml format (YAML)
  if (url.pathname === "/providers" && method === "GET") {
    const yaml = generateProvidersYaml(modelsCache.length > 0 ? getMergedModels() : null);
    return new Response(yaml, {
      headers: { "Content-Type": "application/x-yaml" },
    });
  }

  // GET /health
  if (url.pathname === "/health" && method === "GET") {
    return Response.json({ status: "ok" });
  }

  // POST /v1/chat/completions or /chat/completions (some clients omit /v1)
  if ((url.pathname === "/v1/chat/completions" || url.pathname === "/chat/completions") && method === "POST") {
    let body: { model?: string; messages?: Array<{ role: string; content: string | unknown[] }>; stream?: boolean };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return Response.json({ error: { message: "Invalid JSON" } }, { status: 400 });
    }
    const { model, messages, stream } = body ?? {};
    if (!model || !messages?.length) {
      return Response.json({ error: { message: "model and messages required" } }, { status: 400 });
    }
    const prompt = messagesToPrompt(messages);
    if (!prompt.trim()) {
      return Response.json({ error: { message: "Empty prompt" } }, { status: 400 });
    }

    const id = `chatcmpl-${crypto.randomUUID().replace(/-/g, "")}`;

    if (stream) {
      const encoder = new TextEncoder();
      const created = Math.floor(Date.now() / 1000);
      const streamBody = new ReadableStream({
        async start(controller) {
          try {
            for await (const delta of streamCompletion(model, prompt)) {
              if (delta === "") continue;
              const chunk = {
                id,
                object: "chat.completion.chunk",
                created,
                model,
                choices: [{ index: 0, delta: { content: delta }, finish_reason: null }],
              };
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
            }
            const finalChunk = {
              id,
              object: "chat.completion.chunk",
              created,
              model,
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalChunk)}\n\n`));
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          } catch (e) {
            controller.error(e);
          } finally {
            controller.close();
          }
        },
      });
      return new Response(streamBody, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    }

    try {
      const content = await runCompletion(model, prompt);
      return Response.json({
        id,
        object: "chat.completion",
        model,
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      });
    } catch (e) {
      return Response.json(
        { error: { message: String(e instanceof Error ? e.message : e) } },
        { status: 500 }
      );
    }
  }

  return Response.json({ error: { message: "Not found" } }, { status: 404 });
}

const app = new Hono();
app.all("*", (c) => handleRequest(c.req.raw));

async function main() {
  await client.start();

  // Fetch models at load time for up-to-date provider config
  try {
    modelsCache = await client.listModels();
    console.log(`Loaded ${modelsCache.length} models from Copilot`);
  } catch (e) {
    console.warn("Could not fetch models (auth may be required), using fallback:", e instanceof Error ? e.message : e);
  }

  serve({ fetch: app.fetch, port: PORT });

  console.log(`Copilot OpenAI Bridge running at http://localhost:${PORT}`);

  // Auto-write providers.yaml only if not already present
  const outputPath = process.env.PROVIDERS_OUTPUT_PATH;
  if (outputPath) {
    try {
      const absPath = resolve(outputPath);
      const exists = await access(absPath, constants.F_OK).then(() => true).catch(() => false);
      if (!exists) {
        const yaml = generateProvidersYaml(modelsCache.length > 0 ? getMergedModels() : null);
        await writeFile(absPath, yaml, "utf8");
        console.log(`Wrote providers.yaml to ${absPath}`);
      }
    } catch (e) {
      console.warn("Could not write providers.yaml:", e instanceof Error ? e.message : e);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
