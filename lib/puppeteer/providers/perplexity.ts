/**
 * Perplexity Puppeteer Automation
 * Focuses on stable prompt sending + response extraction with optional attachments.
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';
import { extractMarkdownFromPage } from '../markdown-extractor';
import path from 'path';

const SELECTORS = {
  input: [
    'textarea[placeholder*="Ask"]',
    'textarea[placeholder*="ask"]',
    'textarea[aria-label*="Ask"]',
    'textarea[aria-label*="ask"]',
    'textarea',
    '[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"]',
  ],

  sendButton: [
    'button[aria-label*="Submit"]',
    'button[aria-label*="submit"]',
    'button[aria-label*="Send"]',
    'button[aria-label*="send"]',
    'button[type="submit"]:not([disabled])',
    'button[data-testid*="submit"]',
    'button[data-testid*="send"]',
  ],

  assistantMessage: [
    '[data-testid*="answer"]',
    'main article',
    'main div[class*="prose"]',
    'main div[class*="markdown"]',
    'main [data-message-author-role="assistant"]',
  ],

  loading: [
    'button[aria-label*="Stop"]',
    'button[aria-label*="stop"]',
    'button[aria-label*="Cancel"]',
    'button[aria-label*="cancel"]',
    '[data-testid*="stop"]',
    '[data-testid*="cancel"]',
    'svg.animate-spin',
  ],

  attachButton: [
    'button[aria-label*="Attach"]',
    'button[aria-label*="attach"]',
    'button[aria-label*="Upload"]',
    'button[aria-label*="upload"]',
    'button[title*="Attach"]',
    'button[title*="Upload"]',
    'button[data-testid*="attach"]',
    'button[data-testid*="upload"]',
  ],

  fileInput: [
    'input[type="file"][accept]',
    'input[type="file"]',
  ],
};

async function isVisible(page: Page, element: import('puppeteer-core').ElementHandle): Promise<boolean> {
  try {
    return await element.evaluate((el) => {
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
    });
  } catch {
    return false;
  }
}

async function findElement(page: Page, selectors: string[]): Promise<import('puppeteer-core').ElementHandle | null> {
  for (const selector of selectors) {
    try {
      const elements = await page.$$(selector);
      if (elements.length === 0) continue;
      for (let i = elements.length - 1; i >= 0; i--) {
        if (await isVisible(page, elements[i])) return elements[i];
      }
    } catch {
      // Try next selector.
    }
  }
  return null;
}

async function findElements(page: Page, selectors: string[]): Promise<import('puppeteer-core').ElementHandle[]> {
  const results: import('puppeteer-core').ElementHandle[] = [];
  for (const selector of selectors) {
    try {
      const elements = await page.$$(selector);
      if (elements.length > 0) {
        results.push(...elements);
      }
    } catch {
      // Try next selector.
    }
  }
  return results;
}

async function waitForAny(page: Page, selectors: string[], timeout = 10000): Promise<import('puppeteer-core').ElementHandle | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const found = await findElement(page, selectors);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

async function findComposerInput(page: Page): Promise<import('puppeteer-core').ElementHandle | null> {
  const candidates = await findElements(page, SELECTORS.input);
  let best: import('puppeteer-core').ElementHandle | null = null;
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    try {
      const score = await candidate.evaluate((el) => {
        const node = el as HTMLElement;
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        if (rect.width <= 0 || rect.height <= 0) return -Infinity;
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return -Infinity;

        let s = 0;
        if (rect.bottom > window.innerHeight * 0.55) s += 14;
        if (rect.left < window.innerWidth * 0.35) s += 4;
        if (rect.width > 300) s += 4;
        if (node instanceof HTMLTextAreaElement) s += 6;
        if (node.isContentEditable || node.getAttribute('contenteditable') === 'true') s += 4;
        const placeholder = (
          node.getAttribute('placeholder') ||
          node.getAttribute('aria-label') ||
          node.getAttribute('data-placeholder') ||
          ''
        ).toLowerCase();
        if (placeholder.includes('ask') || placeholder.includes('message')) s += 8;
        return s;
      });
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    } catch {
      // Ignore candidate errors.
    }
  }

  return best;
}

async function isGenerating(page: Page): Promise<boolean> {
  const loading = await findElement(page, SELECTORS.loading);
  return loading !== null;
}

function cleanResponse(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function getLatestResponse(page: Page): Promise<string> {
  const markdown = await extractMarkdownFromPage(page, SELECTORS.assistantMessage);
  return cleanResponse(markdown);
}

async function hasComposerText(page: Page): Promise<boolean> {
  return await page.evaluate((selectors: string[]) => {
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
      try {
        const candidates = Array.from(document.querySelectorAll(selector));
        for (let i = candidates.length - 1; i >= 0; i--) {
          const candidate = candidates[i];
          if (!isVisible(candidate)) continue;
          if (candidate instanceof HTMLTextAreaElement || candidate instanceof HTMLInputElement) {
            if (candidate.value.trim().length > 0) return true;
            continue;
          }
          const contentEditable = candidate as HTMLElement;
          if (contentEditable.isContentEditable || contentEditable.getAttribute('contenteditable') === 'true') {
            const text = contentEditable.innerText || contentEditable.textContent || '';
            if (text.trim().length > 0) return true;
          }
        }
      } catch {
        // Ignore selector failures.
      }
    }

    return false;
  }, SELECTORS.input);
}

async function isMessageDispatched(page: Page): Promise<boolean> {
  const [generating, composerHasText] = await Promise.all([
    isGenerating(page),
    hasComposerText(page),
  ]);
  return generating || !composerHasText;
}

async function waitForDispatch(page: Page, timeout = 2200): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await isMessageDispatched(page)) return true;
    await new Promise((r) => setTimeout(r, 160));
  }
  return false;
}

async function clickSendButton(page: Page): Promise<boolean> {
  const buttons = await findElements(page, SELECTORS.sendButton);
  for (const button of buttons) {
    try {
      const clickable = await button.evaluate((el) => {
        const node = el as HTMLElement;
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        if ((node as HTMLButtonElement).disabled) return false;
        if (node.getAttribute('aria-disabled') === 'true') return false;
        return true;
      });
      if (!clickable) continue;
      await button.click();
      return true;
    } catch {
      // Try next candidate.
    }
  }

  const fallbackClick = await page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll('button'));
    let best: HTMLButtonElement | null = null;
    let bestScore = -Infinity;

    for (const candidate of candidates) {
      const node = candidate as HTMLButtonElement;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.bottom < window.innerHeight * 0.45) continue;
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      if (node.disabled || node.getAttribute('aria-disabled') === 'true') continue;

      const aria = (node.getAttribute('aria-label') || '').toLowerCase();
      const title = (node.getAttribute('title') || '').toLowerCase();
      const testid = (node.getAttribute('data-testid') || '').toLowerCase();
      const cls = (node.getAttribute('class') || '').toLowerCase();

      let score = 0;
      if (aria.includes('send') || aria.includes('submit')) score += 25;
      if (title.includes('send') || title.includes('submit')) score += 12;
      if (testid.includes('send') || testid.includes('submit')) score += 12;
      if (cls.includes('send') || cls.includes('submit')) score += 10;
      if (rect.left > window.innerWidth * 0.75) score += 8;
      if (node.querySelector('svg')) score += 4;
      if (score > bestScore) {
        best = node;
        bestScore = score;
      }
    }

    if (!best || bestScore < 10) return false;
    best.click();
    return true;
  });

  return fallbackClick;
}

async function dispatchMessageSend(page: Page, input: import('puppeteer-core').ElementHandle): Promise<boolean> {
  await page.bringToFront();

  const sentFromForm = await input.evaluate((el) => {
    const form = el.closest('form');
    if (!form) return false;
    const button = form.querySelector('button[type="submit"]:not([disabled])') as HTMLButtonElement | null;
    if (!button || button.getAttribute('aria-disabled') === 'true') return false;
    button.click();
    return true;
  }).catch(() => false);
  if (sentFromForm && await waitForDispatch(page)) {
    return true;
  }

  const clicked = await clickSendButton(page);
  if (clicked && await waitForDispatch(page)) {
    return true;
  }

  await input.focus();
  await page.keyboard.press('Enter');
  if (await waitForDispatch(page)) {
    return true;
  }

  await input.focus();
  await page.keyboard.down('Control');
  await page.keyboard.press('Enter');
  await page.keyboard.up('Control');
  return await waitForDispatch(page);
}

async function waitForCompletion(
  page: Page,
  timeout = 120000,
  hasAttachment = false,
  previousResponse = ''
): Promise<string> {
  const start = Date.now();
  const settleDelay = hasAttachment ? 6000 : 2500;
  await new Promise((r) => setTimeout(r, settleDelay));

  const baseline = cleanResponse(previousResponse);
  let lastNonEmpty = '';
  let sawNewContent = false;
  let stableCount = 0;
  let idlePolls = 0;

  while (Date.now() - start < timeout) {
    const generating = await isGenerating(page);
    const content = await getLatestResponse(page);
    const isNewContent = content.length > 0 && content !== baseline;

    if (isNewContent) {
      sawNewContent = true;
      idlePolls = 0;
      if (content === lastNonEmpty) {
        if (!generating) {
          stableCount++;
          if (stableCount >= 4) return content;
        }
      } else {
        lastNonEmpty = content;
        stableCount = 0;
      }
    } else {
      if (!generating) {
        idlePolls++;
      } else {
        idlePolls = 0;
      }

      if (sawNewContent && !generating && lastNonEmpty.length > 0 && idlePolls > 10) {
        return lastNonEmpty;
      }
      if (!sawNewContent && !generating && idlePolls > 24) {
        return '';
      }
    }

    await new Promise((r) => setTimeout(r, 500));
  }

  if (lastNonEmpty.length > 0) return lastNonEmpty;
  const finalResponse = await getLatestResponse(page);
  if (finalResponse.length > 0 && finalResponse !== baseline) return finalResponse;
  return '';
}

async function setComposerText(
  input: import('puppeteer-core').ElementHandle,
  prompt: string
): Promise<boolean> {
  return await input.evaluate((target, text) => {
    const node = target as HTMLElement;
    node.focus();

    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      target.value = text;
      target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    const editable = target as HTMLElement;
    if (editable.getAttribute('contenteditable') === 'true' || editable.isContentEditable) {
      editable.textContent = text;
      editable.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      editable.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    return false;
  }, prompt);
}

type AttachmentState = {
  count: number;
  hasNameHint: boolean;
  invalid: boolean;
};

async function getAttachmentState(page: Page, fileName: string): Promise<AttachmentState> {
  const hints = new Set<string>();
  const baseName = fileName.toLowerCase();
  const noExt = baseName.replace(/\.[^.]+$/, '');
  if (baseName.length >= 6) hints.add(baseName);
  if (noExt.length >= 6) hints.add(noExt);
  if (noExt.length >= 10) hints.add(noExt.slice(0, 10));

  return await page.evaluate((nameHints: string[]) => {
    const attachmentSelectors = [
      '[class*="attachment"]',
      '[data-testid*="attachment"]',
      '[data-testid*="upload"]',
      'button[aria-label*="Remove attachment"]',
      'button[aria-label*="remove file"]',
      'button[aria-label*="Delete attachment"]',
      'img[src^="blob:"]',
    ];

    const visibleElements = new Set<Element>();
    for (const selector of attachmentSelectors) {
      try {
        const nodes = document.querySelectorAll(selector);
        nodes.forEach((node) => {
          const el = node as HTMLElement;
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          const visible =
            rect.width > 0 &&
            rect.height > 0 &&
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            style.opacity !== '0';
          if (visible) visibleElements.add(node);
        });
      } catch {
        // Ignore invalid selector.
      }
    }

    const text = document.body?.innerText?.toLowerCase() || '';
    const hasNameHint = nameHints.some((hint) => hint.length >= 6 && text.includes(hint));
    const invalid = text.includes('no text extracted') || text.includes('unsupported file');

    return {
      count: visibleElements.size,
      hasNameHint,
      invalid,
    };
  }, Array.from(hints));
}

async function waitForAttachment(page: Page, before: AttachmentState, fileName: string, timeout = 15000): Promise<'success' | 'invalid' | 'none'> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const state = await getAttachmentState(page, fileName);
    if (state.invalid) return 'invalid';
    if (state.count > before.count || state.hasNameHint) return 'success';
    await new Promise((r) => setTimeout(r, 300));
  }
  return 'none';
}

export async function checkAuth(page: Page): Promise<boolean> {
  const url = page.url().toLowerCase();
  if (url.includes('/login') || url.includes('/auth')) return false;

  const input = await waitForAny(page, SELECTORS.input, 6000);
  if (input) return true;

  const bodyText = await page.evaluate(() => (document.body?.innerText || '').toLowerCase());
  if (bodyText.includes('log in') || bodyText.includes('sign in')) return false;
  return false;
}

export async function sendMessage(page: Page, prompt: string): Promise<SendMessageResponse> {
  console.log('[Perplexity] sendMessage called, length:', prompt.length);

  try {
    const previousResponse = await getLatestResponse(page);
    const input = await findComposerInput(page) ?? await waitForAny(page, SELECTORS.input, 20000);
    if (!input) {
      throw new Error('Input field not found - make sure you are logged in to Perplexity');
    }

    await input.click();
    const setByDom = await setComposerText(input, prompt);
    await new Promise((r) => setTimeout(r, 150));
    const composerReady = await hasComposerText(page);

    if (!setByDom || !composerReady) {
      await input.focus();
      await page.keyboard.down('Control');
      await page.keyboard.press('a');
      await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      const keyboardText = prompt.replace(/\r?\n/g, ' ');
      await page.keyboard.type(keyboardText, { delay: 0 });
      await page.evaluate((el) => {
        const node = el as HTMLElement;
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
      }, input);
    }

    await new Promise((r) => setTimeout(r, 350));
    const sent = await dispatchMessageSend(page, input);
    if (!sent) {
      throw new Error('Message was not dispatched (send controls did not trigger)');
    }

    const response = await waitForCompletion(page, 120000, false, previousResponse);
    return {
      provider: 'perplexity',
      content: response,
      success: response.length > 0,
      error: response.length === 0 ? 'No response detected' : undefined,
    };
  } catch (error) {
    console.error('[Perplexity] Error:', error);
    return {
      provider: 'perplexity',
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

export async function uploadFile(page: Page, filePath: string): Promise<boolean> {
  console.log('[Perplexity] uploadFile called:', filePath);

  try {
    await waitForAny(page, SELECTORS.input, 10000);
    const fileName = path.basename(filePath);
    const before = await getAttachmentState(page, fileName);

    // Method 1: Open file chooser from attach button.
    const attachButtons = await findElements(page, SELECTORS.attachButton);
    for (const button of attachButtons.slice(0, 6)) {
      try {
        const [fileChooser] = await Promise.all([
          page.waitForFileChooser({ timeout: 4000 }),
          button.click(),
        ]);
        await fileChooser.accept([filePath]);
        const result = await waitForAttachment(page, before, fileName);
        if (result === 'success') return true;
        if (result === 'invalid') return false;
      } catch {
        // Try next strategy.
      }
    }

    // Method 2: Direct file input upload.
    const directInputs = await findElements(page, SELECTORS.fileInput);
    for (const input of directInputs) {
      try {
        await (input as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
        const result = await waitForAttachment(page, before, fileName);
        if (result === 'success') return true;
        if (result === 'invalid') return false;
      } catch {
        // Try next input.
      }
    }

    // Method 3: last fallback over every file input in DOM.
    const allInputs = await page.$$('input[type="file"]');
    for (const input of allInputs) {
      try {
        await (input as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
        const result = await waitForAttachment(page, before, fileName);
        if (result === 'success') return true;
        if (result === 'invalid') return false;
      } catch {
        // Keep trying.
      }
    }

    console.log('[Perplexity] No working attachment upload path found');
    return false;
  } catch (error) {
    console.error('[Perplexity] uploadFile error:', error);
    return false;
  }
}

export async function startNewChat(page: Page): Promise<void> {
  await page.goto('https://www.perplexity.ai/', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2000));
}
