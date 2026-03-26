/**
 * DeepSeek Puppeteer Automation
 * Optimized for markdown extraction and reliable message sending
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';
import { extractMarkdownFromPage } from '../markdown-extractor';
import path from 'path';
import fs from 'fs';

const DEEPSEEK_VERBOSE_POLL_LOGS = process.env.WEBUI_VERBOSE_POLL_LOGS === '1';

const SELECTORS = {
  input: [
    '#chat-input',
    'textarea[placeholder*="Message"]',
    'textarea[placeholder*="message"]',
    'textarea[placeholder*="Send"]',
    'textarea[placeholder*="DeepSeek"]',
    'textarea',
    '[contenteditable="true"]',
  ],

  sendButton: [
    'div[role="button"][aria-disabled="false"]',
    'button[class*="send"]',
    'button[data-testid="send-button"]',
    'button[aria-label*="Send"]',
    'button[aria-label*="send"]',
    'button[type="submit"]:not([disabled])',
    'button:not([disabled]):has(svg)',
  ],

  assistantMessage: [
    '.ds-markdown',
    '[data-role="assistant"] .ds-markdown',
    '[data-role="assistant"]',
    'div[class*="markdown"]',
    '.markdown-body',
    '.prose',
  ],

  loading: [
    'button[aria-label*="Stop"]',
    'button[aria-label*="stop"]',
    '[data-testid="stop-button"]',
    'div[class*="loading"]',
    'div[class*="generating"]',
    'svg.animate-spin',
    '.cursor-blink',
  ],

  // File attachment selectors.
  attachButton: [
    'button[aria-label*="Upload"]',
    'button[aria-label*="Attach"]',
    'button[aria-label*="file"]',
    'button[aria-label*="File"]',
    'button[title*="Upload"]',
    'button[title*="Attach"]',
    '[data-testid*="upload"]',
    '[data-testid*="attach"]',
    'label[for*="file"]',
  ],

  fileInput: [
    'input[type="file"][accept]',
    'input[type="file"]',
  ],

  attachmentIndicator: [
    '[aria-label*="Remove file"]',
    '[aria-label*="Delete file"]',
    '[aria-label*="Remove attachment"]',
    '[aria-label*="Delete attachment"]',
    '[data-testid*="attachment"]',
    '[data-testid*="file"]',
    '[class*="attachment"]',
    '[class*="upload-file"]',
    'img[src^="blob:"]',
  ],
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.heic': 'image/heic',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
  };
  return map[ext] || 'application/octet-stream';
}

function buildFileHints(fileName: string): string[] {
  const noExt = fileName.replace(/\.[^.]+$/, '');
  const hints = new Set<string>();
  const add = (value: string) => {
    const v = (value || '').trim();
    if (v.length >= 6) hints.add(v);
  };

  add(fileName);
  add(noExt);
  add(noExt.slice(0, 8));
  add(noExt.slice(0, 12));
  return Array.from(hints);
}

async function simulateDropOrPasteUpload(page: Page, filePath: string): Promise<boolean> {
  try {
    const fileBuffer = await fs.promises.readFile(filePath);
    const base64 = fileBuffer.toString('base64');
    const fileName = path.basename(filePath);
    const mimeType = getMimeType(filePath);

    return await page.evaluate(
      ({ selectors, fileName: fName, mimeType: mType, b64 }) => {
        const target = selectors
          .map((sel) => {
            try {
              return document.querySelector(sel) as HTMLElement | null;
            } catch {
              return null;
            }
          })
          .find((el) => {
            if (!el) return false;
            const rect = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);
            return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
          });

        if (!target) return false;

        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const file = new File([bytes], fName, { type: mType });
        const dt = new DataTransfer();
        dt.items.add(file);

        const dragEnter = new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt });
        const dragOver = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt });
        const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
        target.dispatchEvent(dragEnter);
        target.dispatchEvent(dragOver);
        target.dispatchEvent(drop);

        const paste = new Event('paste', { bubbles: true, cancelable: true }) as unknown as ClipboardEvent;
        Object.defineProperty(paste, 'clipboardData', { value: dt });
        target.dispatchEvent(paste);

        return true;
      },
      { selectors: SELECTORS.input, fileName, mimeType, b64: base64 }
    );
  } catch {
    return false;
  }
}

async function findElement(page: Page, selectors: string[]): Promise<import('puppeteer-core').ElementHandle | null> {
  for (const selector of selectors) {
    try {
      const element = await page.$(selector);
      if (element) return element;
    } catch {}
  }
  return null;
}

async function isVisible(page: Page, element: import('puppeteer-core').ElementHandle): Promise<boolean> {
  return await element.evaluate((el) => {
    const htmlEl = el as HTMLElement;
    const rect = htmlEl.getBoundingClientRect();
    const style = window.getComputedStyle(htmlEl);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      style.opacity !== '0'
    );
  });
}

async function findPrimaryInput(page: Page): Promise<import('puppeteer-core').ElementHandle | null> {
  const chatInput = await page.$('#chat-input');
  if (chatInput && await isVisible(page, chatInput)) return chatInput;

  const candidates = await findElements(page, SELECTORS.input);
  for (const input of candidates) {
    try {
      if (!(await isVisible(page, input))) continue;
      const isComposer = await input.evaluate((el) => {
        const node = el as HTMLElement;
        const rect = node.getBoundingClientRect();
        const inSidebar = !!node.closest('nav, aside, header');
        return !inSidebar && rect.bottom > window.innerHeight * 0.45;
      });
      if (isComposer) return input;
    } catch {
      // Ignore stale element
    }
  }

  return null;
}

async function findComposerButtons(
  page: Page,
  selectors: string[]
): Promise<import('puppeteer-core').ElementHandle[]> {
  const all = await findElements(page, selectors);
  const results: import('puppeteer-core').ElementHandle[] = [];

  for (const btn of all) {
    try {
      if (!(await isVisible(page, btn))) continue;
      const isComposerButton = await btn.evaluate((el) => {
        const node = el as HTMLElement;
        const rect = node.getBoundingClientRect();
        const inSidebar = !!node.closest('nav, aside, header');
        return !inSidebar && rect.bottom > window.innerHeight * 0.45;
      });
      if (isComposerButton) results.push(btn);
    } catch {
      // Ignore stale element
    }
  }

  return results;
}

async function findLikelyAttachButtons(page: Page): Promise<import('puppeteer-core').ElementHandle[]> {
  const buttons = await page.$$('button, div[role="button"]');
  const scored: Array<{ score: number; handle: import('puppeteer-core').ElementHandle }> = [];

  for (const btn of buttons) {
    try {
      const metrics = await btn.evaluate((node) => {
        const el = node as HTMLElement;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        const visible =
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          style.opacity !== '0';
        const text = (el.innerText || '').trim().toLowerCase();
        const aria = (el.getAttribute('aria-label') || '').toLowerCase();
        const title = (el.getAttribute('title') || '').toLowerCase();
        const cls = (el.getAttribute('class') || '').toLowerCase();
        const hasSvg = !!el.querySelector('svg');
        const bg = style.backgroundColor || '';
        return {
          visible,
          text,
          aria,
          title,
          cls,
          hasSvg,
          left: rect.left,
          bottom: rect.bottom,
          transparentBg: !bg || bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)',
        };
      });

      if (!metrics.visible) continue;
      if (metrics.bottom < 350) continue;
      if (metrics.left < 350) continue;
      if (!metrics.hasSvg) continue;
      if (metrics.text.includes('deepthink') || metrics.text.includes('search') || metrics.text.includes('tool')) continue;
      if (
        metrics.aria.includes('send') ||
        metrics.title.includes('send') ||
        metrics.cls.includes('send')
      ) continue;

      let score = 0;
      if (
        metrics.aria.includes('attach') ||
        metrics.aria.includes('upload') ||
        metrics.aria.includes('file') ||
        metrics.title.includes('attach') ||
        metrics.title.includes('upload') ||
        metrics.title.includes('file') ||
        metrics.cls.includes('attach') ||
        metrics.cls.includes('upload') ||
        metrics.cls.includes('paperclip') ||
        metrics.cls.includes('clip')
      ) score += 30;
      if (metrics.text.length === 0) score += 8;
      if (metrics.transparentBg) score += 5;
      if (metrics.left > 700) score += 4;

      if (score >= 8) {
        scored.push({ score, handle: btn });
      }
    } catch {
      // Ignore stale button handle.
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((item) => item.handle);
}

async function findElements(page: Page, selectors: string[]): Promise<import('puppeteer-core').ElementHandle[]> {
  const elements: import('puppeteer-core').ElementHandle[] = [];
  for (const selector of selectors) {
    try {
      const found = await page.$$(selector);
      if (found.length > 0) {
        elements.push(...found);
      }
    } catch {}
  }
  return elements;
}

async function pickBestFileInput(
  page: Page,
  inputs: import('puppeteer-core').ElementHandle[]
): Promise<import('puppeteer-core').ElementHandle | null> {
  let best: import('puppeteer-core').ElementHandle | null = null;
  let bestScore = -Infinity;

  for (const input of inputs) {
    try {
      const metrics = await input.evaluate((el) => {
        const node = el as HTMLInputElement;
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        const visible = rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
        const enabled = !node.disabled;
        const accept = node.getAttribute('accept') || '';
        const inSidebar = !!node.closest('nav, aside, header');
        return {
          visible,
          enabled,
          accept,
          bottom: rect.bottom,
          inSidebar,
        };
      });

      let score = 0;
      if (metrics.enabled) score += 6;
      if (metrics.visible) score += 8;
      if (!metrics.inSidebar) score += 4;
      if (/image|jpg|jpeg|png|webp|heic|pdf/i.test(metrics.accept)) score += 5;
      if (metrics.bottom > 0) {
        score += Math.min(metrics.bottom / 100, 12);
      }

      if (score > bestScore) {
        bestScore = score;
        best = input;
      }
    } catch {
      // Ignore stale candidate.
    }
  }

  if (best) return best;
  return inputs.length > 0 ? inputs[0] : null;
}

async function waitForAny(page: Page, selectors: string[], timeout = 10000): Promise<import('puppeteer-core').ElementHandle | null> {
  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    try {
      const element = await findElement(page, selectors);
      if (element) return element;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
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

/**
 * Extract markdown-formatted content from DeepSeek's response
 * Uses the shared markdown extractor for consistency
 */
