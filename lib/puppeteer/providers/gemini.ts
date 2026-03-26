/**
 * Gemini Puppeteer Automation
 * Uses page.evaluate to set contenteditable value directly
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';
import { extractMarkdownFromPage } from '../markdown-extractor';
import path from 'path';
import fs from 'fs';

const GEMINI_VERBOSE_POLL_LOGS = process.env.WEBUI_VERBOSE_POLL_LOGS === '1';

const SELECTORS = {
  input: [
    'rich-textarea [contenteditable="true"]',
    '.ql-editor[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    'rich-textarea div[contenteditable="true"]',
  ],

  sendButton: [
    'button[aria-label*="Send"]',
    'button[aria-label*="send"]',
    '[data-test-id="send-button"]',
    'button.send-button',
  ],

  assistantMessage: [
    'model-response .model-response-text',
    'model-response .markdown-content',
    'model-response message-content',
    'model-response',
    '.model-response-text',
    '.response-content',
    '[data-message-type="response"]',
    '.markdown-body',
    '.markdown',
    '.prose',
  ],

  loading: [
    'button[aria-label*="Stop"]',
    'button[aria-label*="stop"]',
    'button[aria-label*="Detener"]',
    'button[aria-label*="detener"]',
    'button[aria-label*="Parar"]',
    'button[aria-label*="parar"]',
    'button[aria-label*="Cancel"]',
    'button[aria-label*="cancel"]',
    '[data-testid*="stop"]',
    '[data-test-id*="stop"]',
    '[aria-busy="true"]',
    '.response-loading',
    '.loading-indicator',
  ],

  // File attachment selectors.
  // Avoid button[aria-label*="image"] because Gemini can route that to image generation.
  attachButton: [
    'button[aria-label*="Add file"]',
    'button[aria-label*="Upload file"]',
    'button[aria-label*="Attach file"]',
    'button[aria-label*="Upload"]',
    'button[aria-label*="Attach"]',
    '[data-test-id*="upload"]',
    '[mattooltip*="Upload"]',
    '[mattooltip*="Attach"]',
  ],

  fileInput: [
    'input[type="file"][accept*="image"]',
    'input[type="file"][accept*="pdf"]',
    'input[type="file"][accept]',
    'input[type="file"]',
  ],

  attachmentIndicator: [
    '[aria-label*="Remove file"]',
    '[aria-label*="Remove attachment"]',
    '[aria-label*="Delete file"]',
    '[aria-label*="Delete attachment"]',
    '[data-test-id*="attachment"]',
    '[class*="attachment-chip"]',
    '[class*="attachment-preview"]',
    'img[src^="blob:"]',
  ],
};

const GEMINI_MARKDOWN_SELECTORS = [
  'model-response .model-response-text',
  'model-response .markdown-content',
  'model-response message-content',
  'model-response .response-content',
  'model-response .markdown-body',
  'model-response .prose',
  'model-response',
];

const GEMINI_DEFAULT_SETTLE_DELAY_MS = 3000;
const GEMINI_IMAGE_SETTLE_DELAY_MS = 15000;
const GEMINI_COMPLETION_MIN_STABLE_MS = Math.max(
  1500,
  Number(process.env.WEBUI_GEMINI_MIN_STABLE_MS || 5000)
);
const GEMINI_FINAL_SECTION_MARKERS = ['gemini said', 'gemini dijo'];
const GEMINI_REASONING_EXACT_LINES = new Set([
  'analysis',
  'analisis',
  'gemini said',
  'gemini dijo',
  'show reasoning',
  'mostrar razonamiento',
  'responder ahora',
  'assessing the perception',
  'assessing the',
  'clarifying the guidelines',
]);

function normalizeForMatching(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2019]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeForComparison(value: string): string {
  return normalizeForMatching(value);
}

function looksLikeSameResponse(candidate: string, baseline: string): boolean {
  const current = normalizeForComparison(candidate);
  const previous = normalizeForComparison(baseline);
  if (!current || !previous) return false;
  if (current === previous) return true;
  if (current.startsWith(previous) && current.length - previous.length < 40) return true;
  if (previous.startsWith(current) && previous.length - current.length < 40) return true;
  return false;
}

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

        // Some editors only listen to paste events for image upload.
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

async function findComposerInput(page: Page): Promise<import('puppeteer-core').ElementHandle | null> {
  const candidates = await findElements(page, SELECTORS.input);
  if (candidates.length === 0) return null;

  const scored: Array<{ element: import('puppeteer-core').ElementHandle; score: number }> = [];

  for (const candidate of candidates) {
    try {
      if (!(await isVisible(page, candidate))) continue;

      const metrics = await candidate.evaluate((el) => {
        const node = el as HTMLElement;
        const rect = node.getBoundingClientRect();
        const inComposer = !!node.closest('rich-textarea');
        const roleTextbox = node.getAttribute('role') === 'textbox';
        const contenteditable = node.getAttribute('contenteditable') === 'true';
        const inSidebar = !!node.closest('nav, aside, header');
        return {
          rectBottom: rect.bottom,
          viewportHeight: window.innerHeight,
          inComposer,
          roleTextbox,
          contenteditable,
          inSidebar
        };
      });

      if (metrics.inSidebar) continue;
      if (!metrics.contenteditable) continue;

      let score = 0;
      if (metrics.inComposer) score += 6;
      if (metrics.roleTextbox) score += 3;
      if (metrics.rectBottom > metrics.viewportHeight * 0.45) score += 3;
      score += Math.floor((metrics.rectBottom / Math.max(metrics.viewportHeight, 1)) * 5);

      scored.push({ element: candidate, score });
    } catch {
      // Ignore stale candidate
    }
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  return scored[0].element;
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
      // Ignore
    }
  }

  return results;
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
  try {
    return await page.evaluate((loadingSelectors: string[]) => {
      function normalize(value: string): string {
        return value
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/['\u2019]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
      }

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

      // First pass: direct loading selectors.
      for (const selector of loadingSelectors) {
        try {
          const elements = Array.from(document.querySelectorAll(selector)).filter(isVisible);
          if (elements.length > 0) return true;
        } catch {
          // Ignore invalid selector
        }
      }

      // Second pass: visible button labels for localized "stop/cancel response" controls.
      const stopHints = [
        'stop',
        'stop generating',
        'detener',
        'detener respuesta',
        'parar',
        'cancel response',
        'cancelar respuesta',
      ];
      const actionButtons = Array.from(document.querySelectorAll('button,[role="button"]')).filter(isVisible);
      for (const btn of actionButtons) {
        const node = btn as HTMLElement;
        const rect = node.getBoundingClientRect();
        if (rect.bottom < window.innerHeight * 0.35) continue;
        const text = node.innerText || node.textContent || '';
        const aria = node.getAttribute('aria-label') || '';
        const title = node.getAttribute('title') || '';
        const meta = normalize(`${text} ${aria} ${title}`);
        if (stopHints.some((hint) => meta.includes(hint))) {
          return true;
        }
      }

      return false;
    }, SELECTORS.loading);
  } catch {
    return false;
  }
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
        const elements = Array.from(document.querySelectorAll(selector)).filter(isVisible);
        if (elements.length === 0) continue;
        const last = elements[elements.length - 1];
        if (last instanceof HTMLTextAreaElement || last instanceof HTMLInputElement) {
          if (last.value.trim().length > 0) return true;
          continue;
        }
        const text = (last as HTMLElement).innerText || (last as HTMLElement).textContent || '';
        if (text.trim().length > 0) return true;
      } catch {
        // Ignore selector issues and continue.
      }
    }
    return false;
  }, SELECTORS.input);
}

async function getComposerText(page: Page): Promise<string> {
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
        const elements = Array.from(document.querySelectorAll(selector)).filter(isVisible);
        if (elements.length === 0) continue;
        const last = elements[elements.length - 1];
        if (last instanceof HTMLTextAreaElement || last instanceof HTMLInputElement) {
          return last.value || '';
        }
        return (last as HTMLElement).innerText || (last as HTMLElement).textContent || '';
      } catch {
        // Ignore selector issues and continue.
      }
    }
    return '';
  }, SELECTORS.input);
}

function isPromptLikelyPresent(composerText: string, prompt: string): boolean {
  const composer = normalizeForComparison(composerText);
  const target = normalizeForComparison(prompt);
  if (!composer || !target) return false;
  if (composer === target) return true;

  const minExpectedLength = Math.max(16, Math.floor(target.length * 0.35));
  if (composer.length < minExpectedLength) return false;

  const startNeedle = target.slice(0, Math.min(80, target.length));
  const endNeedle = target.slice(Math.max(0, target.length - 80));
  const startMatch = startNeedle.length > 0 && composer.includes(startNeedle);
  const endMatch = endNeedle.length > 0 && composer.includes(endNeedle);
  return startMatch || endMatch;
}

async function waitForPromptPersistence(
  page: Page,
  prompt: string,
  timeout = 1500
): Promise<boolean> {
  const start = Date.now();
  let stableCount = 0;

  while (Date.now() - start < timeout) {
    const composerText = await getComposerText(page);
    const matches = isPromptLikelyPresent(composerText, prompt);
    if (matches) {
      stableCount++;
      if (stableCount >= 2) return true;
    } else {
      stableCount = 0;
    }
    await new Promise((r) => setTimeout(r, 180));
  }

  return false;
}

async function typePromptWithKeyboard(
  page: Page,
  input: import('puppeteer-core').ElementHandle,
  prompt: string
): Promise<void> {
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

async function waitForSendDispatch(page: Page, timeout = 2400): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const [generating, composerHasText] = await Promise.all([
      isGenerating(page),
      hasComposerText(page),
    ]);
    if (generating || !composerHasText) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 160));
  }
  return false;
}

async function ensureGeminiTextMode(page: Page): Promise<boolean> {
  return await page.evaluate((inputSelectors: string[]) => {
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

    const imageHints = [
      'nano banana',
      'create image',
      'generate image',
      'image generation',
      'describe the image',
      'imagen',
      'draw an image',
      'make an image',
    ];

    let composerSignal = '';
    for (const selector of inputSelectors) {
      const matches = Array.from(document.querySelectorAll(selector)).filter(isVisible);
      if (matches.length === 0) continue;
      const node = matches[matches.length - 1] as HTMLElement;
      const placeholder =
        node.getAttribute('placeholder') ||
        node.getAttribute('aria-placeholder') ||
        '';
      const aria = node.getAttribute('aria-label') || '';
      const text = (node.innerText || node.textContent || '').slice(0, 120);
      composerSignal = `${placeholder} ${aria} ${text}`.toLowerCase();
      if (composerSignal.trim()) break;
    }

    const appearsImageMode =
      composerSignal.length > 0 &&
      imageHints.some((hint) => composerSignal.includes(hint));
    if (!appearsImageMode) return false;

    const candidates = Array.from(document.querySelectorAll('button, [role="button"], a')).filter(isVisible);
    let best: HTMLElement | null = null;
    let bestScore = -Infinity;

    for (const candidate of candidates) {
      const node = candidate as HTMLElement;
      const text = (node.innerText || node.textContent || '').trim().toLowerCase();
      if (!text) continue;
      if (text.length > 80) continue;

      let score = 0;
      if (text.includes('chat')) score += 10;
      if (text.includes('gemini')) score += 7;
      if (text.includes('text')) score += 5;

      if (
        text.includes('image') ||
        text.includes('nano banana') ||
        text.includes('imagen') ||
        text.includes('canvas') ||
        text.includes('video')
      ) {
        score -= 12;
      }

      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
    }

    if (!best || bestScore <= 0) return false;
    best.click();
    return true;
  }, SELECTORS.input);
}

async function dispatchMessageSend(
  page: Page,
  input: import('puppeteer-core').ElementHandle
): Promise<boolean> {
  await page.bringToFront();

  const sendButtons = await findComposerButtons(page, SELECTORS.sendButton);
  for (const button of sendButtons) {
    try {
      const clickable = await button.evaluate((el) => {
        const node = el as HTMLButtonElement;
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        if (node.disabled || node.getAttribute('aria-disabled') === 'true') return false;

        const text = (node.innerText || node.textContent || '').trim().toLowerCase();
        const aria = (node.getAttribute('aria-label') || '').toLowerCase();
        const title = (node.getAttribute('title') || '').toLowerCase();
        const cls = (node.getAttribute('class') || '').toLowerCase();
        const meta = `${text} ${aria} ${title} ${cls}`;
        if (
          meta.includes('image') ||
          meta.includes('nano banana') ||
          meta.includes('imagen') ||
          meta.includes('generate') ||
          meta.includes('canvas') ||
          meta.includes('video')
        ) {
          return false;
        }

        return true;
      });
      if (!clickable) continue;
      await button.click();
      if (await waitForSendDispatch(page)) {
        return true;
      }
    } catch {
      // Try fallback paths.
    }
  }

  await input.focus();
  await page.keyboard.press('Enter');
  if (await waitForSendDispatch(page)) {
    return true;
  }

  await input.focus();
  await page.keyboard.down('Control');
  await page.keyboard.press('Enter');
  await page.keyboard.up('Control');
  return await waitForSendDispatch(page);
}

function hasGeminiFinalSectionMarker(text: string): boolean {
  if (!text) return false;
  const normalized = normalizeForMatching(text);
  return GEMINI_FINAL_SECTION_MARKERS.some((marker) => normalized.includes(marker));
}

function stripGeminiFinalSectionPrefix(text: string): string {
  if (!text) return '';

  const headingRegex = /(^|\n)\s*#{0,6}\s*gemini\s+(said|dijo)\s*(?=\n|$)/gi;
  let lastMatch: RegExpExecArray | null = null;
  let match: RegExpExecArray | null = null;
  while ((match = headingRegex.exec(text)) !== null) {
    lastMatch = match;
  }
  if (lastMatch) {
    const markerEnd = (lastMatch.index ?? 0) + lastMatch[0].length;
    return text.slice(markerEnd);
  }

  const lower = text.toLowerCase();
  let bestIdx = -1;
  let bestMarker = '';
  for (const marker of GEMINI_FINAL_SECTION_MARKERS) {
    const idx = lower.lastIndexOf(marker);
    if (idx > bestIdx) {
      bestIdx = idx;
      bestMarker = marker;
    }
  }
  if (bestIdx >= 0) {
    return text.slice(bestIdx + bestMarker.length);
  }

  return text;
}

async function getLatestResponse(page: Page): Promise<string> {
  // Prefer markdown extraction first so formatting survives when available.
  const markdown = await extractMarkdownFromPage(page, GEMINI_MARKDOWN_SELECTORS);
  const cleanedMarkdown = sanitizeGeminiExtract(markdown);
  if (isLikelyGeminiFinalResponse(cleanedMarkdown)) {
    return cleanedMarkdown;
  }

  // Fallback to Gemini-specific DOM extraction when markdown path is still noisy/empty.
  const domExtract = await extractGeminiVisibleResponse(page);
  const cleanedDom = sanitizeGeminiExtract(domExtract);
  if (isLikelyGeminiFinalResponse(cleanedDom)) {
    return cleanedDom;
  }

  // Keep intermediate non-stub content available for polling logic while generation is ongoing.
  if (hasGeminiFinalSectionMarker(markdown) && !isLikelyGeminiStub(cleanedMarkdown)) {
    return cleanedMarkdown;
  }
  if (!isLikelyGeminiStub(cleanedDom)) {
    return cleanedDom;
  }
  if (!isLikelyGeminiStub(cleanedMarkdown)) {
    return cleanedMarkdown;
  }
  return '';
}

function looksLikelyTruncatedGeminiResponse(text: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return true;

  const fenceCount = (trimmed.match(/```/g) || []).length;
  if (fenceCount % 2 === 1) return true;

  const lines = trimmed
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return true;
  const lastLine = lines[lines.length - 1];
  const normalizedLastLine = normalizeForMatching(lastLine);

  if (/^[*-]\s*$/.test(lastLine) || /^\d+\.\s*$/.test(lastLine)) return true;
  if (/[\*`_[{(:]$/.test(lastLine)) return true;
  if (/^(note|why they are easy)\s*:?$/i.test(normalizedLastLine)) return true;
  if (!/[.!?)]$/.test(lastLine) && lastLine.length < 18) return true;

  return false;
}

async function waitForCompletion(
  page: Page,
  timeout = 120000,
  settleDelayMs = GEMINI_DEFAULT_SETTLE_DELAY_MS,
  previousContent = ''
): Promise<string> {
  const startTime = Date.now();
  const baseline = sanitizeGeminiExtract(previousContent);
  let lastContent = '';
  let lastMeaningful = '';
  let bestCandidate = '';
  let firstMeaningfulAt = 0;
  let lastChangeAt = Date.now();
  let lastRejected = '';

  if (settleDelayMs > 0) {
    console.log(`[Gemini] Waiting ${settleDelayMs}ms before extraction`);
    await new Promise(r => setTimeout(r, settleDelayMs));
  }

  while (Date.now() - startTime < timeout) {
    const generating = await isGenerating(page);
    const content = await getLatestResponse(page);
    const hasNewCandidate = content.length > 0 && !looksLikeSameResponse(content, baseline);

    if (hasNewCandidate) {
      if (isLikelyGeminiFinalResponse(content)) {
        const now = Date.now();
        if (content !== lastContent) {
          lastChangeAt = now;
          lastContent = content;
          if (!firstMeaningfulAt) firstMeaningfulAt = now;
        }
        lastMeaningful = content;
        if (content.length > bestCandidate.length) {
          bestCandidate = content;
        }

        const quietMs = now - lastChangeAt;
        const observedMs = firstMeaningfulAt ? now - firstMeaningfulAt : 0;
        const stableAndQuiet = quietMs >= GEMINI_COMPLETION_MIN_STABLE_MS;
        const hasEnoughObservation = observedMs >= 1800;
        const likelyTruncated = looksLikelyTruncatedGeminiResponse(content);

        if (!generating && stableAndQuiet && hasEnoughObservation && !likelyTruncated) {
          return content;
        }
      } else {
        if (content !== lastRejected) {
          const preview = content.replace(/\s+/g, ' ').slice(0, 120);
          if (GEMINI_VERBOSE_POLL_LOGS) {
            console.log('[Gemini] Ignoring non-final candidate:', preview);
          }
          lastRejected = content;
        }
      }
    }

    await new Promise(r => setTimeout(r, 500));
  }

  const finalCandidate = await getLatestResponse(page);
  const candidates = [finalCandidate, lastMeaningful, lastContent, bestCandidate]
    .filter((candidate) =>
      candidate.length > 0 &&
      isLikelyGeminiFinalResponse(candidate) &&
      !looksLikeSameResponse(candidate, baseline)
    )
    .sort((a, b) => b.length - a.length);
  if (candidates.length > 0) {
    return candidates[0];
  }
  return '';
}

function sanitizeGeminiExtract(text: string): string {
  if (!text) return '';

  let cleaned = text.replace(/\r\n/g, '\n');
  cleaned = stripGeminiFinalSectionPrefix(cleaned);
  cleaned = cleaned
    .split('\n')
    .filter((line) => {
      const raw = line.trim();
      if (!raw) return true;

      const normalized = normalizeForMatching(raw).replace(/^#{1,6}\s*/, '').trim();
      if (!normalized) return false;
      if (GEMINI_REASONING_EXACT_LINES.has(normalized)) return false;
      if (
        normalized.startsWith('assessing the') ||
        normalized.startsWith('evaluating ') ||
        normalized.startsWith('analyzing ') ||
        normalized.startsWith('planning ') ||
        normalized.startsWith('thinking ') ||
        normalized.startsWith('evaluando ') ||
        normalized.startsWith('analizando ') ||
        normalized.startsWith('planificando ') ||
        normalized.startsWith('pensando ') ||
        normalized.startsWith("i'm focusing on") ||
        normalized.startsWith('i am focusing on') ||
        normalized.startsWith('the primary objective')
      ) {
        return false;
      }
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Drop leading reasoning-preface lines if they leak into extraction.
  const lines = cleaned.split('\n');
  while (lines.length > 0) {
    const head = normalizeForMatching(lines[0].trim()).replace(/^#{1,6}\s*/, '').trim();
    if (
      !head ||
      GEMINI_REASONING_EXACT_LINES.has(head) ||
      head.startsWith('assessing the') ||
      head.startsWith('evaluating ') ||
      head.startsWith('analyzing ') ||
      head.startsWith('planning ') ||
      head.startsWith('thinking ') ||
      head.startsWith('evaluando ') ||
      head.startsWith('analizando ') ||
      head.startsWith('planificando ') ||
      head.startsWith('pensando ') ||
      head.startsWith("i'm focusing on") ||
      head.startsWith('i am focusing on') ||
      head.startsWith('the primary objective')
    ) {
      lines.shift();
      continue;
    }
    break;
  }
  cleaned = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return cleaned;
}

