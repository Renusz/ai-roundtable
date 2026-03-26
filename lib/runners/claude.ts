/**
 * Claude Web UI Runner
 * DOM automation for claude.ai
 */

import type { ProviderSelectors, WebUIRunner } from './types';
import { RUNNER_DEFAULTS } from './types';

/**
 * Claude-specific selectors
 * Updated for current Claude UI (2024)
 */
export const CLAUDE_SELECTORS: ProviderSelectors = {
  textArea: [
    '.ProseMirror[contenteditable="true"]',
    '[contenteditable="true"].ProseMirror',
    'div[contenteditable="true"][data-placeholder]',
    'div.ProseMirror',
    'div[contenteditable="true"]',
    'fieldset div[contenteditable="true"]',
    'textarea[placeholder*="Reply"]',
    'textarea[placeholder*="Message"]',
  ],
  
  sendButton: [
    'button[aria-label="Send Message"]',
    'button[aria-label="Send message"]',
    'button[data-testid="send-button"]',
    'fieldset button[type="button"]',
    // Claude uses an SVG arrow in the send button
    'button:has(svg[viewBox="0 0 32 32"])',
    'button[type="submit"]',
    '.send-button',
  ],
  
  assistantMessage: [
    // Current Claude DOM (2025+)
    '.font-claude-response .standard-markdown',
    '.font-claude-response-body',
    '.standard-markdown',
    // Legacy selectors
    '[data-testid="chat-message-content"]',
    '.font-claude-message',
    '.grid-cols-1 > div:last-child .font-claude-message',
    '[data-is-streaming]',
    '[data-testid="conversation-turn"] .prose',
    '.prose.break-words',
    '.markdown-content',
    '[data-testid="assistant-message"]',
    '.assistant-message',
    '[data-role="assistant"]',
  ],
  
  userMessage: [
    '[data-testid="user-message"]',
    '.user-message',
    '[data-role="user"]',
    '.font-user-message',
  ],
  
  loadingIndicator: [
    // Current Claude DOM (2025+)
    '.progressive-markdown',
    // Legacy selectors
    // Claude shows a stop button while generating
    'button[aria-label="Stop Response"]',
    'button[aria-label="Stop generating"]',
    '[data-testid="stop-button"]',
    // Cursor indicator
    '.cursor-blink',
    '.loading',
    '[data-is-streaming="true"]',
    // Typing animation
    '.animate-pulse',
  ],
  
  loginRequired: [
    'a[href*="/login"]',
    'button[data-testid="login-button"]',
    '.login-button',
    'a[href*="login"]',
  ],
  
  loggedIn: [
    '.ProseMirror[contenteditable="true"]',
    'div[contenteditable="true"]',
    'button[aria-label="Open user menu"]',
    '[data-testid="user-avatar"]',
  ],
  
  newChatButton: [
    'a[href="/new"]',
    'button[aria-label="New chat"]',
    'a[data-testid="new-chat-button"]',
    '[data-testid="new-chat"]',
    'nav a[href="/new"]',
  ],
};

/**
 * Claude Runner Implementation
 */
export class ClaudeRunner implements WebUIRunner {
  provider = 'claude' as const;
  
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
    const loginElement = this.findElement(CLAUDE_SELECTORS.loginRequired);
    if (loginElement) return false;
    const loggedInElement = this.findElement(CLAUDE_SELECTORS.loggedIn);
    return !!loggedInElement;
  }
  
  async sendMessage(prompt: string, systemPrompt?: string): Promise<string> {
    let fullMessage = prompt;
    if (systemPrompt) {
      fullMessage = `${systemPrompt}\n\nNow respond to: ${prompt}`;
    }
    
    const textArea = this.findElement(CLAUDE_SELECTORS.textArea);
    if (!textArea) throw new Error('Text area not found');
    
    // Handle contenteditable div (Claude uses ProseMirror)
    (textArea as HTMLElement).focus();
    (textArea as HTMLElement).innerText = fullMessage;
    textArea.dispatchEvent(new Event('input', { bubbles: true }));
    
    await this.sleep(200);
    
    const sendButton = this.findElement(CLAUDE_SELECTORS.sendButton);
    if (!sendButton) throw new Error('Send button not found');
    
    (sendButton as HTMLElement).click();
    
    await this.waitForCompletion();
    return this.getLatestResponse();
  }
  
  async getLatestResponse(): Promise<string> {
    const messages = document.querySelectorAll(
      CLAUDE_SELECTORS.assistantMessage.join(',')
    );
    if (messages.length === 0) return '';
    const lastMessage = messages[messages.length - 1];
    return (lastMessage as HTMLElement).innerText || lastMessage.textContent || '';
  }
  
  async isGenerating(): Promise<boolean> {
    return !!this.findElement(CLAUDE_SELECTORS.loadingIndicator);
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
    const newChatButton = this.findElement(CLAUDE_SELECTORS.newChatButton);
    if (newChatButton) {
      (newChatButton as HTMLElement).click();
      await this.sleep(1000);
    }
  }
}

