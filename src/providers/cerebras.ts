import Cerebras from "@cerebras/cerebras_cloud_sdk";
import {
  type ChatMessage,
  type CompletionOptions,
  type ProviderModel,
  extractMessageContentOrReasoning,
  providerModelToRaycastEntry,
  toTextMessages,
} from "./common";

const CEREBRAS_MODELS: ProviderModel[] = [
  { id: "gpt-oss-120b", name: "GPT-OSS 120B", context: 131072 },
  { id: "llama3.1-8b", name: "Llama 3.1 8B", context: 131072 },
];

const CEREBRAS_MODEL_IDS = new Set<string>(CEREBRAS_MODELS.map((m) => m.id));

export class CerebrasBackend {
  private readonly client = new Cerebras({
    apiKey: process.env.CEREBRAS_API_KEY ?? "",
  });

  hasModel(model: string): boolean {
    return CEREBRAS_MODEL_IDS.has(model);
  }

  listModelObjects(): Array<{ id: string; object: "model" }> {
    return CEREBRAS_MODELS.map((m) => ({ id: m.id, object: "model" as const }));
  }

  getRaycastProviderBlock(baseUrl: string): string {
    return `  - id: cerebras
    name: Cerebras
    base_url: ${baseUrl}
    # Bridge reads CEREBRAS_API_KEY from environment
    api_keys:
      cerebras: CEREBRAS_API_KEY
    models:
${CEREBRAS_MODELS.map(providerModelToRaycastEntry).join("\n")}`;
  }

  async complete(model: string, messages: ChatMessage[], options: CompletionOptions): Promise<string> {
    if (!process.env.CEREBRAS_API_KEY) {
      throw new Error("CEREBRAS_API_KEY is not set");
    }

    const completion: any = await this.client.chat.completions.create({
      model,
      messages: toTextMessages(messages) as any,
      stream: false,
      ...options,
    });

    return extractMessageContentOrReasoning(completion.choices?.[0]?.message);
  }

  async *stream(model: string, messages: ChatMessage[], options: CompletionOptions): AsyncGenerator<string> {
    if (!process.env.CEREBRAS_API_KEY) {
      throw new Error("CEREBRAS_API_KEY is not set");
    }

    const stream = await this.client.chat.completions.create({
      model,
      messages: toTextMessages(messages) as any,
      stream: true,
      ...options,
    }) as AsyncIterable<{ choices?: Array<{ delta?: unknown }> }>;

    for await (const chunk of stream) {
      const delta = extractMessageContentOrReasoning(chunk.choices?.[0]?.delta);
      if (delta) yield delta;
    }
  }
}
