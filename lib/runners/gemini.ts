/**
 * Gemini Web UI Runner
 * DOM automation for gemini.google.com
 */

import type { ProviderSelectors, WebUIRunner } from './types';
import { RUNNER_DEFAULTS } from './types';

/**
 * Gemini-specific selectors
 * Updated for current Gemini UI (2024)
 */
export const GEMINI_SELECTORS: ProviderSelectors = {
  textArea: [
    'rich-textarea .ql-editor',
    'rich-textarea [contenteditable="true"]',
    '.text-input-field_textarea',
    'textarea[aria-label*="Enter a prompt"]',
    '.input-area textarea',
    '.input-box textarea',
    '[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
  ],
  
  sendButton: [
    'button[aria-label*="Send"]',
    'button[data-mdc-dialog-action="send"]',
    '.send-button-container button',
    'button.send-button',
    'button[aria-label="Send message"]',
    'mat-icon-button[aria-label*="Send"]',
    'button[mattooltip*="Send"]',
  ],
  
  assistantMessage: [
    'model-response .message-content',
    'model-response',
    '.model-response-text',
    '.response-content',
    'message-content.model-response',
    '[data-message-author="gemini"]',
    '.response-container .markdown-main-panel',
    '.conversation-container model-response',
    // Fallback: any element with substantial text in response area
    '.chat-history model-response .markdown-main-panel',
  ],
  
  userMessage: [
    'user-query',
    '.user-message',
    '[data-message-author="user"]',
    'message-content.user-message',
  ],
  
  loadingIndicator: [
    // Gemini uses different loading states
    'loading-indicator',
    '.loading-indicator',
    '.thinking-indicator',
    'mat-progress-spinner',
    '.loading-dots',
    '[aria-label="Loading"]',
    '[aria-busy="true"]',
    '.generating',
    // Also check if send button is disabled (indicates processing)
    'button[aria-label*="Send"][disabled]',
  ],
  
  loginRequired: [
    'a[href*="accounts.google.com"]',
    'button[data-test-id="sign-in-button"]',
    '.sign-in-prompt',
  ],
  
  loggedIn: [
    'rich-textarea',
    'button[aria-label*="Google Account"]',
    '[data-test-id="user-avatar"]',
    '.user-menu-button',
  ],
  
  newChatButton: [
    'button[aria-label*="New chat"]',
    'a[href="/app"]',
    'button[aria-label="New chat"]',
    '[data-test-id="new-chat-button"]',
    '.new-chat-button',
  ],
};

/**
 * Gemini Runner Implementation
 */
export class GeminiRunner implements WebUIRunner {
  provider = 'gemini' as const;
  
  private findElement(selectors: string[]): Element | null {
    for (const selector of selectors) {
      try {
        const element = document.querySelector(selector);
        if (element) return element;
      } catch {
        // Invalid selector, skip
      }
    }
    return null;
  }
  
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  
  async checkAuthentication(): Promise<boolean> {
    const loginElement = this.findElement(GEMINI_SELECTORS.loginRequired);
    if (loginElement) return false;
    const loggedInElement = this.findElement(GEMINI_SELECTORS.loggedIn);
    return !!loggedInElement;
  }
  
  async sendMessage(prompt: string, systemPrompt?: string): Promise<string> {
    let fullMessage = prompt;
    if (systemPrompt) {
      fullMessage = `${systemPrompt}\n\nNow respond to: ${prompt}`;
    }
    
    const textArea = this.findElement(GEMINI_SELECTORS.textArea);
    if (!textArea) throw new Error('Text area not found');
    
    // Gemini uses Quill editor or contenteditable
    (textArea as HTMLElement).focus();
    
    // Use textContent instead of innerHTML to avoid TrustedHTML CSP restrictions
    (textArea as HTMLElement).textContent = fullMessage;
    textArea.dispatchEvent(new Event('input', { bubbles: true }));
    
    await this.sleep(200);
    
    const sendButton = this.findElement(GEMINI_SELECTORS.sendButton);
    if (!sendButton) throw new Error('Send button not found');
    
    (sendButton as HTMLElement).click();
    
    await this.waitForCompletion();
    return this.getLatestResponse();
  }
  
  async getLatestResponse(): Promise<string> {
    const messages = document.querySelectorAll(
      GEMINI_SELECTORS.assistantMessage.join(',')
    );
    if (messages.length === 0) return '';
    const lastMessage = messages[messages.length - 1];
    return (lastMessage as HTMLElement).innerText || lastMessage.textContent || '';
  }
  
  async isGenerating(): Promise<boolean> {
    return !!this.findElement(GEMINI_SELECTORS.loadingIndicator);
  }
  
  async waitForCompletion(timeout: number = RUNNER_DEFAULTS.responseTimeout): Promise<void> {
    const startTime = Date.now();
    await this.sleep(1000);
    
    while (Date.now() - startTime < timeout) {
      if (!await this.isGenerating()) {
        await this.sleep(500);
        if (!await this.isGenerating()) return;
      }
      await this.sleep(RUNNER_DEFAULTS.pollInterval);
    }
    throw new Error('Timeout waiting for response');
  }
  
  async startNewConversation(): Promise<void> {
    const newChatButton = this.findElement(GEMINI_SELECTORS.newChatButton);
    if (newChatButton) {
      (newChatButton as HTMLElement).click();
      await this.sleep(1000);
    }
  }
}

/**
 * Injection script for Gemini webview
 */
