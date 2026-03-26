/**
 * Tauri Bridge - TypeScript bindings for Tauri commands
 * Enables communication between the Next.js frontend and Tauri backend
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isMobile } from './platform';

// Types matching the Rust structs
export interface RunnerMessage {
  provider: string;
  prompt: string;
  systemPrompt?: string;
}

export interface RunnerResponse {
  provider: string;
  content: string;
  success: boolean;
  error?: string;
}

export interface RunnerStatus {
  provider: string;
  isReady: boolean;
  isAuthenticated: boolean;
  error?: string;
}

export type WebUIProvider = 'chatgpt' | 'claude' | 'gemini' | 'deepseek' | 'grok' | 'perplexity' | 'kimi' | 'zai';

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

/**
 * Check if running inside Tauri
 */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI__' in window;
}

/**
 * Create a hidden webview window for a provider
 */
export async function createRunnerWindow(provider: WebUIProvider): Promise<boolean> {
  if (!isTauri()) {
    console.warn('Tauri not available - running in browser mode');
    return false;
  }
  
  const url = PROVIDER_URLS[provider];
  return await invoke<boolean>('create_runner_window', { provider, url });
}

/**
 * Show a runner window (for user login)
 */
export async function showRunnerWindow(provider: WebUIProvider): Promise<boolean> {
  if (!isTauri()) return false;
  return await invoke<boolean>('show_runner_window', { provider });
}

/**
 * Hide a runner window
 */
export async function hideRunnerWindow(provider: WebUIProvider): Promise<boolean> {
  if (!isTauri()) return false;
  return await invoke<boolean>('hide_runner_window', { provider });
}

/**
 * Execute JavaScript in a runner window
 */
export async function executeInRunner(provider: WebUIProvider, script: string): Promise<void> {
  if (!isTauri()) {
    throw new Error('Tauri not available');
  }
  await invoke('execute_in_runner', { provider, script });
}

/**
 * Close a runner window
 */
export async function closeRunnerWindow(provider: WebUIProvider): Promise<boolean> {
  if (!isTauri()) return false;
  return await invoke<boolean>('close_runner_window', { provider });
}

/**
 * Get list of active runner windows
 */
export async function listRunnerWindows(): Promise<string[]> {
  if (!isTauri()) return [];
  return await invoke<string[]>('list_runner_windows');
}

/**
 * Get provider URL from Tauri backend
 */
export async function getProviderUrl(provider: WebUIProvider): Promise<string | null> {
  if (!isTauri()) return PROVIDER_URLS[provider] || null;
  return await invoke<string | null>('get_provider_url', { provider });
}

/**
 * Initialize all runner windows
 */
export async function initializeRunners(providers: WebUIProvider[] = ['chatgpt', 'claude', 'gemini']): Promise<void> {
  if (!isTauri()) {
    console.warn('Tauri not available - Web UI mode disabled');
    return;
  }
  
  for (const provider of providers) {
    try {
      await createRunnerWindow(provider);
      console.log(`Runner window created for ${provider}`);
    } catch (error) {
      console.error(`Failed to create runner for ${provider}:`, error);
    }
  }
}

/**
 * Inject runner script into a provider window
 * Uses original DOM-based runners for reliability
 */
