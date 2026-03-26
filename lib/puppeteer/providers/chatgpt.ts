/**
 * ChatGPT Puppeteer Automation
 * Uses page.evaluate to set textarea value directly
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';
import { extractMarkdownFromPage } from '../markdown-extractor';

const SELECTORS = {
  input: [
    '#prompt-textarea',
    '[data-id="root"] textarea',
    'textarea[placeholder*="Message"]',
    'textarea',
  ],
  
  sendButton: [
    '[data-testid="send-button"]',
    'button[data-testid="fruitjuice-send-button"]',
    'form button[type="submit"]',
  ],
  
  assistantMessage: [
    '[data-message-author-role="assistant"] .markdown',
    '[data-message-author-role="assistant"] .prose',
    '[data-message-author-role="assistant"]',
    '.agent-turn .markdown',
    '.markdown.prose',
  ],
  
  loading: [
    '[data-testid="stop-button"]',
    '.result-streaming',
  ],
  
  // File attachment selectors
  attachButton: [
    'button[aria-label*="Attach"]',
    'button[aria-label*="attach"]',
    'button[aria-label*="Upload"]',
    'button[aria-label*="upload"]',
    'button[aria-label*="photo"]',
    'button[aria-label*="Photo"]',
    'button[aria-label*="file"]',
    'button[aria-label*="File"]',
    // Paperclip icon button (common attachment icon)
    'button svg[viewBox="0 0 24 24"]',
  ],
  
  fileInput: [
    'input[type="file"]',
    'input[accept*="image"]',
    'input[accept*="application"]',
  ],
};

async function findElement(page: Page, selectors: string[]): Promise<import('puppeteer-core').ElementHandle | null> {
  for (const selector of selectors) {
    try {
      const element = await page.$(selector);
      if (element) return element;
    } catch {}
  }
  return null;
}

async function waitForAny(page: Page, selectors: string[], timeout = 10000): Promise<import('puppeteer-core').ElementHandle | null> {
  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    const element = await findElement(page, selectors);
    if (element) return element;
    await new Promise(r => setTimeout(r, 200));
  }
  return null;
}

async function isGenerating(page: Page): Promise<boolean> {
  const loadingElement = await findElement(page, SELECTORS.loading);
  return loadingElement !== null;
}

async function getLatestResponse(page: Page): Promise<string> {
  // Use markdown extractor for proper formatting
  const markdown = await extractMarkdownFromPage(page, SELECTORS.assistantMessage);
  return markdown;
}

async function waitForCompletion(page: Page, timeout = 120000): Promise<string> {
  const startTime = Date.now();
  let lastContent = '';
  let stableCount = 0;
  
  await new Promise(r => setTimeout(r, 3000));
  
  while (Date.now() - startTime < timeout) {
    const generating = await isGenerating(page);
    const content = await getLatestResponse(page);
    
    if (!generating && content.length > 0) {
      if (content === lastContent) {
        stableCount++;
        if (stableCount >= 3) {
          return content;
        }
      } else {
        stableCount = 0;
        lastContent = content;
      }
    }
    
    await new Promise(r => setTimeout(r, 500));
  }
  
  return lastContent || await getLatestResponse(page);
}

export async function checkAuth(page: Page): Promise<boolean> {
  const input = await findElement(page, SELECTORS.input);
  return input !== null;
}

export async function sendMessage(page: Page, prompt: string): Promise<SendMessageResponse> {
  console.log('[ChatGPT] sendMessage called, length:', prompt.length);
  
  try {
    const input = await waitForAny(page, SELECTORS.input, 15000);
    if (!input) {
      throw new Error('Input field not found - make sure you are logged in');
    }
    
    // Focus the input first
    await input.click();
    
    // Clear existing content
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    
    // Type without delay - single characters won't split on newlines
    // The issue was with type() interpreting \n as Enter
    // Solution: Replace newlines with a placeholder, type, then we skip it
    // Actually simpler: just type character by character without special handling
    // Let's use a hybrid: set innerHTML for the contenteditable div that ChatGPT uses
    
    // ChatGPT now uses a contenteditable div, not a textarea
    const isContentEditable = await input.evaluate((el: Element) => {
      return el.getAttribute('contenteditable') === 'true' || 
             el.closest('[contenteditable="true"]') !== null;
    });
    
    if (isContentEditable) {
      // For contenteditable, set innerHTML directly
      await page.evaluate((content: string) => {
        const editor = document.querySelector('#prompt-textarea') || 
                       document.querySelector('[contenteditable="true"]');
        if (editor) {
          // Convert newlines to <br> or <p> tags
          const html = content.split('\n').map(line => `<p>${line || '<br>'}</p>`).join('');
          (editor as HTMLElement).innerHTML = html;
          editor.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }, prompt);
    } else {
      // For regular textarea, type character by character but batch it
      await input.type(prompt.replace(/\n/g, ' '), { delay: 0 });
    }
    
    console.log('[ChatGPT] Text set successfully');
    await new Promise(r => setTimeout(r, 500));
    
    // Click send button
    const sendButton = await findElement(page, SELECTORS.sendButton);
    if (sendButton) {
      console.log('[ChatGPT] Clicking send button');
      await sendButton.click();
    } else {
      console.log('[ChatGPT] No send button, pressing Enter');
      await page.keyboard.press('Enter');
    }
    
    const response = await waitForCompletion(page);
    
    return {
      provider: 'chatgpt',
      content: response,
      success: response.length > 0,
    };
  } catch (error) {
    console.error('[ChatGPT] Error:', error);
    return {
      provider: 'chatgpt',
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Upload a file to ChatGPT
 * @param page Puppeteer page
 * @param filePath Path to the file to upload
 * @returns true if successful
 */