/**
 * Injection script for Claude webview
 */
export const CLAUDE_INJECTION_SCRIPT = `
(function() {
  if (window.__claudeRunnerInitialized) return;
  window.__claudeRunnerInitialized = true;
  
  const SELECTORS = ${JSON.stringify(CLAUDE_SELECTORS)};
  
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
    const messages = document.querySelectorAll(SELECTORS.assistantMessage.join(','));
    if (messages.length === 0) return '';
    return messages[messages.length - 1].innerText || '';
  }
  
  async function waitForCompletion(timeout = 120000) {
    const startTime = Date.now();
    
    // Minimum wait time - give response time to start
    await sleep(2000);
    
    // First try loading indicator detection
    let loadingFound = await isGenerating();
    
    if (loadingFound) {
      // Wait for loading to finish
      while (Date.now() - startTime < timeout) {
        if (!await isGenerating()) {
          await sleep(500);
          if (!await isGenerating()) break;
        }
        await sleep(500);
      }
    } else {
      // No loading indicator found - use content-based detection
      // Wait for response content to appear and stabilize
      let emptyChecks = 0;
      while (Date.now() - startTime < timeout) {
        const content = await getLatestResponse();
        if (content.length > 0) {
          break; // Content found, stability check happens later
        }
        emptyChecks++;
        if (emptyChecks > 20) break; // Max 10 seconds waiting for initial content
        await sleep(500);
      }
    }
    
    return true;
  }
  
  async function sendMessage(prompt) {
    console.log('[Claude Runner] Looking for text area...');
    
    // Try standard selectors first
    let textArea = findElement(SELECTORS.textArea);
    
    // Fallback: find any contenteditable element
    if (!textArea) {
      console.log('[Claude Runner] Standard selectors failed, trying fallback...');
      textArea = document.querySelector('[contenteditable="true"]');
    }
    
    // Fallback 2: find any textarea
    if (!textArea) {
      console.log('[Claude Runner] Contenteditable failed, trying textarea...');
      textArea = document.querySelector('textarea');
    }
    
    if (!textArea) {
      console.error('[Claude Runner] No text area found. Available elements:', document.body.innerHTML.substring(0, 500));
      throw new Error('Text area not found');
    }
    
    console.log('[Claude Runner] Text area found:', textArea.tagName, textArea.className);
    
    textArea.focus();
    
    // Different input methods depending on element type
    if (textArea.tagName === 'TEXTAREA') {
      textArea.value = prompt;
    } else {
      textArea.innerText = prompt;
    }
    textArea.dispatchEvent(new Event('input', { bubbles: true }));
    textArea.dispatchEvent(new InputEvent('input', { bubbles: true, data: prompt }));
    
    await sleep(300);
    
    // Try sending with Enter key (more reliable than button click for Claude)
    console.log('[Claude Runner] Sending with Enter key...');
    textArea.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    }));
    
    await sleep(500);
    
    // If Enter didn't work, try clicking the send button
    const sendButton = findElement(SELECTORS.sendButton) || 
                       document.querySelector('button[type="submit"]') ||
                       document.querySelector('button:not([disabled])');
    
    if (sendButton) {
      console.log('[Claude Runner] Also clicking send button as backup...');
      sendButton.click();
    }
    
    console.log('[Claude Runner] Message sent, waiting for response...');
    
    const completed = await waitForCompletion();
    if (!completed) throw new Error('Response timeout');
    
    // Wait for content to stabilize
    let lastContent = '';
    let stableCount = 0;
    while (stableCount < 3) {
      await sleep(500);
      const currentContent = await getLatestResponse();
      if (currentContent === lastContent && currentContent.length > 0) {
        stableCount++;
      } else {
        stableCount = 0;
        lastContent = currentContent;
      }
    }
    
    return getLatestResponse();
  }
  
  async function startNewConversation() {
    const newChatBtn = findElement(SELECTORS.newChatButton);
    if (newChatBtn) {
      newChatBtn.click();
      await sleep(1500);
    }
  }
  
  window.__claudeRunner = {
    checkAuth,
    sendMessage,
    getLatestResponse,
    isGenerating,
    waitForCompletion,
    startNewConversation,
  };
  
  console.log('[Claude Runner] Initialized');
})();
`;

export default ClaudeRunner;
