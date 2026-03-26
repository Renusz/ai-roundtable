/**
 * Web UI Runner Types
 * Shared types for DOM automation runners
 */

export type WebUIProvider = 'chatgpt' | 'claude' | 'gemini' | 'deepseek' | 'grok' | 'perplexity' | 'kimi' | 'zai';

export interface RunnerConfig {
  provider: WebUIProvider;
  displayName: string;
  color: string;
  systemPrompt: string;
}

export interface RunnerMessage {
  provider: WebUIProvider;
  prompt: string;
  systemPrompt?: string;
  isFirstMessage?: boolean;
}

export interface RunnerResponse {
  provider: WebUIProvider;
  content: string;
  success: boolean;
  error?: string;
  timestamp: number;
}

export interface RunnerStatus {
  provider: WebUIProvider;
  isReady: boolean;
  isAuthenticated: boolean;
  isResponding: boolean;
  error?: string;
}

/**
 * Base interface for Web UI runners
 * Each provider (ChatGPT, Claude, Gemini) implements this interface
 */
export interface WebUIRunner {
  provider: WebUIProvider;
  
  /**
   * Check if the user is logged into this provider
   */
  checkAuthentication(): Promise<boolean>;
  
  /**
   * Send a message and wait for the response
   * @param prompt The message to send
   * @param systemPrompt Optional system prompt to prepend (for first message)
   */
  sendMessage(prompt: string, systemPrompt?: string): Promise<string>;
  
  /**
   * Get the latest assistant response from the page
   */
  getLatestResponse(): Promise<string>;
  
  /**
   * Check if the AI is currently generating a response
   */
  isGenerating(): Promise<boolean>;
  
  /**
   * Wait for generation to complete
   * @param timeout Maximum time to wait in ms
   */
  waitForCompletion(timeout?: number): Promise<void>;
  
  /**
   * Start a new conversation (if possible)
   */
  startNewConversation(): Promise<void>;
}

/**
 * Selector configuration for a provider
 * Uses arrays of selectors for fallback support
 */
export interface ProviderSelectors {
  // Input elements
  textArea: string[];
  sendButton: string[];
  
  // Message elements
  assistantMessage: string[];
  userMessage: string[];
  
  // State indicators
  loadingIndicator: string[];
  
  // Auth detection
  loginRequired: string[];
  loggedIn: string[];
  
  // New chat
  newChatButton: string[];
}

/**
 * Default runner settings
 */
export const RUNNER_DEFAULTS = {
  responseTimeout: 120000, // 2 minutes max wait for response
  pollInterval: 500,       // Check every 500ms
  typingDelay: 50,         // Delay between keystrokes for natural typing
  maxRetries: 3,           // Retry failed operations
} as const;

/**
 * Provider display configuration
 */
export const PROVIDER_CONFIG: Record<WebUIProvider, { displayName: string; color: string; url: string }> = {
  chatgpt: {
    displayName: 'ChatGPT',
    color: '#10a37f',
    url: 'https://chat.openai.com',
  },
  claude: {
    displayName: 'Claude',
    color: '#d97706',
    url: 'https://claude.ai',
  },
  gemini: {
    displayName: 'Gemini',
    color: '#4285f4',
    url: 'https://gemini.google.com/app',
  },
  deepseek: {
    displayName: 'DeepSeek',
    color: '#6366f1',
    url: 'https://chat.deepseek.com',
  },
  grok: {
    displayName: 'Grok',
    color: '#000000',
    url: 'https://grok.x.ai',
  },
  perplexity: {
    displayName: 'Perplexity',
    color: '#20b8cd',
    url: 'https://www.perplexity.ai',
  },
  kimi: {
    displayName: 'Kimi',
    color: '#6f57ff',
    url: 'https://www.kimi.com/en',
  },
  zai: {
    displayName: 'Z.AI',
    color: '#2563eb',
    url: 'https://chat.z.ai/',
  },
};
