import { CopilotClient, approveAll, type ModelInfo } from "@github/copilot-sdk";
import { type ChatMessage, messagesToPrompt } from "./common";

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
const KNOWN_ADDITIONAL_MODELS: ModelInfo[] = [
  { id: "gpt-5-nano", name: "GPT-5 Nano", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 128000 } } },
  { id: "grok-code-fast-1", name: "Grok Code Fast 1", capabilities: { supports: { vision: false, reasoningEffort: false }, limits: { max_context_window_tokens: 256000 } } },
  { id: "raptor-mini", name: "Raptor mini", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 200000 } } },
  { id: "gpt-5", name: "GPT-5", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 200000 } } },
  { id: "claude-opus-4.6-fast", name: "Claude Opus 4.6 Fast", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 144000 } } },
  { id: "claude-opus-4.6-1m", name: "Claude Opus 4.6 1M", capabilities: { supports: { vision: true, reasoningEffort: false }, limits: { max_context_window_tokens: 1000000 } } },
];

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

export class CopilotBackend {
  private readonly client = new CopilotClient(clientOpts());
  private modelsCache: ModelInfo[] = [];

  private getMergedModels(): ModelInfo[] {
    const byId = new Map<string, ModelInfo>();
    for (const m of KNOWN_ADDITIONAL_MODELS) byId.set(m.id, m);
    for (const m of this.modelsCache) byId.set(m.id, m);
    return [...byId.values()];
  }

  async start(): Promise<void> {
    await this.client.start();
  }

  async refreshModels(): Promise<number> {
    this.modelsCache = await this.client.listModels();
    return this.modelsCache.length;
  }

  listModelObjects(): Array<{ id: string; object: "model" }> {
    if (this.modelsCache.length === 0) {
      return FALLBACK_MODELS.map((id) => ({ id, object: "model" as const }));
    }
    return this.getMergedModels().map((m) => ({ id: m.id, object: "model" as const }));
  }

  getRaycastProviderBlock(baseUrl: string): string {
    const modelEntries =
      this.modelsCache.length > 0
        ? this.getMergedModels().map(modelToRaycastEntry).join("\n")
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

    return `  - id: copilot
    name: Copilot
    base_url: ${baseUrl}
    # No api_keys - bridge uses GH_TOKEN from .env
    models:
${modelEntries}`;
  }

  async complete(model: string, messages: ChatMessage[]): Promise<string> {
    const prompt = messagesToPrompt(messages);
    const session = await this.client.createSession({ model, onPermissionRequest: approveAll });
    return new Promise<string>((resolve, reject) => {
      let content = "";
      session.on("assistant.message", (event: { data?: { content?: string } }) => {
        content = event.data?.content ?? "";
      });
      session.on("session.idle", () => resolve(content));
      session.send({ prompt }).catch(reject);
    }).finally(() => session.disconnect());
  }

  async *stream(model: string, messages: ChatMessage[]): AsyncGenerator<string> {
    const prompt = messagesToPrompt(messages);
    const session = await this.client.createSession({ model, streaming: true, onPermissionRequest: approveAll });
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
}