async function getLatestResponseWithMarkdown(page: Page): Promise<string> {
  return await extractMarkdownFromPage(page, SELECTORS.assistantMessage);
}

async function waitForCompletion(page: Page, timeout = 120000): Promise<string> {
  const startTime = Date.now();
  let lastContent = '';
  let stableCount = 0;
  let emptyIdleCount = 0;
  let loop = 0;
  let prevGenerating = false;

  // Shorter initial wait
  await new Promise(r => setTimeout(r, 2000));

  while (Date.now() - startTime < timeout) {
    let generating = false;
    try {
      generating = await isGenerating(page);
      const content = await getLatestResponseWithMarkdown(page);
      loop++;
      if (
        DEEPSEEK_VERBOSE_POLL_LOGS &&
        (loop % 10 === 0 || generating !== prevGenerating || content.length !== lastContent.length)
      ) {
        console.log(`[DeepSeek] Poll: gen=${generating}, len=${content.length}, stable=${stableCount}, empty=${emptyIdleCount}`);
      }
      prevGenerating = generating;

      if (content.length > 0) {
        emptyIdleCount = 0;
        if (!generating && content === lastContent) {
          stableCount++;
          // Reduced from 3 to 2 stable checks for faster detection
          if (stableCount >= 2) {
            return content;
          }
        } else {
          stableCount = 0;
          lastContent = content;
        }
      } else {
        if (!generating) {
          emptyIdleCount++;
          // If nothing appears for ~12s after generation has stopped, fail fast.
          if (emptyIdleCount >= 24) {
            break;
          }
        } else {
          emptyIdleCount = 0;
        }
      }
    } catch {}

    const pollDelayMs = generating ? 700 : 500;
    await new Promise(r => setTimeout(r, pollDelayMs));
  }

  return lastContent || await getLatestResponseWithMarkdown(page);
}

