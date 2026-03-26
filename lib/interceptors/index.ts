/**
 * Network Interceptors Index
 * 
 * Central export for all provider interceptors.
 * These replace the old DOM-based runners with network interception.
 */

export * from './types';

export { CHATGPT_CONFIG, getChatGPTInterceptorScript } from './chatgpt';
export { CLAUDE_CONFIG, getClaudeInterceptorScript } from './claude';
export { GEMINI_CONFIG, getGeminiInterceptorScript } from './gemini';
export { DEEPSEEK_CONFIG, getDeepSeekInterceptorScript } from './deepseek';
export { GROK_CONFIG, getGrokInterceptorScript } from './grok';

import { getChatGPTInterceptorScript } from './chatgpt';
import { getClaudeInterceptorScript } from './claude';
import { getGeminiInterceptorScript } from './gemini';
import { getDeepSeekInterceptorScript } from './deepseek';
import { getGrokInterceptorScript } from './grok';

// All supported Web UI providers
export const WEBUI_PROVIDERS = ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'perplexity', 'kimi', 'zai'] as const;
export type WebUIProvider = typeof WEBUI_PROVIDERS[number];

// Provider URLs
export const PROVIDER_URLS: Record<WebUIProvider, string> = {
  chatgpt: 'https://chat.openai.com',
  claude: 'https://claude.ai',
  gemini: 'https://gemini.google.com/app',
  deepseek: 'https://chat.deepseek.com',
  grok: 'https://grok.x.ai',
  perplexity: 'https://www.perplexity.ai',
  kimi: 'https://www.kimi.com/en',
  zai: 'https://chat.z.ai/',
};

// Provider display names
export const PROVIDER_NAMES: Record<WebUIProvider, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  grok: 'Grok',
  perplexity: 'Perplexity',
  kimi: 'Kimi',
  zai: 'Z.AI',
};

// Provider colors
export const PROVIDER_COLORS: Record<WebUIProvider, string> = {
  chatgpt: '#10a37f',
  claude: '#d97706',
  gemini: '#4285f4',
  deepseek: '#6366f1',
  grok: '#000000',
  perplexity: '#20b8cd',
  kimi: '#6f57ff',
  zai: '#2563eb',
};

/**
 * Get the injection script for a provider
 */
export function getInterceptorScript(provider: WebUIProvider): string {
  switch (provider) {
    case 'chatgpt':
      return getChatGPTInterceptorScript();
    case 'claude':
      return getClaudeInterceptorScript();
    case 'gemini':
      return getGeminiInterceptorScript();
    case 'deepseek':
      return getDeepSeekInterceptorScript();
    case 'grok':
      return getGrokInterceptorScript();
    case 'perplexity':
      // No network interceptor yet; Puppeteer provider is used in production path.
      return '';
    case 'kimi':
      // No network interceptor yet; Puppeteer provider is used in production path.
      return '';
    case 'zai':
      // No network interceptor yet; Puppeteer provider is used in production path.
      return '';
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

/**
 * Get the global interceptor name for a provider
 */
export function getInterceptorName(provider: WebUIProvider): string {
  return `__${provider}Interceptor`;
}
