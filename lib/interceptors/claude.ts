/**
 * Claude Network Interceptor
 * 
 * Uses DOM-based response detection for reliability.
 */

import type { ProviderConfig } from './types';

export const CLAUDE_CONFIG: ProviderConfig = {
  id: 'claude',
  name: 'Claude',
  url: 'https://claude.ai',
  apiPatterns: [],
  usesSSE: true,
  usesWebSocket: false,
  extractContent: () => null,
  isComplete: () => true,
};

export function getClaudeInterceptorScript(): string {
  return `
(function() {
  'use strict';
  
  if (window.__claudeInterceptor) return;
  window.__claudeInterceptor = true;
  
  console.log('[Claude Interceptor] Initializing...');
  
  let accumulatedContent = '';
  let isCapturing = false;
  let lastResponseCount = 0;
  
  // Get the LAST assistant response using Claude-specific selectors
  function getLatestResponseContent() {
    // Claude specific selectors
    const selectors = [
      // Current Claude DOM (2025+)
      '.font-claude-response .standard-markdown',
      '.standard-markdown',
      '.font-claude-response-body',
      // Legacy selectors
      '[data-testid="assistant-message"]',
      '.font-claude-message',
      '[class*="prose"]',
      '.whitespace-pre-wrap',
      '[data-message-author="assistant"]'
    ];
    
    let allResponses = [];
    
    for (const selector of selectors) {
      try {
        const found = document.querySelectorAll(selector);
        if (found.length > 0) {
          console.log('[Claude Interceptor] Found responses with:', selector, found.length);
          allResponses = Array.from(found);
          break;
        }
      } catch (e) {}
    }
    
    if (allResponses.length === 0) {
      console.log('[Claude Interceptor] No response elements found');
      return '';
    }
    
    const lastResponse = allResponses[allResponses.length - 1];
    
    // Get unique text content
    const seenTexts = new Set();
    const paragraphs = [];
    
    const textElements = lastResponse.querySelectorAll('p, li, pre, code, h1, h2, h3, h4');
    
    for (const el of textElements) {
      const text = el.textContent?.trim();
      if (text && text.length > 0 && !seenTexts.has(text)) {
        seenTexts.add(text);
        paragraphs.push(text);
      }
    }
    
    if (paragraphs.length > 0) {
      return paragraphs.join('\\n\\n');
    }
    
    return lastResponse.textContent?.trim() || '';
  }
  
  function countResponses() {
    const selectors = [
      // Current Claude DOM (2025+)
      '.font-claude-response',
      // Legacy selectors
      '[data-testid="assistant-message"]',
      '.font-claude-message',
      '[data-message-author="assistant"]'
    ];
    
    for (const selector of selectors) {
      try {
        const count = document.querySelectorAll(selector).length;
        if (count > 0) return count;
      } catch (e) {}
    }
    return 0;
  }
  
  function isGenerating() {
    // Look for stop button or typing indicators
    const stopBtn = document.querySelector('[aria-label*="Stop"]');
    const thinkingIndicator = document.querySelector('[class*="thinking"]');
    const loadingDots = document.querySelector('[class*="loading"]');
    return !!(stopBtn || thinkingIndicator || loadingDots);
  }
  
  async function waitForCompletion(timeout = 60000) {
    const startTime = Date.now();
    const initialCount = countResponses();
    
    console.log('[Claude Interceptor] Waiting for response. Initial count:', initialCount);
    
    await new Promise(r => setTimeout(r, 2000));
    
    let lastContent = '';
    let stableCount = 0;
    
    while (Date.now() - startTime < timeout) {
      await new Promise(r => setTimeout(r, 500));
      
      const currentContent = getLatestResponseContent();
      const currentCount = countResponses();
      const stillGenerating = isGenerating();
      
      console.log('[Claude Interceptor] Check:', currentContent.length, 'chars,', currentCount, 'responses, generating:', stillGenerating);
      
      if (currentCount > initialCount || currentContent.length > 20) {
        if (!stillGenerating && currentContent === lastContent && currentContent.length > 0) {
          stableCount++;
          if (stableCount >= 3) {
            console.log('[Claude Interceptor] Content stable!');
            return currentContent;
          }
        } else {
          stableCount = 0;
          lastContent = currentContent;
        }
      }
    }
    
    return lastContent || getLatestResponseContent();
  }
  
  async function typeMessage(text) {
    console.log('[Claude Interceptor] Typing message...');
    
    // Claude uses ProseMirror editor
    const input = document.querySelector('.ProseMirror[contenteditable="true"]') ||
                  document.querySelector('[contenteditable="true"]') ||
                  document.querySelector('fieldset [contenteditable="true"]');
    
    if (!input) throw new Error('Input field not found');
    
    input.focus();
    
    // Clear existing content
    input.innerHTML = '';
    
    // Create paragraph element with text
    const p = document.createElement('p');
    p.textContent = text;
    input.appendChild(p);
    
    input.dispatchEvent(new Event('input', { bubbles: true }));
    
    await new Promise(r => setTimeout(r, 200));
    return true;
  }
  
  async function clickSend() {
    console.log('[Claude Interceptor] Sending...');
    
    // Try button first
    const buttonSelectors = [
      '[aria-label="Send Message"]',
      '[aria-label="Send message"]',
      '[data-testid="send-button"]',
      'button[type="submit"]'
    ];
    
    for (const selector of buttonSelectors) {
      const btn = document.querySelector(selector);
      if (btn && !btn.disabled) {
        console.log('[Claude Interceptor] Found send button with:', selector);
        btn.click();
        return true;
      }
    }
    
    // Fallback to Enter key
    const input = document.querySelector('.ProseMirror[contenteditable="true"]') ||
                  document.querySelector('[contenteditable="true"]');
    
    if (input) {
      console.log('[Claude Interceptor] Using Enter key...');
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
      }));
      return true;
    }
    
    throw new Error('Could not find send mechanism');
  }
  
  async function startNewChat() {
    console.log('[Claude Interceptor] Starting new chat...');
    window.location.href = 'https://claude.ai/new';
    await new Promise(r => setTimeout(r, 2000));
    return true;
  }
  
  async function sendMessage(prompt) {
    console.log('[Claude Interceptor] sendMessage called');
    
    accumulatedContent = '';
    isCapturing = true;
    lastResponseCount = countResponses();
    
    try {
      await typeMessage(prompt);
      await new Promise(r => setTimeout(r, 300));
      await clickSend();
      
      // Use DOM-based detection
      accumulatedContent = await waitForCompletion();
      isCapturing = false;
      
      console.log('[Claude Interceptor] Final content length:', accumulatedContent.length);
      
      return {
        provider: 'claude',
        content: accumulatedContent,
        success: accumulatedContent.length > 0
      };
    } catch (error) {
      console.error('[Claude Interceptor] Error:', error);
      isCapturing = false;
      return {
        provider: 'claude',
        content: '',
        success: false,
        error: error.message
      };
    }
  }
  
  function checkAuth() {
    const hasInput = !!document.querySelector('.ProseMirror[contenteditable="true"]') ||
                     !!document.querySelector('[contenteditable="true"]');
    return { isLoggedIn: hasInput, needsLogin: !hasInput };
  }
  
  window.__claudeInterceptor = {
    sendMessage,
    startNewChat,
    checkAuth,
    getContent: () => accumulatedContent,
    isCapturing: () => isCapturing
  };
  
  console.log('[Claude Interceptor] Ready!');
})();
`;
}
