/**
 * Grok Network Interceptor
 * 
 * Grok.x.ai (X/Twitter's AI) - SSE streaming.
 */

import type { ProviderConfig } from './types';

export const GROK_CONFIG: ProviderConfig = {
  id: 'grok',
  name: 'Grok',
  url: 'https://grok.x.ai',
  apiPatterns: [
    /\/api\/rpc\/Grok/,
    /\/rest\/api\/2\/grok/,
  ],
  usesSSE: true,
  usesWebSocket: false,
  extractContent: (data: unknown) => {
    if (typeof data === 'string') {
      try {
        const parsed = JSON.parse(data);
        if (parsed.result?.message) {
          return parsed.result.message;
        }
        if (parsed.message) {
          return parsed.message;
        }
      } catch {
        return null;
      }
    }
    return null;
  },
  isComplete: (data: unknown) => {
    if (typeof data === 'string') {
      return data.includes('"isFinished":true') || data.includes('"done":true');
    }
    return false;
  },
};

export function getGrokInterceptorScript(): string {
  return `
(function() {
  'use strict';
  
  if (window.__grokInterceptor) return;
  window.__grokInterceptor = true;
  
  console.log('[Grok Interceptor] Initializing...');
  
  let accumulatedContent = '';
  let isCapturing = false;
  let messageCallback = null;
  
  const originalFetch = window.fetch;
  
  window.fetch = async function(...args) {
    const [url, options] = args;
    const urlStr = typeof url === 'string' ? url : url.toString();
    
    const isGrokAPI = urlStr.includes('/Grok') || 
                      urlStr.includes('/grok') && options?.method === 'POST';
    
    if (!isGrokAPI) {
      return originalFetch.apply(this, args);
    }
    
    console.log('[Grok Interceptor] Intercepting request');
    
    accumulatedContent = '';
    isCapturing = true;
    
    try {
      const response = await originalFetch.apply(this, args);
      const clonedResponse = response.clone();
      
      readSSEStream(clonedResponse.body);
      
      return response;
    } catch (error) {
      console.error('[Grok Interceptor] Fetch error:', error);
      isCapturing = false;
      throw error;
    }
  };
  
  async function readSSEStream(body) {
    if (!body) return;
    
    const reader = body.getReader();
    const decoder = new TextDecoder();
    
    try {
      while (true) {
        const { done, value } = await reader.read();
        
        if (done) {
          console.log('[Grok Interceptor] Stream complete');
          isCapturing = false;
          
          if (messageCallback) {
            messageCallback({
              provider: 'grok',
              content: accumulatedContent,
              isComplete: true,
              success: true
            });
          }
          
          if (window.__TAURI__) {
            window.__TAURI__.event.emit('interceptor-response', {
              provider: 'grok',
              content: accumulatedContent,
              success: true
            });
          }
          break;
        }
        
        const chunk = decoder.decode(value, { stream: true });
        
        // Grok may use different formats, try to parse
        const lines = chunk.split('\\n');
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6).trim();
            if (!data || data === '[DONE]') continue;
            
            try {
              const parsed = JSON.parse(data);
              if (parsed.result?.message) {
                accumulatedContent = parsed.result.message;
              } else if (parsed.message) {
                accumulatedContent += parsed.message;
              } else if (parsed.text) {
                accumulatedContent += parsed.text;
              }
            } catch {}
          } else if (line.trim()) {
            // Try parsing the whole line
            try {
              const parsed = JSON.parse(line);
              if (parsed.message) {
                accumulatedContent = parsed.message;
              }
            } catch {}
          }
        }
      }
    } catch (error) {
      console.error('[Grok Interceptor] Stream error:', error);
      isCapturing = false;
    }
  }
  
  async function typeMessage(text) {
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
    await new Promise(r => setTimeout(r, 100));
    return true;
  }
  
  async function clickSend() {
    const sendButton = document.querySelector('[data-testid="send-button"]') ||
                       document.querySelector('button[type="submit"]') ||
                       document.querySelector('button:has(svg)');
    
    if (sendButton) {
      sendButton.click();
      return true;
    }
    
    const input = document.querySelector('textarea');
    if (input) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    }
    return true;
  }
  
  async function startNewChat() {
    const newChatBtn = document.querySelector('[data-testid="new-chat"]') ||
                       document.querySelector('a[href="/"]');
    
    if (newChatBtn) {
      newChatBtn.click();
      await new Promise(r => setTimeout(r, 500));
      return true;
    }
    
    window.location.href = 'https://grok.x.ai/';
    return true;
  }
  
  async function sendMessage(prompt, callback) {
    messageCallback = callback;
    accumulatedContent = '';
    
    try {
      await typeMessage(prompt);
      await new Promise(r => setTimeout(r, 200));
      await clickSend();
      
      const startTime = Date.now();
      while (isCapturing && (Date.now() - startTime) < 60000) {
        await new Promise(r => setTimeout(r, 500));
      }
      
      return {
        provider: 'grok',
        content: accumulatedContent,
        success: accumulatedContent.length > 0
      };
    } catch (error) {
      return {
        provider: 'grok',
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
  
  window.__grokInterceptor = {
    sendMessage,
    startNewChat,
    checkAuth,
    getContent: () => accumulatedContent,
    isCapturing: () => isCapturing
  };
  
  console.log('[Grok Interceptor] Ready!');
})();
`;
}
