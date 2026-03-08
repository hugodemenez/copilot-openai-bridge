import OpenAI from "openai";
import {
  type ChatMessage,
  type CompletionOptions,
  type ProviderModel,
  extractMessageContentOrReasoning,
  providerModelToRaycastEntry,
  toTextMessages,
} from "./common";

const GROQ_MODELS: ProviderModel[] = [
  { id: "openai/gpt-oss-20b", name: "GPT-OSS 20B", context: 131072 },
  { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B", context: 131072 },
  { id: "llama-3.1-8b-instant", name: "Llama 3.1 8B Instant", context: 131072 },
  { id: "llama-3.3-70b-versatile", name: "Llama 3.3 70B Versatile", context: 131072 },
];

const GROQ_MODEL_IDS = new Set<string>(GROQ_MODELS.map((m) => m.id));

export class GroqBackend {
  private readonly client = new OpenAI({
    apiKey: process.env.GROQ_API_KEY ?? "",
    baseURL: "https://api.groq.com/openai/v1",
  });

  hasModel(model: string): boolean {
    return GROQ_MODEL_IDS.has(model);
  }

  listModelObjects(): Array<{ id: string; object: "model" }> {
    return GROQ_MODELS.map((m) => ({ id: m.id, object: "model" as const }));
  }

  getRaycastProviderBlock(baseUrl: string): string {
    return `  - id: groq
    name: Groq
    base_url: ${baseUrl}
    # Bridge reads GROQ_API_KEY from environment
    api_keys:
      groq: GROQ_API_KEY
    models:
${GROQ_MODELS.map(providerModelToRaycastEntry).join("\n")}`;
  }

  async complete(model: string, messages: ChatMessage[], options: CompletionOptions): Promise<string> {
    if (!process.env.GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY is not set");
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
    if (!process.env.GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY is not set");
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
