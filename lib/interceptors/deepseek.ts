/**
 * DeepSeek Network Interceptor
 * 
 * Uses DOM-based response detection with markdown extraction.
 */

import type { ProviderConfig } from './types';

export const DEEPSEEK_CONFIG: ProviderConfig = {
  id: 'deepseek',
  name: 'DeepSeek',
  url: 'https://chat.deepseek.com',
  apiPatterns: [
    /\/api\/v0\/chat/,
  ],
  usesSSE: true,
  usesWebSocket: false,
  extractContent: () => null,
  isComplete: () => true,
};

export function getDeepSeekInterceptorScript(): string {
  // Use character codes to avoid escaping issues
  const NL = '\\n';  // newline for the injected script
  
  return `
(function() {
  'use strict';
  
  if (window.__deepseekInterceptor) return;
  window.__deepseekInterceptor = true;
  
  console.log('[DeepSeek Interceptor] Initializing...');
  
  let accumulatedContent = '';
  let isCapturing = false;
  let messageCallback = null;
  let lastResponseCount = 0;
  
  // Backtick characters for markdown code blocks
  const BT = String.fromCharCode(96);
  const TBT = BT + BT + BT;
  
  // Helper to get text content recursively with inline formatting
  function getDeepText(el) {
    let text = '';
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += child.textContent || '';
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'strong' || tag === 'b') {
          text += '**' + getDeepText(child) + '**';
        } else if (tag === 'em' || tag === 'i') {
          text += '*' + getDeepText(child) + '*';
        } else if (tag === 'code' && child.parentElement?.tagName.toLowerCase() !== 'pre') {
          text += BT + child.textContent + BT;
        } else if (tag === 'a') {
          const href = child.getAttribute('href') || '';
          text += '[' + getDeepText(child) + '](' + href + ')';
        } else {
          text += getDeepText(child);
        }
      }
    }
    return text;
  }
  
  // Convert HTML elements to markdown format
  function htmlToMarkdown(element) {
    const parts = [];
    
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent?.trim();
        if (text) parts.push(text);
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node;
        const tag = el.tagName.toLowerCase();
        
        switch (tag) {
          case 'h1':
            parts.push('# ' + getDeepText(el).trim());
            break;
          case 'h2':
            parts.push('## ' + getDeepText(el).trim());
            break;
          case 'h3':
            parts.push('### ' + getDeepText(el).trim());
            break;
          case 'h4':
            parts.push('#### ' + getDeepText(el).trim());
            break;
          case 'h5':
            parts.push('##### ' + getDeepText(el).trim());
            break;
          case 'h6':
            parts.push('###### ' + getDeepText(el).trim());
            break;
          case 'p':
            parts.push(getDeepText(el).trim());
            break;
          case 'pre': {
            const codeEl = el.querySelector('code');
            const langMatch = codeEl?.className.match(/language-(\\w+)/);
            const lang = langMatch ? langMatch[1] : '';
            const code = codeEl?.textContent || el.textContent || '';
            parts.push(TBT + lang + '${NL}' + code.trim() + '${NL}' + TBT);
            break;
          }
          case 'ul': {
            const items = [];
            for (const li of Array.from(el.querySelectorAll(':scope > li'))) {
              items.push('- ' + getDeepText(li).trim());
            }
            parts.push(items.join('${NL}'));
            break;
          }
          case 'ol': {
            const items = [];
            let idx = 1;
            for (const li of Array.from(el.querySelectorAll(':scope > li'))) {
              items.push(idx + '. ' + getDeepText(li).trim());
              idx++;
            }
            parts.push(items.join('${NL}'));
            break;
          }
          case 'blockquote': {
            const bqContent = getDeepText(el).trim();
            parts.push(bqContent.split('${NL}').map(l => '> ' + l).join('${NL}'));
            break;
          }
          case 'table': {
            const rows = el.querySelectorAll('tr');
            const tableLines = [];
            rows.forEach((row, rowIdx) => {
              const cells = row.querySelectorAll('th, td');
              const cellTexts = Array.from(cells).map(c => getDeepText(c).trim());
              tableLines.push('| ' + cellTexts.join(' | ') + ' |');
              if (rowIdx === 0) {
                tableLines.push('| ' + cellTexts.map(() => '---').join(' | ') + ' |');
              }
            });
            parts.push(tableLines.join('${NL}'));
            break;
          }
          case 'hr':
            parts.push('---');
            break;
          case 'br':
            break;
          case 'div':
          case 'section':
          case 'article':
            const innerContent = htmlToMarkdown(el);
            if (innerContent.trim()) parts.push(innerContent);
            break;
          default:
            const text = getDeepText(el).trim();
            if (text) parts.push(text);
        }
      }
    }
    
    return parts.filter(p => p.length > 0).join('${NL}${NL}');
  }
  
  // Get the LAST assistant response with markdown formatting
  function getLatestResponseContent() {
    const containers = document.querySelectorAll(
      '.ds-markdown, ' +
      '[data-role="assistant"] .ds-markdown, ' +
      '[data-role="assistant"]'
    );
    
    if (containers.length === 0) {
      console.log('[DeepSeek Interceptor] No response elements found');
      return '';
    }
    
    const lastContainer = containers[containers.length - 1];
    const markdown = htmlToMarkdown(lastContainer);
    console.log('[DeepSeek Interceptor] Extracted markdown length:', markdown.length);
    return markdown;
  }
  
  function countResponses() {
    return document.querySelectorAll(
      '.ds-markdown, [data-role="assistant"]'
    ).length;
  }
  
  function isGenerating() {
    const stopBtn = document.querySelector('button[aria-label*="Stop"], button[aria-label*="stop"]');
    const loadingIndicator = document.querySelector('.cursor-blink, div[class*="loading"], svg.animate-spin');
    return !!(stopBtn || loadingIndicator);
  }
  
  async function waitForCompletion(timeout = 60000) {
    const startTime = Date.now();
    const initialCount = countResponses();
    
    console.log('[DeepSeek Interceptor] Waiting for response. Initial count:', initialCount);
    
    await new Promise(r => setTimeout(r, 1500));
    
    let lastContent = '';
    let stableCount = 0;
    
    while (Date.now() - startTime < timeout) {
      await new Promise(r => setTimeout(r, 400));
      
      const currentContent = getLatestResponseContent();
      const currentCount = countResponses();
      const stillGenerating = isGenerating();
      
      console.log('[DeepSeek Interceptor] Check:', currentContent.length, 'chars,', currentCount, 'responses, generating:', stillGenerating);
      
      if (currentCount > initialCount || currentContent.length > 20) {
        if (!stillGenerating && currentContent === lastContent && currentContent.length > 0) {
          stableCount++;
          if (stableCount >= 2) {
            console.log('[DeepSeek Interceptor] Content stable!');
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
    console.log('[DeepSeek Interceptor] Typing message...');
    
    const input = document.querySelector('textarea') ||
                  document.querySelector('[contenteditable="true"]');
    
    if (!input) throw new Error('Input field not found');
    
    input.focus();
    
    if (input.tagName === 'TEXTAREA') {
      input.value = text;
    } else {
      input.textContent = text;
    }
    
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 150));
    return true;
  }
  
  async function clickSend() {
    console.log('[DeepSeek Interceptor] Sending...');
    
    // Method 1: Look for visible send button with SVG near bottom of screen
    const buttons = document.querySelectorAll('button, div[role="button"]');
    for (const btn of Array.from(buttons)) {
      const el = btn;
      const hasSendIcon = el.querySelector('svg') !== null;
      const isEnabled = !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true';
      const rect = el.getBoundingClientRect();
      const isVisible = rect.width > 0 && rect.height > 0;
      
      if (hasSendIcon && isEnabled && isVisible && rect.bottom > window.innerHeight * 0.5) {
        el.click();
        console.log('[DeepSeek Interceptor] Clicked send button via heuristic');
        return true;
      }
    }
    
    // Method 2: Try specific selectors
    const sendButton = document.querySelector('[data-testid="send-button"]') ||
                       document.querySelector('button[type="submit"]:not([disabled])') ||
                       document.querySelector('button[class*="send"]:not([disabled])');
    
    if (sendButton && !sendButton.disabled) {
      sendButton.click();
      console.log('[DeepSeek Interceptor] Clicked send button via selector');
      return true;
    }
    
    // Method 3: Press Enter on input
    const input = document.querySelector('textarea');
    if (input) {
      input.dispatchEvent(new KeyboardEvent('keydown', { 
        key: 'Enter', 
        keyCode: 13, 
        bubbles: true 
      }));
      console.log('[DeepSeek Interceptor] Sent via Enter key');
      return true;
    }
    
    throw new Error('Could not find send mechanism');
  }
  
  async function startNewChat() {
    console.log('[DeepSeek Interceptor] Starting new chat...');
    
    const newChatBtn = document.querySelector('[data-testid="new-chat"]') ||
                       document.querySelector('a[href="/"]');
    
    if (newChatBtn) {
      newChatBtn.click();
      await new Promise(r => setTimeout(r, 1000));
      return true;
    }
    
    window.location.href = 'https://chat.deepseek.com/';
    await new Promise(r => setTimeout(r, 1500));
    return true;
  }
  
  async function sendMessage(prompt, callback) {
    console.log('[DeepSeek Interceptor] sendMessage called');
    
    messageCallback = callback;
    accumulatedContent = '';
    isCapturing = true;
    lastResponseCount = countResponses();
    
    try {
      await typeMessage(prompt);
      await new Promise(r => setTimeout(r, 200));
      await clickSend();
      
      accumulatedContent = await waitForCompletion();
      
      isCapturing = false;
      
      console.log('[DeepSeek Interceptor] Final content length:', accumulatedContent.length);
      
      return {
        provider: 'deepseek',
        content: accumulatedContent,
        success: accumulatedContent.length > 0
      };
    } catch (error) {
      console.error('[DeepSeek Interceptor] Error:', error);
      isCapturing = false;
      return {
        provider: 'deepseek',
        content: '',
        success: false,
        error: error.message
      };
    }
  }
  
  function checkAuth() {
    const hasInput = !!document.querySelector('textarea');
    return { isLoggedIn: hasInput, needsLogin: !hasInput };
  }
  
  window.__deepseekInterceptor = {
    sendMessage,
    startNewChat,
    checkAuth,
    getContent: () => accumulatedContent,
    isCapturing: () => isCapturing
  };
  
  console.log('[DeepSeek Interceptor] Ready!');
})();
`;
}