function isLikelyGeminiStub(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return true;
  const normalized = normalizeForMatching(t);
  if (
    normalized === 'analysis' ||
    normalized === 'analisis' ||
    normalized === 'gemini said' ||
    normalized === 'gemini dijo' ||
    normalized === 'analysis analysis gemini said' ||
    normalized === 'analisis analisis gemini dijo'
  ) {
    return true;
  }

  const firstNonEmptyLine = normalizeForMatching(
    t
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0)
      || ''
  );

  const hasReasoningMarkers =
    /\b(show reasoning|mostrar razonamiento|responder ahora)\b/.test(normalized) ||
    /^analysis[:\s]*$/.test(firstNonEmptyLine) ||
    /^analisis[:\s]*$/.test(firstNonEmptyLine) ||
    /^evaluating\b/.test(firstNonEmptyLine) ||
    /^analyzing\b/.test(firstNonEmptyLine) ||
    /^planning\b/.test(firstNonEmptyLine) ||
    /^thinking\b/.test(firstNonEmptyLine) ||
    /^evaluando\b/.test(firstNonEmptyLine) ||
    /^analizando\b/.test(firstNonEmptyLine) ||
    /^planificando\b/.test(firstNonEmptyLine) ||
    /^pensando\b/.test(firstNonEmptyLine) ||
    /^clarifying the guidelines\b/.test(firstNonEmptyLine) ||
    /^thinking[:\s]*$/.test(firstNonEmptyLine) ||
    /^assessing\b/.test(firstNonEmptyLine) ||
    /\bim focusing on\b/.test(normalized) ||
    /\bi am focusing on\b/.test(normalized) ||
    /\bi need to understand\b/.test(normalized) ||
    /\bthe primary objective\b/.test(normalized) ||
    /\bformulate a meaningful response\b/.test(normalized);

  if (hasReasoningMarkers) {
    return true;
  }

  return false;
}

