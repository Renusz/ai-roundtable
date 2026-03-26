/**
 * Kimi Puppeteer Automation
 * Focuses on stable prompt sending + response extraction with optional attachments.
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';
import { extractMarkdownFromPage } from '../markdown-extractor';
import path from 'path';

const KIMI_VERBOSE_POLL_LOGS = process.env.WEBUI_VERBOSE_POLL_LOGS === '1';

const SELECTORS = {
  input: [
    'textarea[placeholder*="Kimi"]',
    'textarea[placeholder*="Ask"]',
    'textarea[placeholder*="ask"]',
    'textarea[aria-label*="Kimi"]',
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
    '[data-message-author-role="assistant"]',
    '[data-role="assistant"]',
    '[data-role*="assistant"]',
    '[data-testid*="assistant"]',
    '[data-testid*="reply"]',
    '[data-testid*="answer"]',
    '[class*="assistant"]',
    '[class*="response"]',
    'main article',
    'main div[class*="prose"]',
    'main div[class*="markdown"]',
    '[class*="markdown"]',
    '[class*="prose"]',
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

const KIMI_MARKDOWN_SELECTORS = [
  '[data-message-author-role="assistant"] [class*="markdown"]',
  '[data-message-author-role="assistant"] [class*="prose"]',
  '[data-role="assistant"] [class*="markdown"]',
  '[data-role="assistant"] [class*="prose"]',
  '[data-testid*="assistant"] [class*="markdown"]',
  '[data-testid*="assistant"] [class*="prose"]',
  '[data-testid*="reply"] [class*="markdown"]',
  '[data-testid*="reply"] [class*="prose"]',
  '[class*="assistant"] [class*="markdown"]',
  '[class*="assistant"] [class*="prose"]',
  '[class*="response"] [class*="markdown"]',
  '[class*="response"] [class*="prose"]',
  '[data-message-author-role="assistant"]',
  '[data-role="assistant"]',
  '[data-testid*="assistant"]',
  '[data-testid*="reply"]',
  '[data-testid*="answer"]',
];

async function findElement(page: Page, selectors: string[]): Promise<import('puppeteer-core').ElementHandle | null> {
  for (const selector of selectors) {
    try {
      const element = await page.$(selector);
      if (element) return element;
    } catch {
      // Try next selector.
    }
  }
  return null;
}

async function findElements(page: Page, selectors: string[]): Promise<import('puppeteer-core').ElementHandle[]> {
  for (const selector of selectors) {
    try {
      const elements = await page.$$(selector);
      if (elements.length > 0) return elements;
    } catch {
      // Try next selector.
    }
  }
  return [];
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

function normalizeForComparison(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function looksLikeSameResponse(candidate: string, baseline: string): boolean {
  const current = normalizeForComparison(candidate);
  const previous = normalizeForComparison(baseline);
  if (!current || !previous) return false;
  if (current === previous) return true;
  if (current.startsWith(previous) && current.length - previous.length < 80) return true;
  if (previous.startsWith(current) && previous.length - current.length < 80) return true;
  return false;
}

function looksLikePromptEcho(candidate: string, prompt: string): boolean {
  const normalizedCandidate = normalizeForComparison(candidate);
  const normalizedPrompt = normalizeForComparison(prompt);
  if (!normalizedCandidate || !normalizedPrompt) return false;

  if (normalizedCandidate === normalizedPrompt) return true;
  if (normalizedCandidate.startsWith(normalizedPrompt)) {
    const delta = normalizedCandidate.length - normalizedPrompt.length;
    if (delta < 120) return true;
  }

  const promptHead = normalizedPrompt.slice(0, Math.min(120, normalizedPrompt.length));
  if (promptHead.length >= 32 && normalizedCandidate.includes(promptHead)) {
    const candidateWords = normalizedCandidate.split(/\s+/).filter(Boolean).length;
    const promptWords = normalizedPrompt.split(/\s+/).filter(Boolean).length;
    if (candidateWords <= Math.max(promptWords + 12, Math.floor(promptWords * 1.3))) {
      return true;
    }
  }

  return false;
}

async function extractVisibleAssistantResponse(page: Page): Promise<string> {
  try {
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

      const seen = new Set<Element>();
      const candidates: HTMLElement[] = [];

      for (const selector of selectors) {
        try {
          const found = Array.from(document.querySelectorAll(selector));
          for (const node of found) {
            if (seen.has(node)) continue;
            seen.add(node);
            if (!(node instanceof HTMLElement)) continue;
            if (!isVisible(node)) continue;
            if (node.closest('form, nav, aside, header, footer')) continue;
            candidates.push(node);
          }
        } catch {
          // Ignore selector failure.
        }
      }

      let bestText = '';
      let bestScore = -Infinity;

      for (const candidate of candidates) {
        const text = (candidate.innerText || candidate.textContent || '').trim();
        if (text.length < 24) continue;

        const rect = candidate.getBoundingClientRect();
        const meta = `${candidate.className || ''} ${candidate.id || ''} ${candidate.getAttribute('data-testid') || ''} ${candidate.getAttribute('data-role') || ''} ${candidate.getAttribute('aria-label') || ''}`.toLowerCase();

        let score = 0;
        if (meta.includes('assistant') || meta.includes('answer') || meta.includes('reply') || meta.includes('response')) score += 22;
        if (meta.includes('markdown') || meta.includes('prose') || meta.includes('message')) score += 8;
        if (rect.bottom > window.innerHeight * 0.25) score += 6;
        if (rect.top > window.innerHeight * 0.12) score += 4;
        score += Math.min(6, Math.floor(text.length / 220));

        if (score > bestScore || (score === bestScore && rect.top >= 0)) {
          bestScore = score;
          bestText = text;
        }
      }

      return bestText;
    }, SELECTORS.assistantMessage);
  } catch {
    return '';
  }
}

async function getLatestResponse(page: Page): Promise<string> {
  const markdown = cleanResponse(await extractMarkdownFromPage(page, KIMI_MARKDOWN_SELECTORS));
  if (markdown.length > 0) return markdown;

  const fallback = cleanResponse(await extractVisibleAssistantResponse(page));
  return fallback;
}

async function waitForCompletion(
  page: Page,
  timeout = 120000,
  hasAttachment = false,
  previousContent = '',
  prompt = ''
): Promise<string> {
  const start = Date.now();
  const settleDelay = hasAttachment ? 6000 : 2500;
  await new Promise((r) => setTimeout(r, settleDelay));

  const baseline = cleanResponse(previousContent);
  let lastNonEmpty = '';
  let stableCount = 0;
  let emptyPolls = 0;
  let lastRejected = '';

  while (Date.now() - start < timeout) {
    const generating = await isGenerating(page);
    const content = await getLatestResponse(page);
    const looksEcho = content.length > 0 && looksLikePromptEcho(content, prompt);
    const hasNewContent = content.length > 0 && !looksLikeSameResponse(content, baseline) && !looksEcho;

    if (hasNewContent) {
      emptyPolls = 0;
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
      if (content.length > 0 && content !== lastRejected && KIMI_VERBOSE_POLL_LOGS) {
        console.log('[Kimi] Ignoring candidate (baseline-equivalent or prompt-echo)');
        lastRejected = content;
      }
      emptyPolls++;
      if (!generating && lastNonEmpty.length > 0 && emptyPolls > 10) {
        return lastNonEmpty;
      }
    }

    await new Promise((r) => setTimeout(r, 500));
  }

  const finalCandidate = await getLatestResponse(page);
  if (
    finalCandidate.length > 0 &&
    !looksLikeSameResponse(finalCandidate, baseline) &&
    !looksLikePromptEcho(finalCandidate, prompt)
  ) {
    return finalCandidate;
  }
  return lastNonEmpty;
}

async function setComposerText(page: Page, prompt: string): Promise<boolean> {
  return await page.evaluate(
    ({ selectors, text }) => {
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

      let target: Element | null = null;
      for (const selector of selectors) {
        try {
          const candidates = Array.from(document.querySelectorAll(selector));
          const visible = candidates.filter((el) => isVisible(el));
          if (visible.length > 0) {
            target = visible[visible.length - 1];
            break;
          }
        } catch {
          // Skip invalid selector.
        }
      }

      if (!target) return false;

      (target as HTMLElement).focus();

      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
        target.value = text;
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }

      const editable = target as HTMLElement;
      if (editable.getAttribute('contenteditable') === 'true' || editable.isContentEditable) {
        editable.textContent = text;
        editable.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        return true;
      }

      return false;
    },
    { selectors: SELECTORS.input, text: prompt }
  );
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
    const invalid = text.includes('unsupported file');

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

async function clickSend(page: Page): Promise<boolean> {
  const sendButton = await findElement(page, SELECTORS.sendButton);
  if (sendButton) {
    await sendButton.click();
    return true;
  }
  await page.keyboard.press('Enter');
  return false;
}

export async function checkAuth(page: Page): Promise<boolean> {
  const url = page.url().toLowerCase();
  if (url.includes('/login') || url.includes('/auth') || url.includes('/signin')) return false;

  const input = await waitForAny(page, SELECTORS.input, 7000);
  if (input) return true;

  const bodyText = await page.evaluate(() => (document.body?.innerText || '').toLowerCase());
  if (bodyText.includes('log in') || bodyText.includes('sign in')) return false;
  return false;
}

export async function sendMessage(page: Page, prompt: string): Promise<SendMessageResponse> {
  console.log('[Kimi] sendMessage called, length:', prompt.length);

  try {
    const input = await waitForAny(page, SELECTORS.input, 20000);
    if (!input) {
      throw new Error('Input field not found - make sure you are logged in to Kimi');
    }

    const previousContent = await getLatestResponse(page);
    console.log('[Kimi] Previous visible response length:', previousContent.length);
    try {
      await input.click();
    } catch {
      await input.evaluate((el) => (el as HTMLElement).focus()).catch(() => undefined);
    }
    const setByDom = await setComposerText(page, prompt);

    if (!setByDom) {
      await page.keyboard.down('Control');
      await page.keyboard.press('a');
      await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      await input.type(prompt, { delay: 0 });
    }

    await new Promise((r) => setTimeout(r, 350));
    await clickSend(page);

    const response = await waitForCompletion(page, 120000, false, previousContent, prompt);
    console.log('[Kimi] Extracted response length:', response.length);
    if (response.length === 0) {
      console.warn('[Kimi] Response extraction returned empty content after successful send');
    }
    return {
      provider: 'kimi',
      content: response,
      success: response.length > 0,
      error: response.length === 0 ? 'No response detected' : undefined,
    };
  } catch (error) {
    console.error('[Kimi] Error:', error);
    return {
      provider: 'kimi',
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

export async function uploadFile(page: Page, filePath: string): Promise<boolean> {
  console.log('[Kimi] uploadFile called:', filePath);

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

    console.log('[Kimi] No working attachment upload path found');
    return false;
  } catch (error) {
    console.error('[Kimi] uploadFile error:', error);
    return false;
  }
}

export async function startNewChat(page: Page): Promise<void> {
  await page.goto('https://www.kimi.com/en', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2000));
}
