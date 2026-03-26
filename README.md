# AI Roundtable

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A multi-agent AI group chat orchestrator. Run conversations with multiple LLM models simultaneously — they can debate, collaborate, and build on each other's ideas.

<!-- ![Screenshot](docs/screenshot.png) -->

## Features

- **Multi-agent conversations** — Add multiple AI models to a single chat and watch them interact
- **Conversation modes** — Sequential, parallel, council, red team, courtroom, tournament, and more
- **Dual provider modes** — Use the OpenRouter API directly, or automate provider web UIs via Puppeteer
- **Real-time streaming** — SSE-based token streaming with live typing indicators
- **Cost tracking** — Per-message token usage and cost display
- **Model variants** — Free, thinking, online, nitro, and other OpenRouter variants
- **Local database** — SQLite via Prisma, all data stays on your machine
- **Desktop app** — Optional Tauri wrapper for a native experience

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 19 + Next.js 16 |
| Styling | Tailwind CSS 4 |
| Backend | Next.js API Routes |
| Database | SQLite via Prisma |
| LLM Provider | OpenRouter API |
| Web Automation | Puppeteer Core |
| Desktop | Tauri 2.9 |

## Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [OpenRouter API key](https://openrouter.ai/keys)
- [Rust toolchain](https://rustup.rs/) (only for Tauri desktop builds)

## Quick Start

```bash
# Clone the repo
git clone https://github.com/Renusz/ai-roundtable.git
cd ai-roundtable

# Install dependencies
npm install

# Set up environment
cp .env.example .env
# Edit .env and add your OpenRouter API key

# Initialize database
npx prisma generate
npx prisma db push

# Start development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

## Desktop Build (Tauri)

```bash
# Development
npm run tauri:dev

# Production build
npm run tauri:build
```

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | SQLite path (default: `file:./dev.db`) |
| `OPENROUTER_API_KEY` | Yes | Your OpenRouter API key |
| `NEXT_PUBLIC_PUPPETEER_STATUS_POLL_MS` | No | Web UI poll interval in ms |
| `RUN_DEBUG` | No | Enable server-side debug logging |
| `NEXT_PUBLIC_UI_DEBUG_LOGS` | No | Enable client-side debug logging |

## Project Structure

```
├── app/                # Next.js pages and API routes
│   ├── api/            # Backend endpoints (chats, models, run, puppeteer)
│   └── components/     # Page-specific components
├── components/         # Shared React components
│   └── ui/             # shadcn/ui primitives
├── lib/                # Core logic
│   ├── interceptors/   # Provider-specific API interceptors
│   ├── puppeteer/      # Web UI automation
│   └── runners/        # Agent execution runners
├── prisma/             # Database schema and migrations
├── src-tauri/          # Tauri desktop wrapper (Rust)
└── public/             # Static assets
```

See [DOCUMENTATION.md](DOCUMENTATION.md) for detailed architecture docs.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

[MIT](LICENSE)