function isLikelyGeminiFinalResponse(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  if (isLikelyGeminiStub(t)) return false;

  const cleanedLines = t
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const joined = cleanedLines.join(' ');
  const wordCount = joined.split(/\s+/).filter(Boolean).length;

  // Reject short/heading-like captures such as "Evaluating the Aesthetics".
  if (joined.length < 40 || wordCount < 8) return false;
  if (cleanedLines.length === 1 && !/[.!?]$/.test(cleanedLines[0]) && joined.length < 120) return false;
  if (/^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,6}$/.test(cleanedLines[0]) && joined.length < 120) return false;

  // Defensive guard against leaked planning/reasoning prose.
  const normalizedFirstLine = normalizeForMatching(cleanedLines[0] || '');
  const normalizedJoined = normalizeForMatching(joined);
  if (
    /\b(evaluating|assessing|planning|analyzing|thinking|evaluando|analizando|planificando|pensando)\b/.test(normalizedFirstLine) ||
    /\b(i need to understand|the primary objective|formulate a meaningful response)\b/.test(normalizedJoined)
  ) {
    return false;
  }

  return true;
}

async function extractGeminiVisibleResponse(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => {
      const BAD_LINES = new Set([
        'analysis',
        'analisis',
        'gemini said',
        'gemini dijo',
        'show reasoning',
        'mostrar razonamiento',
        'responder ahora',
        'clarifying the guidelines'
      ]);

      function isVisible(el: Element): boolean {
        const node = el as HTMLElement;
        const rect = node.getBoundingClientRect();
        const style = window.getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      }

      function clean(text: string): string {
        function normalize(value: string): string {
          return value
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
        }

        return text
          .replace(/\r\n/g, '\n')
          .replace(/\u00a0/g, ' ')
          .split('\n')
          .filter((line) => {
            const t = normalize(line);
            if (!t) return true;
            return !BAD_LINES.has(t);
          })
          .join('\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }

      const responses = Array.from(document.querySelectorAll('model-response')).filter(isVisible);
      if (responses.length === 0) return '';

      const lastResponse = responses[responses.length - 1];

      // Preferred path: parse final-answer section after "Gemini said".
      const fullResponseText = clean((lastResponse as HTMLElement).innerText || lastResponse.textContent || '');
      const fullLower = fullResponseText.toLowerCase();
      const markers = ['gemini said', 'gemini dijo'];
      let markerIdx = -1;
      let markerText = '';
      for (const marker of markers) {
        const idx = fullLower.lastIndexOf(marker);
        if (idx > markerIdx) {
          markerIdx = idx;
          markerText = marker;
        }
      }
      if (markerIdx >= 0) {
        const afterMarker = clean(fullResponseText.slice(markerIdx + markerText.length));
        if (afterMarker.length > 0) return afterMarker;
      }

      const candidates: Element[] = [
        lastResponse,
        ...Array.from(
          lastResponse.querySelectorAll(
            '.model-response-text, .message-content, .markdown-content, .markdown-main-panel, message-content, .response-content, .prose, .markdown-body'
          )
        ),
      ].filter(isVisible);

      let best = '';
      for (const candidate of candidates) {
        const text = clean((candidate as HTMLElement).innerText || candidate.textContent || '');
        const lower = text.toLowerCase();
        if (
          lower.startsWith('assessing the') ||
          lower.startsWith('evaluating ') ||
          lower.startsWith('analyzing ') ||
          lower.startsWith('planning ') ||
          lower.startsWith('clarifying the guidelines') ||
          lower.startsWith('responder ahora') ||
          lower.startsWith("i'm focusing on") ||
          lower.startsWith('i am focusing on') ||
          lower.startsWith('the primary objective')
        ) {
          // Sometimes reasoning and final answer are mixed. Try to salvage the last non-reasoning block.
          const blocks = text
            .split(/\n{2,}/)
            .map((b) => clean(b))
            .filter(Boolean);
          for (let i = blocks.length - 1; i >= 0; i--) {
            const blockLower = blocks[i].toLowerCase();
            if (
              blockLower.startsWith('assessing the') ||
              blockLower.startsWith('evaluating ') ||
              blockLower.startsWith('analyzing ') ||
              blockLower.startsWith('planning ') ||
              blockLower.startsWith('clarifying the guidelines') ||
              blockLower.startsWith('responder ahora') ||
              blockLower.startsWith("i'm focusing on") ||
              blockLower.startsWith('i am focusing on') ||
              blockLower.startsWith('the primary objective') ||
              blockLower.includes('i need to understand') ||
              blockLower === 'analysis' ||
              blockLower === 'analisis' ||
              blockLower === 'gemini said' ||
              blockLower === 'gemini dijo'
            ) {
              continue;
            }
            if (blocks[i].length > best.length) best = blocks[i];
            break;
          }
          continue;
        }
        if (text.length > best.length) best = text;
      }

      return best;
    });
  } catch {
    return '';
  }
}

