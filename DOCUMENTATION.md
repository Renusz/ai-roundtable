# AI Roundtable - Architecture Documentation

## Overview

**AI Roundtable** is a Next.js web application that enables users to have conversations with multiple AI models simultaneously, creating a "group chat" experience where different LLMs can debate, discuss, or collaborate on topics. It supports two provider modes: **API mode** (OpenRouter) and **Web UI mode** (Puppeteer automation).

---

## Tech Stack

| Layer              | Technology                  | Version          |
| ------------------ | --------------------------- | ---------------- |
| **Frontend**       | React + Next.js             | 16.1.6 / 19.2.3 |
| **Styling**        | Tailwind CSS                | 4.x              |
| **Backend**        | Next.js API Routes          | Built-in         |
| **Database**       | SQLite via Prisma           | 6.19.1           |
| **LLM Provider**   | OpenRouter API              | SDK 0.3.11       |
| **Markdown**       | react-markdown + remark-gfm | 10.1.0           |
| **Code Highlight** | react-syntax-highlighter    | 16.1.0           |
| **Icons**          | Tabler Icons + Lucide React | Current          |
| **Animations**     | Framer Motion               | 12.26            |
| **Validation**     | Zod                         | 4.3.5            |
| **Automation**     | Puppeteer Core              | 24.35            |
| **Testing**        | Vitest                      | 4.x              |
| **Desktop**        | Tauri                       | 2.9              |

---

## Database Schema

Four Prisma models stored in SQLite:

| Model     | Purpose                                                              |
| --------- | -------------------------------------------------------------------- |
| `Chat`    | Conversation container with title, timestamps, policy, folder        |
| `Agent`   | AI model config (modelId, displayName, systemPrompt, color, enabled) |
| `Message` | Chat content with speaker info, tokens, cost, reasoning, highlights  |
| `Run`     | Execution record (trigger type, round count)                         |

---

## API Routes

| Endpoint                          | Methods            | Purpose                                                  |
| --------------------------------- | ------------------ | -------------------------------------------------------- |
| `/api/chats`                      | GET, POST          | List/create chats                                        |
| `/api/chats/[id]`                 | GET, PATCH, DELETE  | Single chat CRUD                                         |
| `/api/chats/[id]/messages/[msgId]`| DELETE             | Delete individual messages                               |
| `/api/chats/organize`             | PATCH              | Bulk operations (move, pin, delete)                      |
| `/api/models`                     | GET                | Fetch OpenRouter models (5-min cache)                    |
| `/api/credits`                    | GET                | Check OpenRouter balance                                 |
| `/api/run`                        | POST               | Orchestration engine with SSE streaming                  |
| `/api/puppeteer`                  | GET, POST          | Web UI automation (connect/send/checkAuth/newChat/close) |
| `/api/webui-message`              | POST               | Persist Web UI user/agent messages                       |
| `/api/summarize`                  | POST               | Summarize message blocks                                 |
| `/api/import`                     | POST               | Import chats from JSON                                   |
| `/api/highlights`                 | GET, POST, DELETE   | Highlight management                                     |
| `/api/health`                     | GET                | Health check                                             |

### Run Endpoint Architecture

The `/api/run` endpoint uses a modular pipeline architecture. The main `route.ts` acts as a thin dispatcher (~270 lines) that:

1. Parses and validates the incoming request
2. Sets up the SSE stream
3. Persists the user message and upserts agents in the database
4. Delegates to the appropriate pipeline based on `policy.mode`

Pipeline modules live in `app/api/run/pipelines/`:

| Module               | Mode               | Process                                          |
| -------------------- | ------------------ | ------------------------------------------------ |
| `standard.ts`        | nRoundsThenPause   | N rounds of agent responses (sequential/parallel/natural/pooled) |
| `council.ts`         | council            | Opinions → Peer review → Chairman synthesis      |
| `diverge-converge.ts`| divergeConverge    | Independent answers → Synthesizer merges          |
| `red-team.ts`        | redTeam            | Builder → Critique → Revision → Judge            |
| `courtroom.ts`       | courtroom          | Witness → Defense → Prosecution → Rebuttals → Verdict |
| `tournament.ts`      | tournament         | Ideas → Judge ranking → Follow-up responses      |

Supporting modules in `app/api/run/`:

| Module               | Purpose                                           |
| -------------------- | ------------------------------------------------- |
| `openrouter.ts`      | OpenRouter API caller, response parsing, streaming |
| `agent-selection.ts` | Natural and pooled agent selection strategies      |
| `prompt-builder.ts`  | System prompt and transcript building              |
| `model-cooldown.ts`  | Rate limit tracking and model cooldown cache       |
| `sse.ts`             | SSE event encoding and stream management           |