export const GEMINI_INJECTION_SCRIPT = `
(function() {
  if (window.__geminiRunnerInitialized) return;
  window.__geminiRunnerInitialized = true;
  
  const SELECTORS = ${JSON.stringify(GEMINI_SELECTORS)};
  
  function findElement(selectors) {
    for (const selector of selectors) {
      try {
        const element = document.querySelector(selector);
        if (element) return element;
      } catch {}
    }
    return null;
  }
  
  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  
  async function checkAuth() {
    const loginElement = findElement(SELECTORS.loginRequired);
    if (loginElement) return false;
    return !!findElement(SELECTORS.loggedIn);
  }
  
  async function isGenerating() {
    return !!findElement(SELECTORS.loadingIndicator);
  }
  
  async function getLatestResponse() {
    // Try standard selectors
    let messages = document.querySelectorAll(SELECTORS.assistantMessage.join(','));
    
    // Fallback: try more generic selectors for Gemini's response
    if (messages.length === 0) {
      // Gemini wraps responses in model-response elements
      messages = document.querySelectorAll('model-response');
    }
    if (messages.length === 0) {
      // Try finding any element with markdown content
      messages = document.querySelectorAll('.markdown-main-panel');
    }
    if (messages.length === 0) {
      // Last resort: look for message containers
      messages = document.querySelectorAll('[class*="response"]');
    }
    
    if (messages.length === 0) {
      console.log('[Gemini Runner] No response elements found');
      return '';
    }
    
    const lastMessage = messages[messages.length - 1];
    const text = lastMessage.innerText || lastMessage.textContent || '';
    console.log('[Gemini Runner] getLatestResponse found', messages.length, 'messages, last one has', text.length, 'chars');
    return text;
  }
  
  async function waitForCompletion(timeout = 60000) { // Reduced timeout to 60s
    const startTime = Date.now();
    
    // Minimum wait time - give response time to start
    await sleep(1000); // Reduced from 2000
    
    // First try loading indicator detection
    let loadingFound = await isGenerating();
    
    if (loadingFound) {
      // Wait for loading to finish
      while (Date.now() - startTime < timeout) {
        if (!await isGenerating()) {
          await sleep(300); // Reduced from 500
          if (!await isGenerating()) break;
        }
        await sleep(300); // Reduced from 500
      }
    } else {
      // No loading indicator found - use content-based detection
      // Wait for response content to appear
      let emptyChecks = 0;
      while (Date.now() - startTime < timeout) {
        const content = await getLatestResponse();
        if (content.length > 0) {
          break; // Content found, stability check happens later
        }
        emptyChecks++;
        if (emptyChecks > 10) break; // Reduced from 20 - 5 seconds max
        await sleep(500);
      }
    }
    
    return true;
  }
  
  async function sendMessage(prompt) {
    console.log('[Gemini Runner] Looking for text area...');
    
    let textArea = findElement(SELECTORS.textArea);
    
    // Fallback: find any contenteditable
    if (!textArea) {
      console.log('[Gemini Runner] Standard selectors failed, trying fallback...');
      textArea = document.querySelector('[contenteditable="true"]');
    }
    
    if (!textArea) {
      console.error('[Gemini Runner] No text area found');
      throw new Error('Text area not found');
    }
    
    console.log('[Gemini Runner] Text area found:', textArea.tagName, textArea.className);
    
    textArea.focus();
    // Use textContent to avoid TrustedHTML CSP error
    textArea.textContent = prompt;
    textArea.dispatchEvent(new Event('input', { bubbles: true }));
    textArea.dispatchEvent(new InputEvent('input', { bubbles: true, data: prompt }));
    
    await sleep(300);
    
    console.log('[Gemini Runner] Looking for send button...');
    let sendButton = findElement(SELECTORS.sendButton);
    
    if (!sendButton) {
      console.log('[Gemini Runner] Standard send selectors failed, trying fallback...');
      sendButton = document.querySelector('button[aria-label*="Send"]');
    }
    if (!sendButton) {
      sendButton = document.querySelector('button:not([disabled])');
    }
    
    if (!sendButton) {
      console.error('[Gemini Runner] No send button found');
      throw new Error('Send button not found');
    }
    
    console.log('[Gemini Runner] Send button found, clicking...');
    sendButton.click();
    
    // Wait for response to start
    console.log('[Gemini Runner] Waiting for response...');
    const completed = await waitForCompletion();
    console.log('[Gemini Runner] Wait completed:', completed);
    
    // Wait for content to stabilize (reduced times for speed)
    console.log('[Gemini Runner] Checking for response content...');
    let lastContent = '';
    let stableCount = 0;
    let attempts = 0;
    const maxAttempts = 20; // Reduced from 60 - 10 seconds max
    
    while (stableCount < 2 && attempts < maxAttempts) { // Reduced from 3 to 2 stable checks
      await sleep(300); // Reduced from 500
      const currentContent = await getLatestResponse();
      console.log('[Gemini Runner] Content check', attempts, ':', currentContent.length, 'chars');
      
      if (currentContent === lastContent && currentContent.length > 0) {
        stableCount++;
      } else {
        stableCount = 0;
        lastContent = currentContent;
      }
      attempts++;
    }
    
    const finalResponse = await getLatestResponse();
    console.log('[Gemini Runner] Final response length:', finalResponse.length);
    return finalResponse;
  }
  
  async function startNewConversation() {
    const newChatBtn = findElement(SELECTORS.newChatButton);
    if (newChatBtn) {
      newChatBtn.click();
      await sleep(1500);
    }
  }
  
  window.__geminiRunner = {
    checkAuth,
    sendMessage,
    getLatestResponse,
    isGenerating,
    waitForCompletion,
    startNewConversation,
  };
  
  console.log('[Gemini Runner] Initialized');
})();
`;

export default GeminiRunner;
