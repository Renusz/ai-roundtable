/**
 * ChatGPT Network Interceptor
 * 
 * Uses DOM-based response detection. Updated selectors for current ChatGPT UI.
 */

import type { ProviderConfig } from './types';

export const CHATGPT_CONFIG: ProviderConfig = {
  id: 'chatgpt',
  name: 'ChatGPT',
  url: 'https://chat.openai.com',
  apiPatterns: [],
  usesSSE: true,
  usesWebSocket: false,
  extractContent: () => null,
  isComplete: () => true,
};

export function getChatGPTInterceptorScript(): string {
  return `
(function() {
  'use strict';
  
  if (window.__chatgptInterceptor) return;
  window.__chatgptInterceptor = true;
  
  console.log('[ChatGPT Interceptor] Initializing...');
  
  let accumulatedContent = '';
  let isCapturing = false;
  let lastResponseCount = 0;
  
  // Get the LAST assistant response - multiple selector fallbacks
  function getLatestResponseContent() {
    // Try multiple selectors - ChatGPT changes these frequently
    const selectors = [
      '[data-message-author-role="assistant"]',
      '.agent-turn .markdown',
      '.markdown.prose',
      '[class*="agent-turn"]',
      '[class*="ConversationItem"]',
      'article[data-testid*="conversation-turn"]',
      '.group\\\\/conversation-turn',  // Escaped class with slash
      '.text-base .prose'
    ];
    
    let allResponses = [];
    
    for (const selector of selectors) {
      try {
        const found = document.querySelectorAll(selector);
        if (found.length > 0) {
          console.log('[ChatGPT Interceptor] Found responses with:', selector, found.length);
          allResponses = Array.from(found);
          break;
        }
      } catch (e) {
        // Invalid selector, skip
      }
    }
    
    if (allResponses.length === 0) {
      console.log('[ChatGPT Interceptor] No response elements found');
      return '';
    }
    
    const lastResponse = allResponses[allResponses.length - 1];
    
    // Get clean text content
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
      '[data-message-author-role="assistant"]',
      '.agent-turn',
      'article[data-testid*="conversation-turn"]'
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
    const stopBtn = document.querySelector('[data-testid="stop-button"]');
    const streamingIndicator = document.querySelector('.result-streaming');
    return !!(stopBtn || streamingIndicator);
  }
  
  async function waitForCompletion(timeout = 60000) {
    const startTime = Date.now();
    const initialCount = countResponses();
    
    console.log('[ChatGPT Interceptor] Waiting for response. Initial count:', initialCount);
    
    await new Promise(r => setTimeout(r, 3000)); // Wait longer initially
    
    let lastContent = '';
    let stableCount = 0;
    
    while (Date.now() - startTime < timeout) {
      await new Promise(r => setTimeout(r, 500));
      
      const currentContent = getLatestResponseContent();
      const currentCount = countResponses();
      const stillGenerating = isGenerating();
      
      console.log('[ChatGPT Interceptor] Check:', currentContent.length, 'chars,', currentCount, 'responses, generating:', stillGenerating);
      
      if (currentCount > initialCount || currentContent.length > 20) {
        if (!stillGenerating && currentContent === lastContent && currentContent.length > 0) {
          stableCount++;
          if (stableCount >= 3) {
            console.log('[ChatGPT Interceptor] Content stable!');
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
    console.log('[ChatGPT Interceptor] Typing message...');
    
    // Try multiple input selectors
    const inputSelectors = [
      '#prompt-textarea',
      '[data-id="root"] textarea',
      'textarea[placeholder*="Message"]',
      'textarea'
    ];
    
    let input = null;
    for (const selector of inputSelectors) {
      input = document.querySelector(selector);
      if (input) {
        console.log('[ChatGPT Interceptor] Found input with:', selector);
        break;
      }
    }
    
    if (!input) throw new Error('Input field not found');
    
    input.focus();
    input.value = '';
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    
    await new Promise(r => setTimeout(r, 300));
    return true;
  }
  
  async function clickSend() {
    console.log('[ChatGPT Interceptor] Sending...');
    
    // Try multiple button selectors
    const buttonSelectors = [
      '[data-testid="send-button"]',
      'button[data-testid="fruitjuice-send-button"]',
      '[aria-label="Send message"]',
      'form button[type="submit"]'
    ];
    
    for (const selector of buttonSelectors) {
      const btn = document.querySelector(selector);
      if (btn && !btn.disabled) {
        console.log('[ChatGPT Interceptor] Found send button with:', selector);
        btn.click();
        return true;
      }
    }
    
    // Fallback to Enter key
    const input = document.querySelector('#prompt-textarea') || document.querySelector('textarea');
    if (input) {
      console.log('[ChatGPT Interceptor] Using Enter key...');
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
      }));
      return true;
    }
    
    throw new Error('Could not find send mechanism');
  }
  
  async function startNewChat() {
    console.log('[ChatGPT Interceptor] Starting new chat...');
    window.location.href = 'https://chatgpt.com/';
    await new Promise(r => setTimeout(r, 2000));
    return true;
  }
  
  async function sendMessage(prompt) {
    console.log('[ChatGPT Interceptor] sendMessage called');
    
    accumulatedContent = '';
    isCapturing = true;
    lastResponseCount = countResponses();
    
    try {
      await typeMessage(prompt);
      await new Promise(r => setTimeout(r, 300));
      await clickSend();
      
      accumulatedContent = await waitForCompletion();
      isCapturing = false;
      
      console.log('[ChatGPT Interceptor] Final content length:', accumulatedContent.length);
      
      return {
        provider: 'chatgpt',
        content: accumulatedContent,
        success: accumulatedContent.length > 0
      };
    } catch (error) {
      console.error('[ChatGPT Interceptor] Error:', error);
      isCapturing = false;
      return {
        provider: 'chatgpt',
        content: '',
        success: false,
        error: error.message
      };
    }
  }
  
  function checkAuth() {
    const hasInput = !!document.querySelector('#prompt-textarea') || !!document.querySelector('textarea');
    return { isLoggedIn: hasInput, needsLogin: !hasInput };
  }
  
  window.__chatgptInterceptor = {
    sendMessage,
    startNewChat,
    checkAuth,
    getContent: () => accumulatedContent,
    isCapturing: () => isCapturing
  };
  
  console.log('[ChatGPT Interceptor] Ready!');
})();
`;
}
