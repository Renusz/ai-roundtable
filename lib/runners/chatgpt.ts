/**
 * ChatGPT Web UI Runner
 * DOM automation for chat.openai.com
 * 
 * This script is injected into a hidden webview to automate ChatGPT interactions.
 */

import type { ProviderSelectors, WebUIRunner } from './types';
import { RUNNER_DEFAULTS } from './types';

/**
 * ChatGPT-specific selectors
 * These may need updating when OpenAI changes their UI
 */
export const CHATGPT_SELECTORS: ProviderSelectors = {
  // Input elements - multiple fallbacks for resilience
  textArea: [
    '#prompt-textarea',
    'textarea[data-testid="prompt-textarea"]',
    '[contenteditable="true"][data-placeholder]',
    'textarea[placeholder*="Message"]',
  ],
  
  sendButton: [
    'button[data-testid="send-button"]',
    'button[aria-label="Send prompt"]',
    'button[aria-label="Send message"]',
    'form button[type="submit"]',
  ],
  
  // Message containers
  assistantMessage: [
    '[data-message-author-role="assistant"]',
    '.agent-turn .markdown',
    '.message-content[data-role="assistant"]',
    '[data-testid*="assistant"]',
  ],
  
  userMessage: [
    '[data-message-author-role="user"]',
    '.user-turn',
    '.message-content[data-role="user"]',
  ],
  
  // Loading/streaming indicators
  loadingIndicator: [
    '.result-streaming',
    '[data-testid="send-button"][disabled]',
    '.animate-pulse',
    'button[aria-label="Stop generating"]',
  ],
  
  // Authentication detection
  loginRequired: [
    'button[data-testid="login-button"]',
    'a[href*="auth/login"]',
    '.login-container',
  ],
  
  loggedIn: [
    '#prompt-textarea',
    '[data-testid="profile-button"]',
    'button[aria-label="User menu"]',
  ],
  
  // New conversation
  newChatButton: [
    'a[href="/"]',
    'button[aria-label="New chat"]',
    '[data-testid="new-chat-button"]',
  ],
};

/**
 * Find first matching element from selector array
 */
function findElement(selectors: string[]): Element | null {
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (element) return element;
  }
  return null;
}

/**
 * Wait for an element to appear
 */
function waitForElement(selectors: string[], timeout: number = 10000): Promise<Element> {
  return new Promise((resolve, reject) => {
    const element = findElement(selectors);
    if (element) {
      resolve(element);
      return;
    }
    
    const observer = new MutationObserver(() => {
      const element = findElement(selectors);
      if (element) {
        observer.disconnect();
        resolve(element);
      }
    });
    
    observer.observe(document.body, { childList: true, subtree: true });
    
    setTimeout(() => {
      observer.disconnect();
      reject(new Error(`Timeout waiting for element: ${selectors.join(', ')}`));
    }, timeout);
  });
}

/**
 * Sleep for specified milliseconds
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Simulate typing text into an input
 */
async function typeText(element: Element, text: string): Promise<void> {
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
    element.focus();
    element.value = text;
    element.dispatchEvent(new Event('input', { bubbles: true }));
  } else if (element.getAttribute('contenteditable') === 'true') {
    (element as HTMLElement).focus();
    (element as HTMLElement).innerText = text;
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }
  
  // Small delay after typing
  await sleep(100);
}

/**
 * ChatGPT Runner Implementation
 */
export class ChatGPTRunner implements WebUIRunner {
  provider = 'chatgpt' as const;
  
  async checkAuthentication(): Promise<boolean> {
    // Check for login buttons (not authenticated)
    const loginElement = findElement(CHATGPT_SELECTORS.loginRequired);
    if (loginElement) return false;
    
    // Check for logged-in indicators
    const loggedInElement = findElement(CHATGPT_SELECTORS.loggedIn);
    return !!loggedInElement;
  }
  
  async sendMessage(prompt: string, systemPrompt?: string): Promise<string> {
    // Build the full message
    let fullMessage = prompt;
    if (systemPrompt) {
      fullMessage = `${systemPrompt}\n\nNow respond to: ${prompt}`;
    }
    
    // Find and fill the text area
    const textArea = await waitForElement(CHATGPT_SELECTORS.textArea);
    await typeText(textArea, fullMessage);
    
    // Click send button
    await sleep(200); // Wait for button to enable
    const sendButton = await waitForElement(CHATGPT_SELECTORS.sendButton);
    
    if (sendButton instanceof HTMLButtonElement && sendButton.disabled) {
      // Wait for button to be enabled
      await sleep(500);
    }
    
    (sendButton as HTMLElement).click();
    
    // Wait for response to complete
    await this.waitForCompletion();
    
    // Extract and return the response
    return this.getLatestResponse();
  }
  