type AttachmentSnapshot = {
  signalCount: number;
  removeControlCount: number;
  hintMatchCount: number;
  noTextExtractedCount: number;
  selectedFileInputCount: number;
  blobImageCount: number;
};

async function getAttachmentSnapshot(page: Page, fileHints: string[]): Promise<AttachmentSnapshot> {
  return await page.evaluate(
    ({ selectors, hints }) => {
      const countOccurrences = (text: string, needle: string): number => {
        if (!text || !needle) return 0;
        let count = 0;
        let idx = 0;
        while (true) {
          idx = text.indexOf(needle, idx);
          if (idx === -1) break;
          count++;
          idx += needle.length;
        }
        return count;
      };

      let signalCount = 0;
      for (const selector of selectors) {
        try {
          signalCount += document.querySelectorAll(selector).length;
        } catch {
          // Ignore invalid selectors
        }
      }

      const removeControlSelectors = [
        'button[aria-label*="Remove"]',
        'button[aria-label*="Delete"]',
        '[role="button"][aria-label*="Remove"]',
        '[role="button"][aria-label*="Delete"]',
      ];
      let removeControlCount = 0;
      for (const selector of removeControlSelectors) {
        try {
          removeControlCount += document.querySelectorAll(selector).length;
        } catch {
          // Ignore invalid selectors
        }
      }

      const bodyText = (document.body?.innerText || '').toLowerCase();
      let hintMatchCount = 0;
      for (const hint of hints) {
        hintMatchCount += countOccurrences(bodyText, String(hint || '').toLowerCase());
      }

      const noTextExtractedCount =
        countOccurrences(bodyText, 'no text extracted') +
        countOccurrences(bodyText, 'no se extrajo texto');

      let selectedFileInputCount = 0;
      try {
        const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
        selectedFileInputCount = fileInputs.reduce((acc, input) => {
          const el = input as HTMLInputElement;
          return acc + ((el.files && el.files.length > 0) ? 1 : 0);
        }, 0);
      } catch {
        selectedFileInputCount = 0;
      }

      let blobImageCount = 0;
      try {
        blobImageCount = document.querySelectorAll('img[src^="blob:"]').length;
      } catch {
        blobImageCount = 0;
      }

      return {
        signalCount,
        removeControlCount,
        hintMatchCount,
        noTextExtractedCount,
        selectedFileInputCount,
        blobImageCount,
      };
    },
    { selectors: SELECTORS.attachmentIndicator, hints: fileHints }
  );
}

