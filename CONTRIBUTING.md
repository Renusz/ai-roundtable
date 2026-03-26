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

## Making Changes

1. Fork the repo and create a branch from `main`
2. Use descriptive branch names: `feat/council-mode`, `fix/streaming-bug`
3. Write clear commit messages
4. Keep PRs focused on a single change
5. Run `npm run lint` before submitting

## Pull Request Process

1. Update documentation if your change affects usage
2. Ensure the app builds without errors (`npm run build`)
3. Describe what your PR does and how to test it
4. Link any related issues

## Reporting Bugs

Open an issue with:
- Steps to reproduce
- Expected vs actual behavior
- Your environment (OS, Node version, browser)

## Code Style

- TypeScript with strict mode
- ESLint config is included — run `npm run lint`
- Use existing patterns from the codebase

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
