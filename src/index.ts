import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { access, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";
import { CopilotBackend } from "./providers/copilot";
import { CerebrasBackend } from "./providers/cerebras";
import { GroqBackend } from "./providers/groq";
import { type ChatMessage, messagesToPrompt } from "./providers/common";
import { generateProvidersYaml } from "./providers/raycast";

const PORT = parseInt(process.env.PORT ?? "4141", 10);
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}/`;

const copilot = new CopilotBackend();
const cerebras = new CerebrasBackend();
const groq = new GroqBackend();

async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const method = req.method;

  if ((url.pathname === "/v1/models" || url.pathname === "/models") && method === "GET") {
    const models = [...copilot.listModelObjects(), ...cerebras.listModelObjects(), ...groq.listModelObjects()];
    return Response.json({ object: "list", data: models });
  }

  if (url.pathname === "/providers" && method === "GET") {
    const yaml = generateProvidersYaml({
      port: PORT,
      copilotBlock: copilot.getRaycastProviderBlock(BASE_URL),
      cerebrasBlock: cerebras.getRaycastProviderBlock(BASE_URL),
      groqBlock: groq.getRaycastProviderBlock(BASE_URL),
    });
    return new Response(yaml, {
      headers: { "Content-Type": "application/x-yaml" },
    });
  }

  if (url.pathname === "/health" && method === "GET") {
    return Response.json({ status: "ok" });
  }

  if ((url.pathname === "/v1/chat/completions" || url.pathname === "/chat/completions") && method === "POST") {
    let body: {
      model?: string;
      messages?: ChatMessage[];
      stream?: boolean;
      temperature?: number;
      top_p?: number;
      max_tokens?: number;
      max_completion_tokens?: number;
    };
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
    const completionOptions = {
      temperature: body.temperature,
      top_p: body.top_p,
      max_completion_tokens: body.max_completion_tokens ?? body.max_tokens,
    };

    if (stream) {
      const encoder = new TextEncoder();
      const created = Math.floor(Date.now() / 1000);
      const streamBody = new ReadableStream({
        async start(controller) {
          try {
            const iterator = cerebras.hasModel(model)
              ? cerebras.stream(model, messages, completionOptions)
              : groq.hasModel(model)
                ? groq.stream(model, messages, completionOptions)
                : copilot.stream(model, messages);

            for await (const delta of iterator) {
              if (!delta) continue;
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
      const content = cerebras.hasModel(model)
        ? await cerebras.complete(model, messages, completionOptions)
        : groq.hasModel(model)
          ? await groq.complete(model, messages, completionOptions)
          : await copilot.complete(model, messages);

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
  await copilot.start();

  try {
    const loaded = await copilot.refreshModels();
    console.log(`Loaded ${loaded} models from Copilot`);
  } catch (e) {
    console.warn("Could not fetch models (auth may be required), using fallback:", e instanceof Error ? e.message : e);
  }

  serve({ fetch: app.fetch, port: PORT });
  console.log(`Copilot OpenAI Bridge running at http://localhost:${PORT}`);

  const outputPath = process.env.PROVIDERS_OUTPUT_PATH;
  if (!outputPath) return;

  try {
    const absPath = resolve(outputPath);
    const exists = await access(absPath, constants.F_OK).then(() => true).catch(() => false);
    if (!exists) {
      const yaml = generateProvidersYaml({
        port: PORT,
        copilotBlock: copilot.getRaycastProviderBlock(BASE_URL),
        cerebrasBlock: cerebras.getRaycastProviderBlock(BASE_URL),
        groqBlock: groq.getRaycastProviderBlock(BASE_URL),
      });
      await writeFile(absPath, yaml, "utf8");
      console.log(`Wrote providers.yaml to ${absPath}`);
    }
  } catch (e) {
    console.warn("Could not write providers.yaml:", e instanceof Error ? e.message : e);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
