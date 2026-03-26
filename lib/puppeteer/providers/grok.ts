/**
 * Grok Puppeteer Automation
 * Uses keyboard.type() for input and Ctrl+Enter for send (safest method)
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';
import { extractMarkdownFromPage } from '../markdown-extractor';

const GROK_VERBOSE_POLL_LOGS = process.env.WEBUI_VERBOSE_POLL_LOGS === '1';
const GROK_VERBOSE_EXTRACTION_LOGS = process.env.WEBUI_VERBOSE_EXTRACTION_LOGS === '1';

const SELECTORS = {
  input: [
    'textarea[placeholder*="Ask"]',
    'textarea[placeholder*="Grok"]',
    'textarea[placeholder*="anything"]',
    'textarea',
    'div[contenteditable="true"]',
  ],
  
  assistantMessage: [
    // Grok-specific selectors based on DOM inspection
    'div[dir="ltr"][class*="css-146c3p1"]',  // Main response text container
    'div[dir="ltr"][class*="r-bcqeeo"]',     // Grok text styling class
    'div.css-175oi2r.r-3pj75a div[dir="ltr"]', // Response wrapper > text
    'div[class*="r-13qz1uu"] div[dir="ltr"]',  // Outer container > text
    // Generic fallbacks
    '[data-testid="tweetText"]',
    '[data-testid="grokMessage"]',
    '[data-testid="messageContent"]',
    'div[class*="message"] div[dir="auto"]',
    'div[class*="response"] div[dir="auto"]',
    'div[dir="ltr"][class*="r-"]',  // Any dir=ltr with r- class
    'div[dir="auto"][class*="r-"]',
    'span[class*="r-"][dir="auto"]',
    'article .prose',
    'article .markdown',
    'article div[dir="auto"]',
    'article',
    '.markdown-body',
    '.markdown',
    '.prose',
    'div[dir="ltr"]',  // Grok uses dir="ltr" not dir="auto"
    'div[dir="auto"]',
  ],
  
  loading: [
    '[data-testid="grok-stop"]',
    '[aria-label*="Stop"]',
    '[aria-label*="stop"]',
    'button[aria-label*="Cancel"]',
    '[data-testid="grok-loading"]',
    'div[role="progressbar"]',
    'svg.animate-spin',
    '[class*="typing"]',
    '[class*="loading"]',
  ],
  
  // File attachment selectors
  attachButton: [
    'button[aria-label*="Attach"]',
    'button[aria-label*="Upload"]',
    'button[aria-label*="image"]',
    '[data-testid="attach-button"]',
  ],
  
  fileInput: [
    'input[type="file"]',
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
    try {
      const element = await findElement(page, selectors);
      if (element) return element;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  return null;
}

async function isGenerating(page: Page): Promise<boolean> {
  try {
    const loadingElement = await findElement(page, SELECTORS.loading);
    return loadingElement !== null;
  } catch {
    return false;
  }
}

function normalizeForComparison(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function looksLikeSameResponse(candidate: string, baseline: string): boolean {
  const current = normalizeForComparison(candidate);
  const previous = normalizeForComparison(baseline);
  if (!current || !previous) return false;
  if (current === previous) return true;

  // Treat tiny prefix/suffix drift as unchanged content.
  if (current.startsWith(previous) && current.length - previous.length < 40) {
    return true;
  }
  if (previous.startsWith(current) && previous.length - current.length < 40) {
    return true;
  }
  return false;
}

function looksLikePromptEcho(candidate: string, prompt: string): boolean {
  const current = normalizeForComparison(candidate);
  const sentPrompt = normalizeForComparison(prompt);
  if (!current || !sentPrompt) return false;
  if (current === sentPrompt) return true;

  // If the extracted text is almost entirely the user prompt, treat it as an echo.
  const minLen = Math.min(current.length, sentPrompt.length);
  const maxLen = Math.max(current.length, sentPrompt.length);
  if (maxLen === 0) return false;

  const similarLength = minLen / maxLen > 0.85;
  const sharedPrefix = current.slice(0, 120) === sentPrompt.slice(0, 120);
  return similarLength && sharedPrefix;
}

async function getLatestResponse(
  page: Page,
  options?: { heavyFallback?: boolean }
): Promise<string> {
  const heavyFallback = options?.heavyFallback ?? true;
  try {
    // Method 1: Try the markdown extractor with selectors first.
    if (heavyFallback) {
      await new Promise(r => setTimeout(r, 200));
    }
    if (GROK_VERBOSE_EXTRACTION_LOGS) {
      console.log('[Grok] Trying markdown extractor...');
    }
    const markdown = await extractMarkdownFromPage(page, SELECTORS.assistantMessage);
    
    if (markdown && markdown.length > 50) {
      if (GROK_VERBOSE_EXTRACTION_LOGS) {
        console.log('[Grok] Markdown extractor found content, length:', markdown.length);
      }
      return markdown;
    }

    if (!heavyFallback) {
      return markdown || '';
    }
    
    // Method 2: Find the response element and convert its HTML to markdown
    if (GROK_VERBOSE_EXTRACTION_LOGS) {
      console.log('[Grok] Markdown extractor found nothing, trying HTML extraction...');
    }
    
    const responseMarkdown = await page.evaluate(() => {
      // Constants for markdown
      const BT = String.fromCharCode(96); // backtick
      const TBT = BT + BT + BT; // triple backtick
      const NL = '\n';
      
      // Helper to get text with inline formatting
      function getDeepText(el: Element): string {
        let text = '';
        for (const child of Array.from(el.childNodes)) {
          if (child.nodeType === Node.TEXT_NODE) {
            text += child.textContent || '';
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            const childEl = child as Element;
            const tag = childEl.tagName.toLowerCase();
            if (tag === 'strong' || tag === 'b') {
              text += '**' + getDeepText(childEl) + '**';
            } else if (tag === 'em' || tag === 'i') {
              text += '*' + getDeepText(childEl) + '*';
            } else if (tag === 'code' && childEl.parentElement?.tagName.toLowerCase() !== 'pre') {
              text += BT + childEl.textContent + BT;
            } else if (tag === 'a') {
              const href = childEl.getAttribute('href') || '';
              text += '[' + getDeepText(childEl) + '](' + href + ')';
            } else if (tag === 'br') {
              text += NL;
            } else {
              text += getDeepText(childEl);
            }
          }
        }
        return text;
      }
      
      // HTML to markdown conversion
      function htmlToMarkdown(element: Element): string {
        const parts: string[] = [];
        for (const node of Array.from(element.childNodes)) {
          if (node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent?.trim();
            if (text) parts.push(text);
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            const el = node as Element;
            const tag = el.tagName.toLowerCase();
            switch (tag) {
              case 'h1': parts.push('# ' + getDeepText(el).trim()); break;
              case 'h2': parts.push('## ' + getDeepText(el).trim()); break;
              case 'h3': parts.push('### ' + getDeepText(el).trim()); break;
              case 'p': {
                const pText = getDeepText(el).trim();
                if (pText) parts.push(pText);
                break;
              }
              case 'pre': {
                const codeEl = el.querySelector('code');
                const langMatch = codeEl?.className?.match(/language-(\w+)/);
                const lang = langMatch ? langMatch[1] : '';
                const code = codeEl?.textContent || el.textContent || '';
                parts.push(TBT + lang + NL + code.trim() + NL + TBT);
                break;
              }
              case 'ul': {
                const items: string[] = [];
                for (const li of Array.from(el.querySelectorAll(':scope > li'))) {
                  items.push('- ' + getDeepText(li as Element).trim());
                }
                if (items.length > 0) parts.push(items.join(NL));
                break;
              }
              case 'ol': {
                const items: string[] = [];
                let idx = 1;
                for (const li of Array.from(el.querySelectorAll(':scope > li'))) {
                  items.push(idx + '. ' + getDeepText(li as Element).trim());
                  idx++;
                }
                if (items.length > 0) parts.push(items.join(NL));
                break;
              }
              case 'table': {
                // Convert table to markdown
                const rows = el.querySelectorAll('tr');
                const tableRows: string[] = [];
                let headerDone = false;
                
                for (const row of Array.from(rows)) {
                  const cells = row.querySelectorAll('th, td');
                  const cellTexts = Array.from(cells).map(c => getDeepText(c as Element).trim());
                  
                  if (cellTexts.length > 0) {
                    tableRows.push('| ' + cellTexts.join(' | ') + ' |');
                    
                    // Add header separator after first row
                    if (!headerDone) {
                      tableRows.push('| ' + cellTexts.map(() => '---').join(' | ') + ' |');
                      headerDone = true;
                    }
                  }
                }
                
                if (tableRows.length > 0) {
                  parts.push(tableRows.join(NL));
                }
                break;
              }
              case 'blockquote': {
                const bqContent = getDeepText(el).trim();
                if (bqContent) parts.push(bqContent.split(NL).map((l: string) => '> ' + l).join(NL));
                break;
              }
              case 'div':
              case 'span':
              case 'section':
              case 'article': {
                const innerContent = htmlToMarkdown(el);
                if (innerContent.trim()) parts.push(innerContent);
                break;
              }
              default: {
                const innerContent = htmlToMarkdown(el);
                if (innerContent.trim()) parts.push(innerContent);
              }
            }
          }
        }
        return parts.filter(p => p.length > 0).join(NL + NL);
      }
      
      // Find Grok response elements - Grok uses div[dir="ltr"] not div[dir="auto"]
      // First try specific Grok selectors
      const candidates: { element: Element; length: number }[] = [];
      
      // Try Grok-specific selectors first
      const grokSelectors = [
        'div[dir="ltr"][class*="css-146c3p1"]',
        'div[dir="ltr"][class*="r-bcqeeo"]',
        'div.css-175oi2r.r-3pj75a div[dir="ltr"]',
        'div[class*="r-13qz1uu"] div[dir="ltr"]',
      ];
      
      for (const sel of grokSelectors) {
        const elements = document.querySelectorAll(sel);
        for (const el of Array.from(elements)) {
          if (el.closest('nav, header, button, [role="button"], [role="navigation"]')) continue;
          const text = el.textContent?.trim() || '';
          if (text.length > 100) {
            candidates.push({ element: el, length: text.length });
          }
        }
      }
      
      // Fallback to div[dir="ltr"] if no specific matches
      if (candidates.length === 0) {
        const textDivs = Array.from(document.querySelectorAll('div[dir="ltr"], div[dir="auto"]'));
        
        for (const div of textDivs) {
          if (div.closest('nav, header, button, [role="button"], [role="navigation"]')) continue;
          const text = div.textContent?.trim() || '';
          if (text.length > 100) {
            candidates.push({ element: div, length: text.length });
          }
        }
      }
      
      if (candidates.length > 0) {
        // IMPORTANT: Get the LAST element (newest response), not the longest
        // candidates array is in document order, so the last one is the most recent response
        const best = candidates[candidates.length - 1].element;
        
        // Try to convert HTML to markdown
        const md = htmlToMarkdown(best);
        if (md.length > 0) return md;
        
        // Fallback to innerText with some formatting preservation
        return best.textContent?.trim() || '';
      }
      
      return '';
    });
    
    if (responseMarkdown && responseMarkdown.length > 0) {
      if (GROK_VERBOSE_EXTRACTION_LOGS) {
        console.log('[Grok] HTML extraction found content, length:', responseMarkdown.length);
      }
      return responseMarkdown;
    }
    
    // Method 3: Guaranteed fallback - body.innerText (we know this works)
    if (GROK_VERBOSE_EXTRACTION_LOGS) {
      console.log('[Grok] HTML extraction failed, using body.innerText fallback...');
    }
    const innerTextFallback = await page.evaluate(() => {
      const bodyText = document.body.innerText || '';
      const lines = bodyText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
      
      const UI_PATTERNS = [
        /^grok$/i, /^home$/i, /^explore$/i, /^notifications$/i, /^messages$/i,
        /^premium$/i, /^profile$/i, /^more$/i, /^communities$/i, /^post$/i,
        /^following$/i, /^followers$/i, /^search$/i, /^trending$/i,
        /^see new posts$/i, /^think harder$/i, /^ask grok$/i, /^new chat$/i,
        /^deepsearch$/i, /^copy text$/i, /^copy markdown$/i, /^auto$/i,
        /^what is happening$/i, /^subscribe$/i, /^sign up$/i, /^log in$/i,
        /^\d+$/, /^\d+:\d+/, /^·$/, /^Share$/i, /^Like$/i, /^Repost$/i,
        /^Bookmark$/i, /^Reply$/i, /^Quote$/i
      ];
      
      const textBlocks: string[] = [];
      let currentBlock: string[] = [];
      
      for (const line of lines) {
        const isUI = UI_PATTERNS.some(p => p.test(line)) || line.length < 3;
        if (isUI) {
          if (currentBlock.length > 0) {
            const block = currentBlock.join('\n').trim();
            if (block.length > 50) textBlocks.push(block);
            currentBlock = [];
          }
        } else {
          currentBlock.push(line);
        }
      }
      if (currentBlock.length > 0) {
        const block = currentBlock.join('\n').trim();
        if (block.length > 50) textBlocks.push(block);
      }
      
      if (textBlocks.length > 0) {
        textBlocks.sort((a, b) => b.length - a.length);
        return textBlocks[0];
      }
      return '';
    });
    
    if (innerTextFallback && innerTextFallback.length > 0) {
      if (GROK_VERBOSE_EXTRACTION_LOGS) {
        console.log('[Grok] innerText fallback found content, length:', innerTextFallback.length);
      }
      return innerTextFallback;
    }
    
    if (GROK_VERBOSE_EXTRACTION_LOGS) {
      console.log('[Grok] No content found via any method');
    }
    return '';
  } catch (e) {
    console.error('[Grok] Error getting response:', e);
    return '';
  }
}

async function waitForCompletion(
  page: Page,
  timeout = 120000,
  options?: { previousContent?: string; promptSent?: string }
): Promise<string> {
  const startTime = Date.now();
  let lastContent = '';
  let stableCount = 0;
  let peakContentLen = 0;
  let pollCount = 0;
  const previousContent = options?.previousContent || '';
  const promptSent = options?.promptSent || '';
  const hasPreviousContent = previousContent.trim().length > 0;
  
  console.log('[Grok] Waiting for response to complete...');
  
  // Ensure page is focused for response extraction (Grok requires focus)
  await page.bringToFront();
  await new Promise(r => setTimeout(r, 3000));
  
  while (Date.now() - startTime < timeout) {
    let generating = false;
    try {
      generating = await isGenerating(page);
      pollCount++;
      const useHeavyFallback = !generating || pollCount % 3 === 0;
      const content = await getLatestResponse(page, { heavyFallback: useHeavyFallback });
      const sameAsPrevious =
        hasPreviousContent &&
        looksLikeSameResponse(content, previousContent);
      const promptEcho = promptSent.length > 0 && looksLikePromptEcho(content, promptSent);
      const hasNewExtractedContent =
        content.length > 0 &&
        !sameAsPrevious &&
        !promptEcho;
      
      // Track peak content length to detect truncation
      if (content.length > peakContentLen) {
        peakContentLen = content.length;
      }
      
      if (
        GROK_VERBOSE_POLL_LOGS &&
        (pollCount % 4 === 0 || content.length !== lastContent.length || !generating)
      ) {
        console.log(`[Grok] Poll: generating=${generating}, contentLen=${content.length}, peak=${peakContentLen}, stable=${stableCount}`);
      }

      if (GROK_VERBOSE_POLL_LOGS && (sameAsPrevious || promptEcho)) {
        console.log(
          `[Grok] Ignoring extraction candidate (sameAsPrevious=${sameAsPrevious}, promptEcho=${promptEcho}, len=${content.length})`
        );
      }
      
      if (hasNewExtractedContent) {
        if (!generating && content === lastContent) {
          stableCount++;
          // Wait for 5 stable polls (more time for markdown to render)
          if (stableCount >= 5) {
            // Extra wait to ensure markdown is fully rendered
            console.log('[Grok] Content appears stable, waiting 3s for full markdown...');
            await new Promise(r => setTimeout(r, 3000));
            
            // Get content one more time after the extra wait
            const finalContent = await getLatestResponse(page, { heavyFallback: true });
            const finalIsOld = hasPreviousContent && looksLikeSameResponse(finalContent, previousContent);
            const finalIsEcho = promptSent.length > 0 && looksLikePromptEcho(finalContent, promptSent);
            if (GROK_VERBOSE_POLL_LOGS) {
              console.log(`[Grok] Final content length: ${finalContent.length}`);
            }

            if (finalIsOld || finalIsEcho) {
              return content;
            }

            // Return the longer of the two
            if (finalContent.length > content.length) {
              if (GROK_VERBOSE_POLL_LOGS) {
                console.log('[Grok] Found more content after waiting');
              }
              return finalContent;
            }
            return content;
          }
        } else {
          stableCount = 0;
          lastContent = content;
        }
      }
    } catch (e) {
      console.error('[Grok] Poll error:', e);
    }
    const pollDelayMs = generating ? 900 : 650;
    await new Promise(r => setTimeout(r, pollDelayMs));
  }
  
  console.log('[Grok] Timeout reached, returning last content');
  const fallback = lastContent || await getLatestResponse(page, { heavyFallback: true });
  if (
    (hasPreviousContent && looksLikeSameResponse(fallback, previousContent)) ||
    (promptSent.length > 0 && looksLikePromptEcho(fallback, promptSent))
  ) {
    return '';
  }
  return fallback;
}

export async function checkAuth(page: Page): Promise<boolean> {
  try {
    const url = page.url();
    // Redirect if on landing page
    if (url.includes('x.ai') || !url.includes('x.com')) {
       console.log('[Grok] Redirecting to x.com/i/grok');
       await page.goto('https://x.com/i/grok', { waitUntil: 'domcontentloaded' });
       await new Promise(r => setTimeout(r, 3000));
    }
    const input = await findElement(page, SELECTORS.input);
    return input !== null;
  } catch {
    return false;
  }
}

export async function sendMessage(page: Page, prompt: string): Promise<SendMessageResponse> {
  console.log('[Grok] sendMessage called');
  
  try {
    const previousResponse = await getLatestResponse(page, { heavyFallback: true });

    // IMPORTANT: Bring page to front - Grok requires window focus to process messages
    console.log('[Grok] Bringing page to front (Grok requires window focus)...');
    await page.bringToFront();
    await new Promise(r => setTimeout(r, 500));
    
    // 1. Ensure absolute URL correctness
    const url = page.url();
    if (!url.includes('x.com/i/grok')) {
      console.log('[Grok] Fixing URL -> x.com/i/grok');
      await page.goto('https://x.com/i/grok', { waitUntil: 'domcontentloaded' });
      await new Promise(r => setTimeout(r, 4000));
    }
    
    // 2. Find input
    const input = await waitForAny(page, SELECTORS.input, 15000);
    if (!input) {
      throw new Error('Input field not found - please log in to X');
    }
    
    console.log('[Grok] Focusing input...');
    await input.click();
    await new Promise(r => setTimeout(r, 500));
    
    // 3. Clear and Type
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await new Promise(r => setTimeout(r, 200));
    
    const textToType = prompt.replace(/\n/g, ' ').trim();
    await page.keyboard.type(textToType, { delay: 5 });
    
    // Dispatch input event to trigger React state update and enable send button
    await page.evaluate(() => {
      const input = document.querySelector('textarea') ||
                   document.querySelector('[contenteditable="true"]');
      if (input) {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    
    console.log('[Grok] Text typed');
    await new Promise(r => setTimeout(r, 500));
    
    // 4. Try regular Enter first, then Ctrl+Enter as fallback
    console.log('[Grok] Sending via Enter...');
    await page.keyboard.press('Enter');
    
    // Wait a moment to see if Enter worked
    await new Promise(r => setTimeout(r, 500));
    
    // Also try Ctrl+Enter as backup
    console.log('[Grok] Also trying Ctrl+Enter as backup...');
    await page.keyboard.down('Control');
    await page.keyboard.press('Enter');
    await page.keyboard.up('Control');
    
    const response = await waitForCompletion(page, 120000, {
      previousContent: previousResponse,
      promptSent: textToType,
    });
    return {
      provider: 'grok',
      content: response,
      success: response.length > 0,
    };
  } catch (error) {
    console.error('[Grok] Error:', error);
    return {
      provider: 'grok',
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Upload a file to Grok
 */
