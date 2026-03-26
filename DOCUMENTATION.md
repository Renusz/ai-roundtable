# AI Roundtable - Application Documentation

## Overview

**AI Roundtable** is a Next.js web application that enables users to have conversations with multiple AI models simultaneously, creating a "group chat" experience where different LLMs can debate, discuss, or collaborate on topics. The desktop app supports two provider modes: **API mode** (OpenRouter) and **Web UI mode** (Puppeteer automation).

---

## Tech Stack

| Layer              | Technology                  | Version         |
| ------------------ | --------------------------- | --------------- |
| **Frontend**       | React + Next.js             | 16.1.1 / 19.2.3 |
| **Styling**        | Tailwind CSS                | 4.x             |
| **Backend**        | Next.js API Routes          | Built-in        |
| **Database**       | SQLite via Prisma           | 6.19.1          |
| **LLM Provider**   | OpenRouter API              | SDK 0.3.11      |
| **Markdown**       | react-markdown + remark-gfm | 10.1.0          |
| **Code Highlight** | react-syntax-highlighter    | 16.1.0          |
| **Automation**     | Puppeteer (Web UI mode)     | Built-in        |

---

## Database Schema

Four Prisma models stored in SQLite:

| Model     | Purpose                                                              |
| --------- | -------------------------------------------------------------------- |
| `Chat`    | Conversation container with title, timestamps                        |
| `Agent`   | AI model config (modelId, displayName, systemPrompt, color, enabled) |
| `Message` | Chat content with speaker info, tokens, cost                         |
| `Run`     | Execution record (trigger type, round count)                         |

---

## API Routes

| Endpoint             | Methods            | Purpose                                                  |
| -------------------- | ------------------ | -------------------------------------------------------- |
| `/api/chats`         | GET, POST          | List/create chats                                        |
| `/api/chats/[id]`    | GET, PATCH, DELETE | Single chat CRUD                                         |
| `/api/models`        | GET                | Fetch OpenRouter models (5-min cache)                    |
| `/api/credits`       | GET                | Check OpenRouter balance                                 |
| `/api/run`           | POST               | API-mode orchestration with SSE streaming                |
| `/api/puppeteer`     | GET, POST          | Web UI automation (connect/send/checkAuth/newChat/close) |
| `/api/webui-message` | POST               | Persist Web UI user/agent messages                       |

### Run Endpoint SSE Events

- `user_confirmed` - User message saved
- `agent_start` - Agent beginning response
- `agent_token` - Streaming token update (API mode only)
- `agent_message` - Agent response with token usage
- `agent_error` - Agent failed
- `retry` - OpenRouter retry notice (attempt/delay/status)
- `council_stage` / `council_stage_complete` / `council_review` / `council_final` / `council_complete` - Council pipeline events
- `done` - All agents finished

---

## Frontend Components

| Component            | Purpose                                                         |
| -------------------- | --------------------------------------------------------------- |
| `Toast`              | Error notifications (auto-dismiss 3s)                           |
| `CreditsWidget`      | Shows OpenRouter balance/usage                                  |
| `ChatMessageItem`    | Message bubble with markdown, code highlighting                 |
| `ModelSelector`      | Two-level picker: Providers -> Models                           |
| `AgentPanel`         | Configure agents: name, color, prompt, variant                  |
| `AgentsCollapsible`  | Expandable wrapper for agent list                               |
| `WebUIAgentPicker`   | Web UI provider picker + login status                           |
| `ProviderModeToggle` | Switch between API mode and Web UI mode                         |
| `ChatSettings`       | Conversation mode, response style, response length, pipelines   |
| `Home`               | Main page orchestrating all state                               |

---

## Conversation Modes

| Mode                     | Behavior                                                       |
| ------------------------ | -------------------------------------------------------------- |
| `nRoundsThenPause`       | Agents debate for N rounds, then pause                         |
| `userRequiredEveryRound` | Exactly 1 round per user message                               |
| `council`                | Opinions -> Review -> Final synthesis                          |
| `divergeConverge`        | Independent answers -> Synthesis                               |
| `redTeam`                | Builder -> Critique -> Revision -> Judge (optional)            |
| `courtroom`              | Witness -> Defense -> Prosecution -> Rebuttals -> Judge        |
| `tournament`             | Round 1 ideas -> Judge ranking -> Participant follow-up        |

### Agent Order

