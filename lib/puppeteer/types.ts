/**
 * Puppeteer Service Types
 */

export interface ProviderSession {
  provider: string;
  browser: import('puppeteer-core').Browser | null;
  page: import('puppeteer-core').Page | null;
  isAuthenticated: boolean;
  lastActivity: number;
}

export interface SendMessageRequest {
  provider: string;
  prompt: string;
  systemPrompt?: string;
  attachmentPath?: string; // Path to file to attach (for Web UI mode)
}

export interface SendMessageResponse {
  provider: string;
  content: string;
  success: boolean;
  error?: string;
}

export interface AuthStatus {
  provider: string;
  isAuthenticated: boolean;
  needsLogin: boolean;
}

export const PROVIDER_URLS: Record<string, string> = {
  chatgpt: 'https://chatgpt.com/',
  claude: 'https://claude.ai/new',
  gemini: 'https://gemini.google.com/app',
  deepseek: 'https://chat.deepseek.com/',
  grok: 'https://grok.x.ai/',
  perplexity: 'https://www.perplexity.ai/',
  kimi: 'https://www.kimi.com/en',
  zai: 'https://chat.z.ai/',
};

export const PROVIDER_NAMES: Record<string, string> = {
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  grok: 'Grok',
  perplexity: 'Perplexity',
  kimi: 'Kimi',
  zai: 'Z.AI',
};
