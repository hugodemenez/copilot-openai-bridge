export type ChatMessage = { role: string; content: string | unknown[] };

export type CompletionOptions = {
  temperature?: number;
  top_p?: number;
  max_completion_tokens?: number;
};

export type TextMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type ProviderModel = {
  id: string;
  name: string;
  context: number;
  vision?: boolean;
};

export function messagesToPrompt(messages: ChatMessage[]): string {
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

export function messagesToText(messages: ChatMessage[]): string {
  return messages
    .map((msg) => {
      if (typeof msg.content === "string") return msg.content;
      if (Array.isArray(msg.content)) {
        return msg.content
          .map((part) => (typeof part === "object" && part && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
          .join(" ")
          .trim();
      }
      return "";
    })
    .join(" ")
    .trim();
}

export function toTextMessages(messages: ChatMessage[]): TextMessage[] {
  return messages
    .map((msg) => ({
      role: (msg.role === "system" || msg.role === "assistant" ? msg.role : "user") as TextMessage["role"],
      content: typeof msg.content === "string" ? msg.content : messagesToText([{ role: msg.role, content: msg.content }]),
    }))
    .filter((msg) => msg.content.trim().length > 0);
}

export function extractContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (typeof item === "string") return item;
      if (typeof item === "object" && item && "text" in item) return String((item as { text?: unknown }).text ?? "");
      return "";
    })
    .join("");
}

export function extractMessageContentOrReasoning(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const m = message as { content?: unknown; reasoning?: unknown };
  const content = extractContent(m.content);
  if (content) return content;
  return typeof m.reasoning === "string" ? m.reasoning : "";
}

export function providerModelToRaycastEntry(model: ProviderModel): string {
  return `      - id: ${model.id}
        name: "${model.name.replace(/"/g, '\\"')}"
        context: ${model.context}
        abilities:
          temperature:
            supported: true
          vision:
            supported: ${model.vision ?? false}
          system_message:
            supported: true
          tools:
            supported: true`;
}