### SSE Events

| Event                  | Purpose                                      |
| ---------------------- | -------------------------------------------- |
| `user_confirmed`       | User message saved                           |
| `agent_start`          | Agent beginning response                     |
| `agent_token`          | Streaming token update (standard mode)       |
| `agent_message`        | Complete agent response with token usage      |
| `agent_error`          | Agent-level error                            |
| `retry`                | OpenRouter retry notice (attempt/delay)       |
| `council_stage`        | Council pipeline stage progress              |
| `council_stage_complete` | Council stage finished                     |
| `council_review`       | Individual review result                     |
| `council_final`        | Chairman's final synthesis                   |
| `council_complete`     | Council mode finished                        |
| `done`                 | Entire run completed                         |

---

## Frontend Components

### Page Components

| Component            | File                    | Purpose                                                  |
| -------------------- | ----------------------- | -------------------------------------------------------- |
| `Home`               | `app/page.tsx`          | Root page, wraps HomeContent in LanguageProvider         |
| `HomeContent`        | `app/page.tsx`          | Main orchestrator: chat state, SSE streaming, UI layout  |
| `ApiKeyModal`        | `app/components/`       | Onboarding modal for OpenRouter API key                  |

### Shared Components

| Component            | File                          | Purpose                                              |
| -------------------- | ----------------------------- | ---------------------------------------------------- |
| `ChatMessageItem`    | `components/ChatMessage.tsx`  | Message bubble with markdown, syntax highlighting    |
| `ModelSelector`      | `components/ModelSelector.tsx`| Two-level provider → model picker with filters        |
| `ChatSettings`       | `components/ChatSettings.tsx` | Orchestration mode, response style, pipeline config  |
| `AgentPanel`         | `components/AgentPanel.tsx`   | Agent config: name, color, prompt, variant, mute     |
| `AgentsCollapsible`  | `components/AgentPanel.tsx`   | Expandable wrapper for agent list                    |
| `CreditsWidget`      | `components/CreditsWidget.tsx`| OpenRouter balance/usage display                     |
| `Toast`              | `components/Toast.tsx`        | Error notifications (auto-dismiss 3s)                |
| `ChatList`           | `components/ChatList.tsx`     | Sidebar with search, pin, folder organization        |
| `SettingsModal`      | `components/SettingsModal.tsx`| Language, theme, data management, spend cap          |
| `WebUIAgentPicker`   | `components/WebUIAgentPicker.tsx` | Web UI provider picker + login status            |
| `ProviderModeToggle` | `components/ProviderModeToggle.tsx` | API ↔ Web UI mode switch                      |
| `AppTour`            | `components/AppTour.tsx`      | Interactive onboarding walkthrough                   |
| `HyraxMascot`        | `components/HyraxMascot.tsx`  | Animated mascot character                            |

---

## Core Library Modules

| Module                  | Purpose                                                    |
| ----------------------- | ---------------------------------------------------------- |
| `lib/types.ts`          | All shared TypeScript definitions and default constants    |
| `lib/validation.ts`     | Zod schemas for API request validation                     |
| `lib/pipeline-prompts.ts` | Prompt builders for all orchestration modes              |
| `lib/openrouter-client.ts` | Client-side OpenRouter API with streaming and retry     |
| `lib/shared-utils.ts`   | Common utilities (`sleep`, `asRecord`)                     |
| `lib/logo-resolver.ts`  | Provider logo path resolver with keyword matching          |
| `lib/reasoning.ts`      | Extract reasoning/thinking from LLM responses              |
| `lib/response-length.ts`| Response length preference system                          |
| `lib/chat-policy.ts`    | Policy normalization, serialization, parsing               |
| `lib/spend-cap.ts`      | Daily spending limit tracking                              |
| `lib/model-utils.ts`    | Model classification (coding-only detection)               |
| `lib/presets.ts`         | Orchestration mode preset definitions                     |
| `lib/export-utils.ts`   | Chat export (Markdown, JSON, SRT, VTT, HTML, highlights)  |
| `lib/api-utils.ts`      | Fetch with retry, circuit breaker, correlation IDs         |
| `lib/client-utils.ts`   | Client-side fetch helpers, SSE reader, debounce/throttle   |
| `lib/api-key.ts`        | API key storage, validation, secure migration              |
| `lib/data-service.ts`   | Unified data access layer (server API or IndexedDB)        |
| `lib/local-db.ts`       | IndexedDB client-side storage (mobile/offline)             |
| `lib/feature-gates.ts`  | Feature definitions with Pro/Free classification           |

