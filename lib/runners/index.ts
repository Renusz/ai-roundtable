/** @deprecated Use lib/puppeteer/ providers instead. */

/**
 * Web UI Runners - Index
 * Exports all runners and provides a unified factory
 */

export * from './types';
export { ChatGPTRunner, CHATGPT_SELECTORS, CHATGPT_INJECTION_SCRIPT } from './chatgpt';
export { ClaudeRunner, CLAUDE_SELECTORS, CLAUDE_INJECTION_SCRIPT } from './claude';
export { GeminiRunner, GEMINI_SELECTORS, GEMINI_INJECTION_SCRIPT } from './gemini';

import type { WebUIProvider, WebUIRunner } from './types';
import { ChatGPTRunner } from './chatgpt';
import { ClaudeRunner } from './claude';
import { GeminiRunner } from './gemini';

/**
 * Get runner class for a provider
 */
export function getRunnerClass(provider: WebUIProvider): new () => WebUIRunner {
  switch (provider) {
    case 'chatgpt':
      return ChatGPTRunner;
    case 'claude':
      return ClaudeRunner;
    case 'gemini':
      return GeminiRunner;
    case 'deepseek':
    case 'grok':
    case 'perplexity':
    case 'kimi':
    case 'zai':
      throw new Error(`Provider ${provider} uses interceptor/Puppeteer path, not DOM runner`);
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

/**
 * Create a runner instance for a provider
 */
export function createRunner(provider: WebUIProvider): WebUIRunner {
  const RunnerClass = getRunnerClass(provider);
  return new RunnerClass();
}

/**
 * Get injection script for a provider
 */
export function getInjectionScript(provider: WebUIProvider): string {
  switch (provider) {
    case 'chatgpt':
      return (async () => (await import('./chatgpt')).CHATGPT_INJECTION_SCRIPT)() as unknown as string;
    case 'claude':
      return (async () => (await import('./claude')).CLAUDE_INJECTION_SCRIPT)() as unknown as string;
    case 'gemini':
      return (async () => (await import('./gemini')).GEMINI_INJECTION_SCRIPT)() as unknown as string;
    case 'deepseek':
    case 'grok':
    case 'perplexity':
    case 'kimi':
    case 'zai':
      return '';
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

import { CHATGPT_INJECTION_SCRIPT } from './chatgpt';
import { CLAUDE_INJECTION_SCRIPT } from './claude';
import { GEMINI_INJECTION_SCRIPT } from './gemini';

/**
 * All injection scripts mapped by provider
 */
export const INJECTION_SCRIPTS: Record<WebUIProvider, string> = {
  chatgpt: CHATGPT_INJECTION_SCRIPT,
  claude: CLAUDE_INJECTION_SCRIPT,
  gemini: GEMINI_INJECTION_SCRIPT,
  // These are now handled by the new interceptors in lib/interceptors/
  deepseek: '',
  grok: '',
  perplexity: '',
  kimi: '',
  zai: '',
};