export async function uploadFile(page: Page, filePath: string): Promise<boolean> {
  console.log('[ChatGPT] uploadFile called:', filePath);
  
  try {
    // Method 1: Try to find and use the hidden file input directly
    const fileInput = await findElement(page, SELECTORS.fileInput);
    if (fileInput) {
      console.log('[ChatGPT] Found file input via selector, uploading directly');
      await (fileInput as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
      await new Promise(r => setTimeout(r, 2000));
      return true;
    }
    
    // Method 2: Click attachment button and handle file chooser
    const attachButton = await findElement(page, SELECTORS.attachButton);
    if (attachButton) {
      console.log('[ChatGPT] Found attach button, using file chooser');
      
      try {
        // Set up file chooser handler before clicking
        const [fileChooser] = await Promise.all([
          page.waitForFileChooser({ timeout: 5000 }),
          attachButton.click(),
        ]);
        
        await fileChooser.accept([filePath]);
        await new Promise(r => setTimeout(r, 2000));
        return true;
      } catch {
        console.log('[ChatGPT] File chooser method failed, trying fallback');
      }
    }
    
    // Method 3: Use page.evaluate to find ANY file input and use ElementHandle.uploadFile
    console.log('[ChatGPT] Trying fallback: searching for any input[type=file]...');
    const allFileInputs = await page.$$('input[type="file"]');
    console.log(`[ChatGPT] Found ${allFileInputs.length} file input(s) in DOM`);
    
    if (allFileInputs.length > 0) {
      for (const input of allFileInputs) {
        try {
          await input.uploadFile(filePath);
          console.log('[ChatGPT] Successfully uploaded via fallback file input');
          await new Promise(r => setTimeout(r, 2000));
          return true;
        } catch {
          console.log('[ChatGPT] Upload failed for this input, trying next...');
        }
      }
    }
    
    console.log('[ChatGPT] No working file input found after all methods');
    return false;
  } catch (error) {
    console.error('[ChatGPT] uploadFile error:', error);
    return false;
  }
}

export async function startNewChat(page: Page): Promise<void> {
  await page.goto('https://chatgpt.com/', { waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 2000));
}
