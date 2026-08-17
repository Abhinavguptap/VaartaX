# VaartaX local Ollama + Whisper service

Cloudflare Workers cannot connect to `localhost` on your computer. This gateway
runs Ollama and faster-whisper on a machine you control, protects them with one
Bearer token, and exposes the two API paths VaartaX uses.

## 1. Start the service

Install Docker Desktop, open this directory, and create a `.env` file:

```env
AI_GATEWAY_TOKEN=replace-with-a-long-random-secret
OLLAMA_MODEL=qwen2.5:3b
WHISPER_MODEL=small
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
```

Then run:

```bash
docker compose up -d --build
docker compose exec ollama ollama pull qwen2.5:3b
docker compose restart vaartax-ai
```

For an NVIDIA GPU, install the NVIDIA Container Toolkit and change the Whisper
device/compute type to `cuda` and `float16`.

## 2. Give Cloudflare a secure public HTTPS URL

Use a named Cloudflare Tunnel pointing to `http://localhost:8080`. Do not expose
Ollama's port 11434 directly. Keep the gateway token secret.

## 3. Configure the VaartaX Worker

Add these Worker variables/secrets:

```text
LOCAL_AI_BASE_URL=https://your-ai-gateway.example.com
LOCAL_AI_TOKEN=<same value as AI_GATEWAY_TOKEN>
OLLAMA_MODEL=qwen2.5:3b
WHISPER_MODEL=small
```

`LOCAL_AI_TOKEN` must be a Secret. The model names may be normal variables.

## Capacity note

The software has no per-request vendor quota, but it is not literally
unlimited: throughput depends on your CPU/GPU, RAM, internet upload speed, and
whether the host computer remains online. A VPS or dedicated GPU machine is
required for reliable production use.
