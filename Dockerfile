# Copilot OpenAI Bridge - Node 22 only
# Single runtime: Node (server + Copilot CLI). Requires GH_TOKEN or GITHUB_TOKEN.

FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY src/ ./src/

ENV PORT=4141
EXPOSE 4141

CMD ["node", "--import", "tsx", "src/index.ts"]