type AttachmentWaitResult = 'success' | 'invalid' | 'none';

async function waitForAttachment(
  page: Page,
  initialSnapshot: AttachmentSnapshot,
  fileHints: string[],
  timeout = 12000
): Promise<AttachmentWaitResult> {
  const startTime = Date.now();

  while (Date.now() - startTime < timeout) {
    const state = await getAttachmentSnapshot(page, fileHints);
    const invalid = state.noTextExtractedCount > initialSnapshot.noTextExtractedCount;
    const strongSuccess =
      state.selectedFileInputCount > initialSnapshot.selectedFileInputCount ||
      state.blobImageCount > initialSnapshot.blobImageCount;
    const weakSignal =
      state.signalCount > initialSnapshot.signalCount ||
      state.removeControlCount > initialSnapshot.removeControlCount ||
      state.hintMatchCount > initialSnapshot.hintMatchCount;

    if (invalid) {
      console.log('[DeepSeek] Attachment marked invalid by UI (No text extracted)');
      return 'invalid';
    }

    if (strongSuccess) {
      const reasons: string[] = [];
      if (state.selectedFileInputCount > initialSnapshot.selectedFileInputCount) reasons.push('selectedFileInput');
      if (state.blobImageCount > initialSnapshot.blobImageCount) reasons.push('blobImage');
      if (state.signalCount > initialSnapshot.signalCount) reasons.push('signalCount');
      if (state.removeControlCount > initialSnapshot.removeControlCount) reasons.push('removeControl');
      if (state.hintMatchCount > initialSnapshot.hintMatchCount) reasons.push('fileHint');
      console.log(`[DeepSeek] Attachment detected via ${reasons.join(', ')}`);
      return 'success';
    }

    // If only weak signals appear, keep waiting for stronger confirmation.
    if (weakSignal) {
      await new Promise(r => setTimeout(r, 350));
      continue;
    }

    await new Promise(r => setTimeout(r, 250));
  }

  const finalState = await getAttachmentSnapshot(page, fileHints);
  if (finalState.noTextExtractedCount > initialSnapshot.noTextExtractedCount) {
    console.log('[DeepSeek] Attachment marked invalid by UI after timeout');
    return 'invalid';
  }

  if (
    finalState.selectedFileInputCount > initialSnapshot.selectedFileInputCount ||
    finalState.blobImageCount > initialSnapshot.blobImageCount
  ) {
    console.log('[DeepSeek] Attachment detected after timeout via strong signal');
    return 'success';
  }

  return 'none';
}

