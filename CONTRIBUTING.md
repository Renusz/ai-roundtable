# Contributing to AI Roundtable

Thanks for your interest in contributing! Here's how to get started.

## Development Setup

1. **Prerequisites**: Node.js 20+, npm, and optionally [Rust](https://rustup.rs/) for Tauri desktop builds
2. **Clone and install**:
   ```bash
   git clone https://github.com/Renusz/ai-roundtable.git
   cd ai-roundtable
   npm install
   ```
3. **Environment**: Copy `.env.example` to `.env` and add your [OpenRouter API key](https://openrouter.ai/keys)
4. **Database**: Run `npx prisma generate && npx prisma db push`
5. **Start**: `npm run dev` (web) or `npm run tauri:dev` (desktop)

## Project Layout

Understanding where things live will help you contribute effectively:

- **`app/page.tsx`** — Main page component with chat state and SSE streaming
- **`app/api/run/`** — Orchestration engine (thin dispatcher + pipeline modules)
- **`app/api/run/pipelines/`** — One file per orchestration mode (council, red-team, etc.)
- **`components/`** — Reusable UI components (ChatMessage, ModelSelector, ChatSettings, etc.)
- **`lib/`** — Core business logic, types, validation, prompt builders
- **`lib/__tests__/`** — Unit tests (Vitest)

## Making Changes

1. Fork the repo and create a branch from `main`
2. Use descriptive branch names: `feat/council-mode`, `fix/streaming-bug`
3. Write clear commit messages
4. Keep PRs focused on a single change
5. Run linting and tests before submitting:
   ```bash
   npm run lint
   npm test
   ```

## Testing

We use [Vitest](https://vitest.dev/) for unit tests. Tests live in `lib/__tests__/`.

```bash
# Run all tests
npm test

# Watch mode (re-runs on file changes)
npm run test:watch
```

When adding new logic to `lib/`, please add corresponding tests. Follow the patterns in existing test files — they use `describe`/`it` blocks with standard Vitest assertions.

## Pull Request Process

1. Ensure all tests pass (`npm test`)
2. Ensure the app builds without errors (`npx tsc --noEmit`)
3. Update documentation if your change affects usage or architecture
4. Describe what your PR does and how to test it
5. Link any related issues

## Reporting Bugs

Open an issue with:
- Steps to reproduce
- Expected vs actual behavior
- Your environment (OS, Node version, browser)

## Code Style

- TypeScript with strict mode enabled
- ESLint config is included — run `npm run lint`
- Use existing patterns from the codebase
- Prefer named exports over default exports for components
- Use icon libraries (`@tabler/icons-react`, `lucide-react`) instead of inline SVGs
- Keep shared utilities in `lib/shared-utils.ts` rather than duplicating across files

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