export async function uploadFile(page: Page, filePath: string): Promise<boolean> {
  console.log('[Grok] uploadFile called:', filePath);
  
  try {
    // Method 1: Direct file input
    const fileInput = await findElement(page, SELECTORS.fileInput);
    if (fileInput) {
      console.log('[Grok] Found file input via selector, uploading directly');
      await (fileInput as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
      await new Promise(r => setTimeout(r, 2000));
      return true;
    }
    
    // Method 2: Click attach button and wait for file chooser
    const attachButton = await findElement(page, SELECTORS.attachButton);
    if (attachButton) {
      console.log('[Grok] Found attach button, using file chooser');
      try {
        const [fileChooser] = await Promise.all([
          page.waitForFileChooser({ timeout: 5000 }),
          attachButton.click(),
        ]);
        await fileChooser.accept([filePath]);
        await new Promise(r => setTimeout(r, 2000));
        return true;
      } catch {
        console.log('[Grok] File chooser method failed, trying fallback');
      }
    }
    
    // Method 3: Find ANY file input in DOM
    console.log('[Grok] Trying fallback: searching for any input[type=file]...');
    const allFileInputs = await page.$$('input[type="file"]');
    console.log(`[Grok] Found ${allFileInputs.length} file input(s) in DOM`);
    
    if (allFileInputs.length > 0) {
      for (const input of allFileInputs) {
        try {
          await input.uploadFile(filePath);
          console.log('[Grok] Successfully uploaded via fallback file input');
          await new Promise(r => setTimeout(r, 2000));
          return true;
        } catch {
          console.log('[Grok] Upload failed for this input, trying next...');
        }
      }
    }
    
    console.log('[Grok] No working file input found after all methods');
    return false;
  } catch (error) {
    console.error('[Grok] uploadFile error:', error);
    return false;
  }
}

export async function startNewChat(page: Page): Promise<void> {
  try {
    await page.goto('https://x.com/i/grok', { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 4000));
  } catch (e) {
    console.error('[Grok] startNewChat error:', e);
  }
}