async function clearComposerAttachments(page: Page): Promise<void> {
  await page.evaluate(() => {
    const selectors = [
      'button[aria-label*="Remove"]',
      'button[aria-label*="Delete"]',
      '[role="button"][aria-label*="Remove"]',
      '[role="button"][aria-label*="Delete"]',
      '[class*="attachment"] button',
      '[class*="upload"] button',
    ];

    const clicked = new Set<HTMLElement>();
    for (const selector of selectors) {
      let elements: NodeListOf<Element> = [] as unknown as NodeListOf<Element>;
      try {
        elements = document.querySelectorAll(selector);
      } catch {
        continue;
      }

      for (const el of Array.from(elements)) {
        const node = el as HTMLElement;
        if (clicked.has(node)) continue;
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        if (rect.bottom < window.innerHeight * 0.45) continue;
        clicked.add(node);
        node.click();
      }
    }

    // Clear any stale file input selection so the next upload can be detected reliably.
    const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'));
    for (const input of fileInputs) {
      try {
        const el = input as HTMLInputElement;
        el.value = '';
      } catch {
        // Ignore non-writable inputs.
      }
    }
  });
  await new Promise(r => setTimeout(r, 350));
}

async function hasComposerText(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const input = document.querySelector('#chat-input') ||
      document.querySelector('textarea') ||
      document.querySelector('[contenteditable="true"]');
    if (!input) return false;
    const area = input as HTMLTextAreaElement;
    const text = typeof area.value === 'string' ? area.value : ((input as HTMLElement).innerText || (input as HTMLElement).textContent || '');
    return text.trim().length > 0;
  });
}

async function clickLikelySendButton(page: Page): Promise<boolean> {
  return await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button, div[role="button"]'));
    let best: HTMLElement | null = null;
    let bestScore = -Infinity;

    for (const node of buttons) {
      const el = node as HTMLElement;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.bottom < window.innerHeight * 0.45) continue;
      if (rect.left < window.innerWidth * 0.55) continue;

      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') continue;

      const text = (el.innerText || '').trim().toLowerCase();
      if (text.includes('deepthink') || text.includes('search') || text.includes('tool')) continue;

      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      const title = (el.getAttribute('title') || '').toLowerCase();
      const cls = (el.getAttribute('class') || '').toLowerCase();
      const hasSvg = !!el.querySelector('svg');
      if (!hasSvg) continue;

      let score = 0;
      if (aria.includes('send') || title.includes('send') || cls.includes('send')) score += 20;
      if (text.length === 0) score += 8;
      if (rect.left > window.innerWidth * 0.88) score += 10;

      const bg = style.backgroundColor || '';
      if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') score += 6;

      // Slightly prefer larger circular buttons often used for send.
      const ratio = rect.width > 0 ? rect.height / rect.width : 0;
      if (ratio > 0.8 && ratio < 1.2) score += 2;

      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (!best) return false;
    best.click();
    return true;
  });
}

async function dispatchMessageSend(page: Page): Promise<boolean> {
  // Try strict send-button click first.
  const clicked = await clickLikelySendButton(page);
  if (clicked) {
    await new Promise(r => setTimeout(r, 700));
    const sentByClick = !(await hasComposerText(page)) || await isGenerating(page);
    if (sentByClick) {
      console.log('[DeepSeek] Send confirmed via send button');
      return true;
    }
    console.log('[DeepSeek] Send click did not dispatch message, trying keyboard fallbacks');
  }

  // Fallback 1: Enter
  await page.keyboard.press('Enter');
  await new Promise(r => setTimeout(r, 600));
  const sentByEnter = !(await hasComposerText(page)) || await isGenerating(page);
  if (sentByEnter) {
    console.log('[DeepSeek] Send confirmed via Enter');
    return true;
  }

  // Fallback 2: Ctrl+Enter
  await page.keyboard.down('Control');
  await page.keyboard.press('Enter');
  await page.keyboard.up('Control');
  await new Promise(r => setTimeout(r, 600));
  const sentByCtrlEnter = !(await hasComposerText(page)) || await isGenerating(page);
  if (sentByCtrlEnter) {
    console.log('[DeepSeek] Send confirmed via Ctrl+Enter');
    return true;
  }

  return false;
}