export async function injectRunnerScript(provider: WebUIProvider): Promise<void> {
  // Import original DOM-based runner scripts
  let script: string;
  
  switch (provider) {
    case 'chatgpt':
      script = (await import('./runners/chatgpt')).CHATGPT_INJECTION_SCRIPT;
      break;
    case 'claude':
      script = (await import('./runners/claude')).CLAUDE_INJECTION_SCRIPT;
      break;
    case 'gemini':
      script = (await import('./runners/gemini')).GEMINI_INJECTION_SCRIPT;
      break;
    case 'deepseek':
    case 'grok':
    case 'perplexity':
    case 'kimi':
    case 'zai':
      // For new providers, use interceptors as fallback
      const interceptors = await import('./interceptors');
      script = interceptors.getInterceptorScript(provider);
      break;
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
  
  await executeInRunner(provider, script);
}

/**
 * Start a new conversation in the provider's web UI
 */
export async function startNewConversation(provider: WebUIProvider): Promise<void> {
  if (!isTauri()) return;
  
  try {
    await createRunnerWindow(provider);
    await injectRunnerScript(provider);
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    // Use runner global name (original DOM-based approach)
    const script = `
      (async () => {
        const runner = window.__${provider}Runner;
        if (runner && runner.startNewConversation) {
          await runner.startNewConversation();
        }
      })();
    `;
    await executeInRunner(provider, script);
    await new Promise(resolve => setTimeout(resolve, 1000));
  } catch (error) {
    console.error(`Failed to start new conversation for ${provider}:`, error);
  }
}

/**
 * Send a message to a provider and get the response
 * Uses Tauri events for proper bidirectional IPC
 * @param isNewConversation - If true, starts a new conversation first
 */
export async function sendMessageToProvider(
  provider: WebUIProvider,
  prompt: string,
  systemPrompt?: string,
  isNewConversation: boolean = false
): Promise<RunnerResponse> {
  if (!isTauri()) {
    return {
      provider,
      content: '',
      success: false,
      error: 'Tauri not available - Web UI mode requires the desktop app',
    };
  }
  
  // Web UI mode not available on mobile
  if (isMobile()) {
    return {
      provider,
      content: '',
      success: false,
      error: 'Web UI mode is not available on mobile - use API mode instead',
    };
  }
  
  try {
    // Ensure runner window exists
    await createRunnerWindow(provider);
    
    // Inject the runner script (idempotent)
    await injectRunnerScript(provider);
    
    // Wait for page to be ready
    await new Promise(resolve => setTimeout(resolve, 1500));
    
    // Start new conversation if requested
    if (isNewConversation) {
      await startNewConversation(provider);
    }
    
    // Build the full prompt
    const fullPrompt = systemPrompt 
      ? `${systemPrompt}\n\nNow respond to: ${prompt}`
      : prompt;
    
    // Create a promise that resolves when we receive the response event
    const responsePromise = new Promise<RunnerResponse>((resolve) => {
      let unlisten: UnlistenFn | null = null;
      
      // Set timeout (1 minute - reduce user waiting time)
      const timeoutId = setTimeout(() => {
        if (unlisten) unlisten();
        resolve({
          provider,
          content: '',
          success: false,
          error: 'Response timeout (1 minute)',
        });
      }, 60000);
      
      // Listen for response
      listen<RunnerResponse>('runner-response', (event) => {
        if (event.payload.provider === provider) {
          clearTimeout(timeoutId);
          if (unlisten) unlisten();
          resolve(event.payload);
        }
      }).then(fn => { unlisten = fn; });
    });
    
    // Execute the send message script
    // The runner will call window.__TAURI__.invoke('emit_runner_response', ...)
    const sendScript = `
      (async () => {
        try {
          const runner = window.__${provider}Runner;
          if (!runner) {
            // Emit error via Tauri
            if (window.__TAURI__) {
              await window.__TAURI__.core.invoke('emit_runner_response', {
                provider: '${provider}',
                content: '',
                success: false,
                error: 'Runner not initialized'
              });
            }
            return;
          }
          
          const response = await runner.sendMessage(${JSON.stringify(fullPrompt)});
          
          // Emit success via Tauri
          if (window.__TAURI__) {
            await window.__TAURI__.core.invoke('emit_runner_response', {
              provider: '${provider}',
              content: response || '',
              success: true,
              error: null
            });
          }
        } catch (e) {
          // Emit error via Tauri
          if (window.__TAURI__) {
            await window.__TAURI__.core.invoke('emit_runner_response', {
              provider: '${provider}',
              content: '',
              success: false,
              error: e.message || 'Unknown error'
            });
          }
        }
      })();
    `;
    
    await executeInRunner(provider, sendScript);
    
    // Wait for response event
    return await responsePromise;
  } catch (error) {
    return {
      provider,
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Listen for runner status updates
 */
export async function onRunnerStatus(
  callback: (status: RunnerStatus) => void
): Promise<UnlistenFn> {
  if (!isTauri()) {
    return () => {};
  }
  return await listen<RunnerStatus>('runner-status', (event) => {
    callback(event.payload);
  });
}

/**
 * Check authentication status for a provider
 */
export async function checkProviderAuth(provider: WebUIProvider): Promise<boolean> {
  if (!isTauri()) return false;
  
  try {
    await createRunnerWindow(provider);
    await injectRunnerScript(provider);
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    // Execute auth check and emit status
    const checkScript = `
      (async () => {
        try {
          const runner = window.__${provider}Runner;
          if (!runner) {
            if (window.__TAURI__) {
              await window.__TAURI__.core.invoke('emit_runner_status', {
                provider: '${provider}',
                isReady: false,
                isAuthenticated: false,
                error: 'Runner not initialized'
              });
            }
            return;
          }
          
          const isAuth = await runner.checkAuth();
          
          if (window.__TAURI__) {
            await window.__TAURI__.core.invoke('emit_runner_status', {
              provider: '${provider}',
              isReady: true,
              isAuthenticated: isAuth,
              error: null
            });
          }
        } catch (e) {
          if (window.__TAURI__) {
            await window.__TAURI__.core.invoke('emit_runner_status', {
              provider: '${provider}',
              isReady: false,
              isAuthenticated: false,
              error: e.message || 'Auth check failed'
            });
          }
        }
      })();
    `;
    
    await executeInRunner(provider, checkScript);
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// Puppeteer-based Functions (More Reliable Alternative)
// ============================================================================

/**
 * Connect to a provider using Puppeteer
 * Opens a browser window for the user to log in
 */
export async function connectWithPuppeteer(provider: WebUIProvider): Promise<{ connected: boolean; authenticated: boolean }> {
  try {
    const response = await fetch('/api/puppeteer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'connect', provider }),
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    
    return await response.json();
  } catch (error) {
    console.error(`[Puppeteer] Failed to connect to ${provider}:`, error);
    return { connected: false, authenticated: false };
  }
}

/**
 * Send a message using Puppeteer (more reliable than Tauri webview)
 */
export async function sendMessageWithPuppeteer(
  provider: WebUIProvider,
  prompt: string,
  systemPrompt?: string,
  isNewConversation: boolean = false
): Promise<RunnerResponse> {
  // Web UI mode not available on mobile
  if (isMobile()) {
    return {
      provider,
      content: '',
      success: false,
      error: 'Web UI mode is not available on mobile - use API mode instead',
    };
  }
  
  try {
    // Start new chat if requested
    if (isNewConversation) {
      await fetch('/api/puppeteer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'newChat', provider }),
      });
      await new Promise(r => setTimeout(r, 1000));
    }
    
    // Send the message
    const response = await fetch('/api/puppeteer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send', provider, prompt, systemPrompt }),
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    
    return await response.json();
  } catch (error) {
    console.error(`[Puppeteer] Failed to send message to ${provider}:`, error);
    return {
      provider,
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Send a message with file attachment using Puppeteer
 */
export async function sendMessageWithPuppeteerAttachment(
  provider: WebUIProvider,
  prompt: string,
  file: File,
  systemPrompt?: string,
  isNewConversation: boolean = false
): Promise<RunnerResponse> {
  try {
    // Start new chat if requested
    if (isNewConversation) {
      await fetch('/api/puppeteer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'newChat', provider }),
      });
      await new Promise(r => setTimeout(r, 1000));
    }
    
    // Convert file to base64
    const arrayBuffer = await file.arrayBuffer();
    const base64 = btoa(
      new Uint8Array(arrayBuffer).reduce((data, byte) => data + String.fromCharCode(byte), '')
    );
    
    // Send the message with attachment
    const response = await fetch('/api/puppeteer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        action: 'sendWithAttachment', 
        provider, 
        prompt, 
        systemPrompt,
        attachmentBase64: base64,
        attachmentName: file.name,
      }),
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    
    return await response.json();
  } catch (error) {
    console.error(`[Puppeteer] Failed to send message with attachment to ${provider}:`, error);
    return {
      provider,
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Check authentication status using Puppeteer
 */
export async function checkAuthWithPuppeteer(provider: WebUIProvider): Promise<boolean> {
  try {
    const response = await fetch('/api/puppeteer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'checkAuth', provider }),
    });
    
    if (!response.ok) return false;
    
    const result = await response.json();
    return result.authenticated ?? false;
  } catch {
    return false;
  }
}

/**
 * Close a Puppeteer session
 */
export async function closePuppeteerSession(provider: WebUIProvider): Promise<void> {
  try {
    await fetch('/api/puppeteer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'close', provider }),
    });
  } catch (error) {
    console.error(`[Puppeteer] Failed to close session for ${provider}:`, error);
  }
}

/**
 * Get status of all Puppeteer sessions
 */
export async function getPuppeteerStatus(): Promise<Record<string, { ready: boolean; authenticated: boolean }>> {
  try {
    const response = await fetch('/api/puppeteer');
    if (!response.ok) return {};
    return await response.json();
  } catch {
    return {};
  }
}
