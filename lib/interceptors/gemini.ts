/**
 * Gemini Network Interceptor
 * 
 * Uses DOM-based response detection. Fixed deduplication issue.
 */

import type { ProviderConfig } from './types';

export const GEMINI_CONFIG: ProviderConfig = {
  id: 'gemini',
  name: 'Gemini',
  url: 'https://gemini.google.com/app',
  apiPatterns: [],
  usesSSE: false,
  usesWebSocket: false,
  extractContent: () => null,
  isComplete: () => true,
};

export function getGeminiInterceptorScript(): string {
  return `
(function() {
  'use strict';
  
  if (window.__geminiInterceptor) return;
  window.__geminiInterceptor = true;
  
  console.log('[Gemini Interceptor] Initializing...');
  
  let accumulatedContent = '';
  let isCapturing = false;
  let lastResponseCount = 0;
  
  // Get the LAST response - avoid duplicates by using a Set
  function getLatestResponseContent() {
    // Find the last model response container
    const allResponses = document.querySelectorAll('model-response');
    
    if (allResponses.length === 0) {
      // Fallback selectors
      const fallback = document.querySelectorAll('[data-message-author-role="model"]');
      if (fallback.length > 0) {
        const last = fallback[fallback.length - 1];
        return last.textContent?.trim() || '';
      }
      console.log('[Gemini Interceptor] No response elements found');
      return '';
    }
    
    const lastResponse = allResponses[allResponses.length - 1];
    
    // Get UNIQUE paragraphs to avoid duplication
    const seenTexts = new Set();
    const paragraphs = [];
    
    // Look for the main content area
    const messageContent = lastResponse.querySelector('.message-content') ||
                           lastResponse.querySelector('.model-response-text') ||
                           lastResponse;
    
    // Get all text-containing elements
    const textElements = messageContent.querySelectorAll('p, h1, h2, h3, h4, li, pre');
    
    for (const el of textElements) {
      const text = el.textContent?.trim();
      if (text && text.length > 0 && !seenTexts.has(text)) {
        // Skip UI elements like "Show reasoning"
        if (text === 'Show reasoning' || text === 'Mostrar razonamiento' || text === 'Clarifying the Guidelines') {
          continue;
        }
        seenTexts.add(text);
        paragraphs.push(text);
      }
    }
    
    if (paragraphs.length > 0) {
      return paragraphs.join('\\n\\n');
    }
    
    // Fallback to direct textContent (but clean it)
    let text = messageContent.textContent?.trim() || '';
    // Remove common duplicated UI text
    text = text.replace(/Show reasoning/g, '').replace(/Mostrar razonamiento/g, '').trim();
    return text;
  }
  
  function countResponses() {
    return document.querySelectorAll('model-response').length;
  }
  
  async function waitForCompletion(timeout = 60000) {
    const startTime = Date.now();
    const initialCount = countResponses();
    
    console.log('[Gemini Interceptor] Waiting for response. Initial count:', initialCount);
    
    await new Promise(r => setTimeout(r, 2000));
    
    let lastContent = '';
    let stableCount = 0;
    
    while (Date.now() - startTime < timeout) {
      await new Promise(r => setTimeout(r, 500));
      
      const currentContent = getLatestResponseContent();
      const currentCount = countResponses();
      
      console.log('[Gemini Interceptor] Check:', currentContent.length, 'chars,', currentCount, 'responses');
      
      if (currentCount > initialCount || currentContent.length > 20) {
        if (currentContent === lastContent && currentContent.length > 0) {
          stableCount++;
          if (stableCount >= 3) {
            console.log('[Gemini Interceptor] Content stable!');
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
    console.log('[Gemini Interceptor] Typing message...');
    
    const input = document.querySelector('rich-textarea [contenteditable="true"]') ||
                  document.querySelector('[contenteditable="true"]') ||
                  document.querySelector('textarea');
    
    if (!input) throw new Error('Input field not found');
    
    input.focus();
    input.textContent = '';
    input.textContent = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    
    await new Promise(r => setTimeout(r, 200));
    return true;
  }
  
  async function clickSend() {
    console.log('[Gemini Interceptor] Sending...');
    
    const sendButton = document.querySelector('[aria-label*="Send"]') ||
                       document.querySelector('[aria-label*="send"]') ||
                       document.querySelector('button[data-test-id="send-button"]');
    
    if (sendButton) {
      console.log('[Gemini Interceptor] Found send button, clicking...');
      sendButton.click();
      return true;
    }
    
    const input = document.querySelector('rich-textarea [contenteditable="true"]') ||
                  document.querySelector('[contenteditable="true"]');
    
    if (input) {
      console.log('[Gemini Interceptor] Using Enter key...');
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true
      }));
      return true;
    }
    
    throw new Error('Could not find send mechanism');
  }
  
  async function startNewChat() {
    console.log('[Gemini Interceptor] Starting new chat...');
    window.location.href = 'https://gemini.google.com/app';
    await new Promise(r => setTimeout(r, 2000));
    return true;
  }
  
  async function sendMessage(prompt) {
    console.log('[Gemini Interceptor] sendMessage called');
    
    accumulatedContent = '';
    isCapturing = true;
    lastResponseCount = countResponses();
    
    try {
      await typeMessage(prompt);
      await new Promise(r => setTimeout(r, 300));
      await clickSend();
      
      accumulatedContent = await waitForCompletion();
      isCapturing = false;
      
      console.log('[Gemini Interceptor] Final content length:', accumulatedContent.length);
      
      return {
        provider: 'gemini',
        content: accumulatedContent,
        success: accumulatedContent.length > 0
      };
    } catch (error) {
      console.error('[Gemini Interceptor] Error:', error);
      isCapturing = false;
      return {
        provider: 'gemini',
        content: '',
        success: false,
        error: error.message
      };
    }
  }
  
  function checkAuth() {
    const hasInput = !!document.querySelector('[contenteditable="true"]');
    return { isLoggedIn: hasInput, needsLogin: !hasInput };
  }
  
  window.__geminiInterceptor = {
    sendMessage,
    startNewChat,
    checkAuth,
    getContent: () => accumulatedContent,
    isCapturing: () => isCapturing
  };
  
  console.log('[Gemini Interceptor] Ready!');
})();
`;
}