| Mode         | Behavior                                                                 |
| ------------ | ------------------------------------------------------------------------ |
| `sequential` | Agents respond one-by-one, seeing each other's responses                 |
| `parallel`   | All agents respond simultaneously (faster)                               |
| `natural`    | @mention + talkativeness decide who speaks, deterministic ordering       |
| `pooled`     | Round-robin: one agent at a time, each speaks once before repeating      |

---

## Provider Modes

| Mode    | Behavior                                                                 |
| ------- | ------------------------------------------------------------------------ |
| `api`   | OpenRouter API with system-role prompts and SSE streaming                |
| `webui` | Puppeteer automation of provider UIs; prompts are injected as user text  |

---

## Web UI Mode (Simulated Orchestration)

Web UI mode simulates system-role control using prompt injection:

- Role header injection per provider: "You are {Role} in a group chat..."
- Message length hints injected into every prompt
- Natural/Pooled selection uses @mentions + talkativeness when enabled
- Pipelines are simulated using prompt templates (Council, Red Team, etc.)

### Web UI Role Assignment Panel

When in Web UI mode and a pipeline is selected, Chat Settings shows a role assignment panel. You can pick which provider plays each role (Builder/Red Team/Judge/etc). If left blank, provider order is used as a fallback. The choices are stored in the existing policy fields (for example, `redTeamSettings.builderModelId`) and can be set to provider ids like `chatgpt`, `claude`, `gemini`, `deepseek`, `grok`.

### Web UI Prompt Structure

All Web UI prompts follow this structure:

```
You are "{ProviderName}" in a group chat with {OtherNames}, and the User.
Message length: {Very short|Short|Medium|Long|Very long}. Target length: {...}.

{Stage-specific prompt body}
```

---

## Pricing Display

Pricing comes from the OpenRouter API and flows through the entire app:

1. **Model Selector**: `in $2.50 / out $10.00/M` (per million tokens)
2. **Agent Panel**: Same format when viewing agent details
3. **Message Bubble**: `1,234↓ 567↑ $0.00345` (actual usage & cost)

---

## Model Variants

Supported variants via OpenRouter:

- `:free` - Free tier (cost $0)
- `:thinking` - Extended reasoning
- `:online` - Web search enabled
- `:nitro` - Faster inference
- `:exacto` - Higher precision
- `:extended` - Longer context

---

## Environment Variables

```env
DATABASE_URL="file:./dev.db"
OPENROUTER_API_KEY="sk-or-..."
# Optional: Web UI status poll interval in ms
# Defaults to 30000 in dev, 3000 in production
NEXT_PUBLIC_PUPPETEER_STATUS_POLL_MS="30000"
```

---

## Running the Application

```bash
npm install
npx prisma generate
npx prisma db push
npm run dev
```

Open http://localhost:3000

---

## Logging and Runtime Visibility

When debugging orchestration stalls or "is it waiting?" cases, enable:

```env
RUN_DEBUG="true"
NEXT_PUBLIC_UI_DEBUG_LOGS="true"
```

### Server logs (`RUN_DEBUG`)

Printed in terminal by `desktop/app/api/run/route.ts`.

- Tournament order execution:
  - `[Tournament][Round 1 Ideas] Sequential ... waiting for completion before next`
  - `[Tournament][Round 1 Ideas] Parallel start/complete`
- Stage outcomes:
  - `[Tournament][Round 1] ... succeeded/failed`
  - `[Tournament][Judge] Ranking completed/failed`
  - `[Tournament][Follow-up] ... succeeded/failed`

### Client logs (`NEXT_PUBLIC_UI_DEBUG_LOGS`)

Printed in browser console by `desktop/app/page.tsx`.

- Incoming SSE events:
  - `[SSE] Received event: agent_start|agent_message|agent_error|retry|done`
- Typing state tracking:
  - `[Typing] Active: ...`
  - `[Typing] Active (N): ...`
  - `[Typing] Clearing active typing state: <reason>`

This split helps isolate where time is being spent:
- Server log moving but no UI update: client/SSE rendering issue
- UI shows active typing but no server stage progress: model/provider latency
- No server progress after a stage start: likely waiting on current sequential participant

---

## Supported AI Providers

- OpenAI (GPT-4o, o1, etc.)
- Anthropic (Claude Sonnet, Opus, Haiku)
- Google (Gemini 2.0, 2.5)
- DeepSeek (Chat, R1)
- xAI (Grok 2, 3, 4)
- Moonshot (Kimi K2)