async function countAttachmentSignals(page: Page): Promise<number> {
  return await page.evaluate((selectors: string[]) => {
    let count = 0;
    for (const selector of selectors) {
      try {
        count += document.querySelectorAll(selector).length;
      } catch {
        // Ignore invalid selectors
      }
    }
    return count;
  }, SELECTORS.attachmentIndicator);
}

async function hasComposerAttachment(page: Page): Promise<boolean> {
  try {
    const count = await countAttachmentSignals(page);
    return count > 0;
  } catch {
    return false;
  }
}

async function waitForAttachment(
  page: Page,
  fileName: string,
  initialSignalCount: number,
  timeout = 12000
): Promise<boolean> {
  const startTime = Date.now();
  void fileName;

  while (Date.now() - startTime < timeout) {
    const state = await page.evaluate((selectors: string[]) => {
      let signalCount = 0;
      for (const selector of selectors) {
        try {
          signalCount += document.querySelectorAll(selector).length;
        } catch {
          // Ignore invalid selectors
        }
      }
      return { signalCount };
    }, SELECTORS.attachmentIndicator);

    if (state.signalCount > initialSignalCount) {
      return true;
    }

    await new Promise(r => setTimeout(r, 250));
  }

  return false;
}

async function setContentEditableTextOnElement(
  element: import('puppeteer-core').ElementHandle,
  text: string
): Promise<boolean> {
  return await element.evaluate((el, content) => {
    const node = el as HTMLElement;
    node.focus();
    node.textContent = content;
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, text);
}

export async function checkAuth(page: Page): Promise<boolean> {
  const input = await findComposerInput(page);
  return input !== null;
}

export async function sendMessage(page: Page, prompt: string): Promise<SendMessageResponse> {
  console.log('[Gemini] sendMessage called, length:', prompt.length);

  try {
    await page.bringToFront();
    await new Promise((r) => setTimeout(r, 200));

    // Workaround: Gemini can keep a stale editor state in long-lived sessions where
    // typed content appears, then gets rolled back before dispatch. A fresh reload
    // restores composer reliability for text-only sends.
    const preSendHasAttachment = await hasComposerAttachment(page);
    if (!preSendHasAttachment) {
      console.log('[Gemini] Refreshing page before text send to reset stale composer state');
      await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
      await new Promise((r) => setTimeout(r, 1200));
    } else {
      console.log('[Gemini] Attachment detected before send, skipping pre-send refresh');
    }

    const previousContent = await getLatestResponse(page);
    const input = await findComposerInput(page) ?? await waitForAny(page, SELECTORS.input, 15000);
    if (!input) {
      throw new Error('Input field not found - make sure you are logged in');
    }

    const switchedToTextMode = await ensureGeminiTextMode(page);
    if (switchedToTextMode) {
      console.log('[Gemini] Switched from image mode to text-chat mode');
      await new Promise((r) => setTimeout(r, 900));
    }

    // Keyboard-first avoids transient rollback in Gemini's editor state.
    await typePromptWithKeyboard(page, input, prompt);
    let promptPersisted = await waitForPromptPersistence(page, prompt.replace(/\r?\n/g, ' '), 2200);
    if (!promptPersisted) {
      // Fallback to direct DOM set in case keyboard path is blocked in this session.
      const success = await setContentEditableTextOnElement(input, prompt);
      if (!success) {
        throw new Error('Failed to set Gemini input text');
      }
      promptPersisted = await waitForPromptPersistence(page, prompt, 1800);
    }

    if (!promptPersisted || !(await hasComposerText(page))) {
      throw new Error('Failed to set Gemini input text');
    }

    console.log('[Gemini] Text set successfully');
    await new Promise(r => setTimeout(r, 500));

    const hasAttachment = await hasComposerAttachment(page);
    const settleDelayMs = hasAttachment ? GEMINI_IMAGE_SETTLE_DELAY_MS : GEMINI_DEFAULT_SETTLE_DELAY_MS;
    if (hasAttachment) {
      console.log('[Gemini] Attachment detected, using extended response settle delay');
    }

    let sent = await dispatchMessageSend(page, input);
    if (!sent) {
      // One retry cycle: retype quickly and send again.
      await typePromptWithKeyboard(page, input, prompt);
      await waitForPromptPersistence(page, prompt.replace(/\r?\n/g, ' '), 1400);
      sent = await dispatchMessageSend(page, input);
    }
    if (!sent) {
      throw new Error('Gemini send action did not dispatch (button/keyboard retries failed)');
    }

    const response = await waitForCompletion(page, 120000, settleDelayMs, previousContent);
    if (!response) {
      const remainingComposerText = await getComposerText(page);
      if (isPromptLikelyPresent(remainingComposerText, prompt)) {
        return {
          provider: 'gemini',
          content: '',
          success: false,
          error: 'Gemini likely did not send the message (composer content remained after send attempts)',
        };
      }
    }

    return {
      provider: 'gemini',
      content: response,
      success: response.length > 0,
    };
  } catch (error) {
    console.error('[Gemini] Error:', error);
    return {
      provider: 'gemini',
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Upload a file to Gemini.
 */
export async function uploadFile(page: Page, filePath: string): Promise<boolean> {
  console.log('[Gemini] uploadFile called:', filePath);

  try {
    await (findComposerInput(page) ?? waitForAny(page, SELECTORS.input, 10000));

    const fileName = path.basename(filePath);
    const initialSignalCount = await countAttachmentSignals(page);

    // Method 1: Try existing file inputs first.
    const directInputs = await findElements(page, SELECTORS.fileInput);
    if (directInputs.length > 0) {
      console.log(`[Gemini] Found ${directInputs.length} file input(s), uploading directly`);
      for (const input of directInputs) {
        try {
          await (input as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
          if (await waitForAttachment(page, fileName, initialSignalCount)) {
            await new Promise(r => setTimeout(r, 1500));
            return true;
          }
        } catch {
          // Try next input
        }
      }
    }

    // Method 2: Use file chooser from attach buttons.
    const attachButtons = await findComposerButtons(page, SELECTORS.attachButton);
    if (attachButtons.length > 0) {
      console.log(`[Gemini] Found ${attachButtons.length} attach button(s), trying file chooser`);
      for (const button of attachButtons.slice(0, 8)) {
        try {
          const [fileChooser] = await Promise.all([
            page.waitForFileChooser({ timeout: 4000 }),
            button.click(),
          ]);

          await fileChooser.accept([filePath]);
          if (await waitForAttachment(page, fileName, initialSignalCount)) {
            await new Promise(r => setTimeout(r, 1500));
            return true;
          }
        } catch {
          // Try next button
        }
      }
    }

    // Method 3: Open attachment UI, then look for file inputs again.
    for (const button of attachButtons.slice(0, 8)) {
      try {
        await button.click();
        await new Promise(r => setTimeout(r, 400));
        const lateInputs = await findElements(page, SELECTORS.fileInput);
        for (const input of lateInputs) {
          try {
            await (input as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
            if (await waitForAttachment(page, fileName, initialSignalCount)) {
              await new Promise(r => setTimeout(r, 1500));
              return true;
            }
          } catch {
            // Try next input
          }
        }
      } catch {
        // Try next attach button
      }
    }

    // Method 4: Final fallback for any file input in DOM.
    const allFileInputs = await page.$$('input[type="file"]');
    console.log(`[Gemini] Final fallback found ${allFileInputs.length} file input(s)`);
    for (const input of allFileInputs) {
      try {
        await input.uploadFile(filePath);
        if (await waitForAttachment(page, fileName, initialSignalCount)) {
          await new Promise(r => setTimeout(r, 1500));
          return true;
        }
      } catch {
        // Try next input
      }
    }

    // Method 5: Simulate drop/paste with raw file bytes.
    console.log('[Gemini] Trying drop/paste upload fallback...');
    const dropped = await simulateDropOrPasteUpload(page, filePath);
    if (dropped && await waitForAttachment(page, fileName, initialSignalCount)) {
      await new Promise(r => setTimeout(r, 1500));
      return true;
    }

    console.log('[Gemini] No working attachment upload path found');
    return false;
  } catch (error) {
    console.error('[Gemini] uploadFile error:', error);
    return false;
  }
}

export async function startNewChat(page: Page): Promise<void> {
  await page.goto('https://gemini.google.com/app', { waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 2000));
}