  async getLatestResponse(): Promise<string> {
    const messages = document.querySelectorAll(
      CHATGPT_SELECTORS.assistantMessage.join(',')
    );
    
    if (messages.length === 0) {
      return '';
    }
    
    const lastMessage = messages[messages.length - 1];
    return (lastMessage as HTMLElement).innerText || lastMessage.textContent || '';
  }
  
  async isGenerating(): Promise<boolean> {
    const loadingElement = findElement(CHATGPT_SELECTORS.loadingIndicator);
    return !!loadingElement;
  }
  
  async waitForCompletion(timeout: number = RUNNER_DEFAULTS.responseTimeout): Promise<void> {
    const startTime = Date.now();
    const pollInterval = RUNNER_DEFAULTS.pollInterval;
    
    // First wait for generation to start
    await sleep(1000);
    
    while (Date.now() - startTime < timeout) {
      const isGenerating = await this.isGenerating();
      
      if (!isGenerating) {
        // Double-check after a short delay to ensure it's really done
        await sleep(500);
        const stillGenerating = await this.isGenerating();
        if (!stillGenerating) {
          return;
        }
      }
      
      await sleep(pollInterval);
    }
    
    throw new Error('Timeout waiting for response completion');
  }
  
  async startNewConversation(): Promise<void> {
    const newChatButton = findElement(CHATGPT_SELECTORS.newChatButton);
    if (newChatButton) {
      (newChatButton as HTMLElement).click();
      await sleep(1000); // Wait for new chat to load
    }
  }
}

/**
 * Script to be injected into the ChatGPT webview
 * This creates a global runner instance and message handlers
 */
export const CHATGPT_INJECTION_SCRIPT = `
(function() {
  // Only inject once
  if (window.__chatgptRunnerInitialized) return;
  window.__chatgptRunnerInitialized = true;
  
  const SELECTORS = ${JSON.stringify(CHATGPT_SELECTORS)};
  
  function findElement(selectors) {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (element) return element;
    }
    return null;
  }
  
  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  
  async function checkAuth() {
    const loginElement = findElement(SELECTORS.loginRequired);
    if (loginElement) return false;
    const loggedInElement = findElement(SELECTORS.loggedIn);
    return !!loggedInElement;
  }
  
  async function isGenerating() {
    return !!findElement(SELECTORS.loadingIndicator);
  }
  
  async function getLatestResponse() {
    const messages = document.querySelectorAll(SELECTORS.assistantMessage.join(','));
    if (messages.length === 0) return '';
    const lastMessage = messages[messages.length - 1];
    return lastMessage.innerText || lastMessage.textContent || '';
  }
  
  async function waitForCompletion(timeout = 120000) {
    const startTime = Date.now();
    await sleep(1000);
    
    while (Date.now() - startTime < timeout) {
      if (!await isGenerating()) {
        await sleep(500);
        if (!await isGenerating()) return true;
      }
      await sleep(500);
    }
    return false;
  }
  
  async function sendMessage(prompt) {
    const textArea = findElement(SELECTORS.textArea);
    if (!textArea) throw new Error('Text area not found');
    
    // Fill text
    if (textArea.tagName === 'TEXTAREA') {
      textArea.value = prompt;
    } else {
      textArea.innerText = prompt;
    }
    textArea.dispatchEvent(new Event('input', { bubbles: true }));
    
    await sleep(200);
    
    const sendButton = findElement(SELECTORS.sendButton);
    if (!sendButton) throw new Error('Send button not found');
    
    sendButton.click();
    
    const completed = await waitForCompletion();
    if (!completed) throw new Error('Response timeout');
    
    // Wait for content to stabilize (content stops changing)
    // This ensures streaming is fully complete
    let lastContent = '';
    let stableCount = 0;
    const stabilityThreshold = 3; // Need 3 consecutive checks with same content
    
    while (stableCount < stabilityThreshold) {
      await sleep(500);
      const currentContent = await getLatestResponse();
      
      if (currentContent === lastContent && currentContent.length > 0) {
        stableCount++;
      } else {
        stableCount = 0;
        lastContent = currentContent;
      }
      
      // Safety timeout after 30 seconds of stability check
      if (stableCount === 0 && lastContent.length > 0) {
        await sleep(1000);
        const finalCheck = await getLatestResponse();
        if (finalCheck === lastContent) {
          break; // Content is stable
        }
      }
    }
    
    return getLatestResponse();
  }
  
  async function startNewConversation() {
    const newChatBtn = findElement(SELECTORS.newChatButton);
    if (newChatBtn) {
      newChatBtn.click();
      await sleep(1500); // Wait for new chat to load
    }
  }
  
  // Expose to Tauri
  window.__chatgptRunner = {
    checkAuth,
    sendMessage,
    getLatestResponse,
    isGenerating,
    waitForCompletion,
    startNewConversation,
  };
  
  console.log('[ChatGPT Runner] Initialized');
})();
`;

export default ChatGPTRunner;