async function focusComposerInput(
  page: Page,
  input: import('puppeteer-core').ElementHandle
): Promise<void> {
  try {
    await input.click();
    return;
  } catch (error) {
    console.warn('[DeepSeek] input.click() failed, trying focus fallbacks:', error);
  }

  try {
    await input.evaluate((el) => {
      const node = el as HTMLElement;
      node.focus();
      node.click();
      node.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    return;
  } catch {
    // Continue to next fallback.
  }

  try {
    const box = await input.boundingBox();
    if (box) {
      await page.mouse.click(box.x + Math.max(2, box.width / 2), box.y + Math.max(2, box.height / 2));
      return;
    }
  } catch {
    // Continue to selector-based fallback.
  }

  await page.evaluate((selectors: string[]) => {
    function isVisible(el: Element): boolean {
      const node = el as HTMLElement;
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        style.opacity !== '0'
      );
    }

    for (const selector of selectors) {
      const candidates = Array.from(document.querySelectorAll(selector)).filter(isVisible);
      if (candidates.length === 0) continue;
      const node = candidates[candidates.length - 1] as HTMLElement;
      node.focus();
      node.click();
      node.dispatchEvent(new Event('focus', { bubbles: true }));
      return;
    }
  }, SELECTORS.input);
}

export async function checkAuth(page: Page): Promise<boolean> {
  try {
    await new Promise(r => setTimeout(r, 1500));
    const input = await findPrimaryInput(page);
    return input !== null;
  } catch {
    return false;
  }
}

export async function sendMessage(page: Page, prompt: string): Promise<SendMessageResponse> {
  console.log('[DeepSeek] sendMessage called, length:', prompt.length);

  try {
    await new Promise(r => setTimeout(r, 500));

    const input = await findPrimaryInput(page) ?? await waitForAny(page, SELECTORS.input, 15000);
    if (!input) {
      throw new Error('Input field not found - make sure you are logged in to DeepSeek');
    }

    // Focus composer with fallbacks; prevents false failures when click() times out.
    console.log('[DeepSeek] Focusing input');
    await focusComposerInput(page, input);
    await new Promise(r => setTimeout(r, 200));

    // Clear any existing content
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await new Promise(r => setTimeout(r, 100));

    // Type the message using keyboard (this works with React controlled inputs)
    // Replace newlines with spaces to avoid Enter key issues
    const textToType = prompt.replace(/\n/g, ' ');
    console.log('[DeepSeek] Typing message using keyboard.type()...');
    // Faster typing - reduced delay from 5ms to 2ms
    await page.keyboard.type(textToType, { delay: 2 });

    // Dispatch input event to trigger React state update and enable send button
    await page.evaluate(() => {
      const input = document.querySelector('#chat-input') ||
                   document.querySelector('textarea') ||
                   document.querySelector('[contenteditable="true"]');
      if (input) {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    console.log('[DeepSeek] Text typed successfully');
    await new Promise(r => setTimeout(r, 500));

    const sent = await dispatchMessageSend(page);
    if (!sent) {
      throw new Error('Failed to dispatch send action (button and keyboard fallbacks)');
    }

    const response = await waitForCompletion(page);

    return {
      provider: 'deepseek',
      content: response,
      success: response.length > 0,
      error: response.length === 0 ? 'No response detected' : undefined,
    };
  } catch (error) {
    console.error('[DeepSeek] Error:', error);
    return {
      provider: 'deepseek',
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Upload a file to DeepSeek.
 */
export async function uploadFile(page: Page, filePath: string): Promise<boolean> {
  console.log('[DeepSeek] uploadFile called:', filePath);

  try {
    await (findPrimaryInput(page) ?? waitForAny(page, SELECTORS.input, 10000));
    await clearComposerAttachments(page);

    const fileName = path.basename(filePath);
    const fileHints = buildFileHints(fileName);
    const initialSnapshot = await getAttachmentSnapshot(page, fileHints);
    let attemptedStructuredUpload = false;

    // Method 0 (preferred): drop/paste first.
    // DeepSeek file-input paths often route to OCR extraction ("No text extracted"),
    // while paste/drop can use the visual attachment path.
    console.log('[DeepSeek] Trying drop/paste upload as primary path...');
    const droppedPrimary = await simulateDropOrPasteUpload(page, filePath);
    if (droppedPrimary) {
      const primaryResult = await waitForAttachment(page, initialSnapshot, fileHints);
      if (primaryResult === 'success') {
        await new Promise(r => setTimeout(r, 1500));
        return true;
      }
      if (primaryResult === 'invalid') {
        await clearComposerAttachments(page);
        return false;
      }
    }

    // Method 1: Prefer official attach buttons with file chooser.
    let attachButtons = await findComposerButtons(page, SELECTORS.attachButton);
    if (attachButtons.length === 0) {
      const genericAttachButtons = await findLikelyAttachButtons(page);
      if (genericAttachButtons.length > 0) {
        console.log(`[DeepSeek] Using ${genericAttachButtons.length} likely attach button(s) from generic detection`);
        attachButtons = genericAttachButtons;
      }
    }
    if (attachButtons.length > 0) {
      console.log(`[DeepSeek] Found ${attachButtons.length} attach button(s), trying file chooser`);
      for (const button of attachButtons.slice(0, 8)) {
        try {
          attemptedStructuredUpload = true;
          const [fileChooser] = await Promise.all([
            page.waitForFileChooser({ timeout: 4000 }),
            button.click(),
          ]);

          await fileChooser.accept([filePath]);
          const result = await waitForAttachment(page, initialSnapshot, fileHints);
          if (result === 'success') {
            await new Promise(r => setTimeout(r, 1500));
            return true;
          }
          if (result === 'invalid') {
            await clearComposerAttachments(page);
            return false;
          }
        } catch {
          // Try next button
        }
      }
    }

    // Method 2: Try direct file inputs.
    const directInputs = await findElements(page, SELECTORS.fileInput);
    if (directInputs.length > 0) {
      console.log(`[DeepSeek] Found ${directInputs.length} file input(s), uploading directly`);
      const bestInput = await pickBestFileInput(page, directInputs);
      if (bestInput) {
        try {
          attemptedStructuredUpload = true;
          await (bestInput as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
          const result = await waitForAttachment(page, initialSnapshot, fileHints);
          if (result === 'success') {
            await new Promise(r => setTimeout(r, 1500));
            return true;
          }
          if (result === 'invalid') {
            await clearComposerAttachments(page);
            return false;
          }
        } catch {
          // Continue to next upload strategy.
        }
      }
    }

    // Method 3: Final fallback for any file input in DOM, only when no earlier
    // structured path was available to avoid duplicate "ghost" attachments.
    if (!attemptedStructuredUpload) {
      const allFileInputs = await page.$$('input[type="file"]');
      console.log(`[DeepSeek] Final fallback found ${allFileInputs.length} file input(s)`);
      const bestFallbackInput = await pickBestFileInput(page, allFileInputs);
      if (bestFallbackInput) {
        try {
          attemptedStructuredUpload = true;
          await (bestFallbackInput as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
          const result = await waitForAttachment(page, initialSnapshot, fileHints);
          if (result === 'success') {
            await new Promise(r => setTimeout(r, 1500));
            return true;
          }
          if (result === 'invalid') {
            await clearComposerAttachments(page);
            return false;
          }
        } catch {
          // Continue to drop/paste fallback.
        }
      }
    }

    if (attemptedStructuredUpload) {
      console.log('[DeepSeek] Structured upload attempted but not confirmed; skipping drop/paste fallback');
      return false;
    }

    // Method 4: Simulate drop/paste with raw file bytes.
    console.log('[DeepSeek] Trying drop/paste upload fallback...');
    const dropped = await simulateDropOrPasteUpload(page, filePath);
    const result = dropped ? await waitForAttachment(page, initialSnapshot, fileHints) : 'none';
    if (result === 'success') {
      await new Promise(r => setTimeout(r, 1500));
      return true;
    }
    if (result === 'invalid') {
      await clearComposerAttachments(page);
      return false;
    }

    console.log('[DeepSeek] No working attachment upload path found');
    return false;
  } catch (error) {
    console.error('[DeepSeek] uploadFile error:', error);
    return false;
  }
}

export async function startNewChat(page: Page): Promise<void> {
  try {
    await page.goto('https://chat.deepseek.com', {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    });

    await new Promise(r => setTimeout(r, 2000));
    console.log('[DeepSeek] Page loaded:', page.url());
    await waitForAny(page, SELECTORS.input, 10000);
  } catch (e) {
    console.error('[DeepSeek] startNewChat error:', e);
  }
}
