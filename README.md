# Copilot OpenAI Bridge

Exposes the **official** [GitHub Copilot SDK](https://github.com/github/copilot-sdk) as an OpenAI-compatible API for Raycast Custom Providers. Built with **Node** + **Hono** + **Copilot CLI** — single JS/TS ecosystem, no Python.

## Prerequisites

- **GitHub Copilot subscription** (free tier works)
- **GitHub token** with `copilot` scope

Create a token at [github.com/settings/tokens](https://github.com/settings/tokens) with the `copilot` scope.

## Quick Start

### Option 1: Docker Compose (recommended)

```bash
# Copy the example env file and add your token
cp .env.example .env
# Edit .env and set GH_TOKEN=ghp_xxxxx

# Build and run
docker compose up -d

# Bridge runs at http://localhost:4141
```

### Option 2: Local development

```bash
# Node 22+ required. Install Copilot CLI: npm install -g @github/copilot
# Then authenticate: copilot auth

npm install
npm run start
# Or with watch: npm run dev
```

## Raycast Configuration

1. **Auto-generate providers.yaml** (recommended): Set `PROVIDERS_OUTPUT_PATH=../ai/providers.yaml` in `.env` so the bridge writes an up-to-date config at startup.
2. Or manually update `~/.config/raycast/ai/providers.yaml` base_url to `http://localhost:4141/`
3. Ensure Custom Providers is enabled in Raycast Settings → AI → Experiments → Custom Providers
4. Copilot models will appear in the model picker

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/v1/models` | GET | List available models (fetched from Copilot at startup) |
| `/providers` | GET | Raycast providers.yaml format (YAML) |
| `/v1/chat/completions` | POST | Chat completions (OpenAI format) |
| `/health` | GET | Health check |

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `GH_TOKEN` or `GITHUB_TOKEN` | Yes* | GitHub token with Copilot access |
| `COPILOT_CLI_PATH` | No | Path to Copilot CLI (default: `copilot`) |
| `COPILOT_CLI_URL` | No | Connect to existing CLI server |
| `PROVIDERS_OUTPUT_PATH` | No | Path to write providers.yaml at startup (e.g. `../ai/providers.yaml`) |
| `CEREBRAS_API_KEY` | No | Enables Cerebras models (`gpt-oss-120b`, `llama3.1-8b`) via the same bridge |
| `GROQ_API_KEY` | No | Enables Groq models (`openai/gpt-oss-20b`, `llama-3.1-8b-instant`, etc.) via the same bridge |

*Not required if using Copilot config from mounted volume (see docker-compose)

## Models

Models match GitHub Copilot's catalog. See [supported models](https://docs.github.com/en/copilot/reference/ai-models/supported-models). Available models include:

- `gpt-5-nano`—fastest
- `gpt-5-mini`, `gpt-5`
- `gpt-4.1`
- `grok-code-fast-1`
- `claude-haiku-4.5`, `claude-sonnet-4`
- `raptor-mini`

Cerebras models are also available through the same bridge when `CEREBRAS_API_KEY` is set:

- `gpt-oss-120b`
- `llama3.1-8b`

Groq models are also available through the same bridge when `GROQ_API_KEY` is set:

- `openai/gpt-oss-20b`
- `openai/gpt-oss-120b`
- `llama-3.1-8b-instant`
- `llama-3.3-70b-versatile`
