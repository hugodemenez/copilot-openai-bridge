export function generateProvidersYaml(opts: {
  port: number;
  copilotBlock: string;
  cerebrasBlock: string;
  groqBlock: string;
}): string {
  const { port, copilotBlock, cerebrasBlock, groqBlock } = opts;
  return `# Raycast AI Custom Providers
# Auto-generated from copilot-openai-bridge at ${new Date().toISOString()}
#
# Prerequisites:
# 1. Run: docker compose up -d (or npm run start in copilot-openai-bridge)
# 2. Set GH_TOKEN in .env (GitHub token with copilot scope)
# 3. Set CEREBRAS_API_KEY in .env (optional, enables Cerebras models)
# 4. Set GROQ_API_KEY in .env (optional, enables Groq models)
# 5. Enable Custom Providers in Raycast: Settings → AI → Experiments → Custom Providers
#
# Verify available models: curl http://localhost:${port}/models
#
providers:
${copilotBlock}
${cerebrasBlock}
${groqBlock}
`;
}