### Web UI Automation

| Module                         | Purpose                                         |
| ------------------------------ | ----------------------------------------------- |
| `lib/puppeteer/service.ts`     | Browser session management                      |
| `lib/puppeteer/providers/*.ts` | Provider-specific Puppeteer handlers (8 providers) |
| `lib/interceptors/*.ts`        | Network interception scripts for Web UIs        |
| `lib/webui-chat-state.ts`      | Web UI message state management                 |
| `lib/webui-prompt-builder.ts`  | Web UI prompt templating                        |
| `lib/webui-orchestration.ts`   | Web UI provider selection and role assignment    |
| `lib/tauri-bridge.ts`          | Tauri IPC bridge for desktop                    |

---

## Conversation Modes

| Mode                     | Behavior                                                       |
| ------------------------ | -------------------------------------------------------------- |
| `nRoundsThenPause`       | Agents debate for N rounds, then pause                         |
| `userRequiredEveryRound` | Exactly 1 round per user message                               |
| `council`                | Opinions → Review → Final synthesis                            |
| `divergeConverge`        | Independent answers → Synthesis                                |
| `redTeam`                | Builder → Critique → Revision → Judge (optional)               |
| `courtroom`              | Witness → Defense → Prosecution → Rebuttals → Judge            |
| `tournament`             | Round 1 ideas → Judge ranking → Participant follow-up          |

### Agent Order

| Mode         | Behavior                                                                 |
| ------------ | ------------------------------------------------------------------------ |
| `sequential` | Agents respond one-by-one, seeing each other's responses                 |
| `parallel`   | All agents respond simultaneously (faster)                               |
| `natural`    | @mention + talkativeness decide who speaks, deterministic ordering        |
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

### Web UI Role Assignment

When in Web UI mode and a pipeline is selected, Chat Settings shows a role assignment panel. You can pick which provider plays each role (Builder/Red Team/Judge/etc). If left blank, provider order is used as a fallback. The choices are stored in the existing policy fields (e.g., `redTeamSettings.builderModelId`) and can be set to provider ids like `chatgpt`, `claude`, `gemini`, `deepseek`, `grok`.

### Web UI Prompt Structure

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

## Testing

The project uses [Vitest](https://vitest.dev/) for unit testing. Test files live in `lib/__tests__/`.

```bash
# Run all tests
npm test

# Watch mode during development
npm run test:watch
```

Current test coverage:

| Test File                   | Covers                                           |
| --------------------------- | ------------------------------------------------ |
| `validation.test.ts`        | Zod schemas: AgentConfig, ChatPolicy, RunRequest |
| `reasoning.test.ts`         | Reasoning extraction, merging, text parsing      |
| `chat-policy.test.ts`       | Policy normalization, serialization, parsing     |
| `spend-cap.test.ts`         | Daily spend tracking and limits                  |
| `response-length.test.ts`   | Length resolution, clamping, prompt instructions  |
| `logo-resolver.test.ts`     | Provider logo path matching                      |
| `shared-utils.test.ts`      | sleep, asRecord utilities                        |
| `model-utils.test.ts`       | Coding-only model detection                      |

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

## Logging and Debugging

Enable debug logging with environment variables:

```env
RUN_DEBUG="true"
NEXT_PUBLIC_UI_DEBUG_LOGS="true"
```

### Server logs (`RUN_DEBUG`)

Printed in terminal by the pipeline modules in `app/api/run/`.

- Pipeline stage execution progress
- Tournament order (sequential/parallel)
- Stage outcomes (succeeded/failed)
- OpenRouter API call details

### Client logs (`NEXT_PUBLIC_UI_DEBUG_LOGS`)

Printed in browser console by `app/page.tsx`.

- Incoming SSE events: `agent_start`, `agent_message`, `agent_error`, `retry`, `done`
- Typing state tracking and clearing
- Provider mode changes

This split helps isolate where time is being spent:
- Server log moving but no UI update → client/SSE rendering issue
- UI shows active typing but no server stage progress → model/provider latency
- No server progress after a stage start → likely waiting on current sequential participant

---

## Supported AI Providers

- OpenAI (GPT-4o, o1, etc.)
- Anthropic (Claude Sonnet, Opus, Haiku)
- Google (Gemini 2.0, 2.5)
- DeepSeek (Chat, R1)
- xAI (Grok 2, 3, 4)
- Moonshot (Kimi K2)
- Perplexity
- Z.AI (GLM)
