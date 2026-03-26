/**
 * Claude Puppeteer Automation
 * Uses page.evaluate to set contenteditable value directly
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';
import { extractMarkdownFromPage } from '../markdown-extractor';

const CLAUDE_VERBOSE_POLL_LOGS = process.env.WEBUI_VERBOSE_POLL_LOGS === '1';

const SELECTORS = {
  input: [
    '[data-testid="chat-input"] .ProseMirror[contenteditable="true"]',
    '.ProseMirror[contenteditable="true"]',
    '[contenteditable="true"].ProseMirror',
    'div[contenteditable="true"][data-placeholder]',
    'div[contenteditable="true"][role="textbox"]',
    'fieldset div[contenteditable="true"]',
  ],
  
  sendButton: [
    'button[aria-label="Send Message"]',
    'button[aria-label="Send message"]',
    'button[aria-label="Send"]',
    'button[aria-label*="Send"]',
    '[data-testid="send-button"]',
    '[data-testid*="send"]',
    'button:has(svg[viewBox="0 0 32 32"])',
  ],
  
  assistantMessage: [
    // Current Claude DOM (2025+) — .font-claude-response based
    // NOTE: .progressive-markdown is intentionally excluded — it's a streaming/status
    // indicator that shows "Working" / "Searching the web" during extended thinking.
    // Only .standard-markdown contains the final rendered response.
    '.font-claude-response .standard-markdown',
    '.font-claude-response-body',
    '.standard-markdown',
    // Legacy selectors as fallbacks
    '[data-testid="assistant-message"] [data-testid="chat-message-content"]',
    '[data-testid="assistant-turn"] [data-testid="chat-message-content"]',
    '[data-message-author-role="assistant"] [data-testid*="message-content"]',
    '[data-author="assistant"] [data-testid*="message-content"]',
    '[data-role="assistant"] [data-testid*="message-content"]',
    '[data-testid*="assistant"] [data-testid*="message-content"]',
    '[data-message-author="assistant"] [data-testid="chat-message-content"]',
    '[data-message-author="assistant"] [data-testid*="message-content"]',
    '.font-claude-message .prose',
    '.font-claude-message .markdown',
    '.font-claude-message .whitespace-pre-wrap',
    '[data-message-author="assistant"] .prose',
    '[data-message-author="assistant"] .markdown',
    '[data-message-author-role="assistant"]',
    '[data-author="assistant"]',
    '[data-role="assistant"]',
    '[data-testid*="assistant-turn"]',
    '[data-testid="assistant-message"]',
    '[data-testid="assistant-turn"]',
    '[data-message-author="assistant"]',
    '.font-claude-message',
    '[data-testid="chat-message-content"]',
    '.prose.break-words',
    '.message-content',
    '.markdown-body',
    '.markdown',
  ],

  assistantTurn: [
    // Current Claude DOM (2025+)
    '.font-claude-response',
    // Legacy selectors as fallbacks
    '[data-testid="assistant-message"]',
    '[data-testid="assistant-turn"]',
    '[data-message-author="assistant"]',
    '[data-message-author-role="assistant"]',
    '[data-author="assistant"]',
    '[data-role="assistant"]',
    '[data-testid*="assistant-turn"]',
    '[data-testid*="assistant-message"]',
    '.font-claude-message',
  ],
  
  loading: [
    // Current Claude DOM (2025+)
    '.progressive-markdown',
    'button[aria-label="Stop Response"]',
    'button[aria-label="Stop generating"]',
    'button[aria-label*="Stop"]',
    'button[aria-label*="stop"]',
    '[data-testid*="stop"]',
    '[aria-busy="true"]',
    '[data-is-streaming="true"]',
    '.cursor-blink',
  ],
  
  loginButton: [
    'a[href*="/login"]',
    'button[data-testid="login-button"]',
  ],
  
  // File attachment selectors
  attachButton: [
    '[data-testid="file-upload"]',
    'button[aria-label="Attach files"]',
    'button[aria-label="Upload file"]',
    '[data-testid="file-upload-button"]',
    'button[aria-label*="attach"]',
  ],
  
  fileInput: [
    'input[type="file"]',
  ],
};

const CLAUDE_MARKDOWN_SELECTORS = [
  // Current Claude DOM (2025+) — .font-claude-response based
  // NOTE: .progressive-markdown is intentionally excluded — it shows status text
  // like "Working" / "Searching the web" during extended thinking, not final content.
  '.font-claude-response .standard-markdown',
  '.standard-markdown',
  '.font-claude-response-body',
  // Legacy selectors as fallbacks
  '[data-testid="assistant-message"] [data-testid="chat-message-content"]',
  '[data-testid="assistant-turn"] [data-testid="chat-message-content"]',
  '[data-message-author-role="assistant"] [data-testid*="message-content"]',
  '[data-author="assistant"] [data-testid*="message-content"]',
  '[data-role="assistant"] [data-testid*="message-content"]',
  '[data-message-author="assistant"] [data-testid*="message-content"]',
  '[data-testid*="assistant"] [data-testid*="message-content"]',
  '[data-message-author="assistant"] .prose',
  '[data-message-author-role="assistant"] .prose',
  '[data-role="assistant"] .prose',
  '[data-message-author="assistant"] .markdown',
  '[data-message-author-role="assistant"] .markdown',
  '[data-role="assistant"] .markdown',
  '.font-claude-message .prose',
  '.font-claude-message .markdown',
  '.font-claude-message .whitespace-pre-wrap',
  '[data-message-author-role="assistant"]',
  '[data-author="assistant"]',
  '[data-role="assistant"]',
  '[data-testid*="assistant-turn"]',
  '[data-testid="assistant-message"]',
  '[data-testid="assistant-turn"]',
  '[data-message-author="assistant"]',
  '.font-claude-message',
];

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
    } catch {}
  }
  return null;
}

async function findWorkingInputSelector(page: Page): Promise<string | null> {
  for (const selector of SELECTORS.input) {
    const element = await findElement(page, [selector]);
    if (element) {
      return selector;
    }
  }
  return null;
}

function cleanResponseText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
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
  if (current.startsWith(previous) && current.length - previous.length < 24) return true;
  if (previous.startsWith(current) && previous.length - current.length < 24) return true;
  return false;
}

function looksLikePromptEcho(candidate: string, prompt: string): boolean {
  const normalizedCandidate = normalizeForComparison(candidate);
  const normalizedPrompt = normalizeForComparison(prompt);
  if (!normalizedCandidate || !normalizedPrompt) return false;

  if (normalizedCandidate === normalizedPrompt) return true;
  if (normalizedCandidate.startsWith(normalizedPrompt)) {
    const delta = normalizedCandidate.length - normalizedPrompt.length;
    if (delta < 140) return true;
  }

  const promptHead = normalizedPrompt.slice(0, Math.min(140, normalizedPrompt.length));
  if (promptHead.length >= 40 && normalizedCandidate.includes(promptHead)) {
    const candidateWords = normalizedCandidate.split(/\s+/).filter(Boolean).length;
    const promptWords = normalizedPrompt.split(/\s+/).filter(Boolean).length;
    if (candidateWords <= Math.max(promptWords + 16, Math.floor(promptWords * 1.35))) {
      return true;
    }
  }

  return false;
}

function looksLikeUiScaffold(candidate: string): boolean {
  const normalized = normalizeForComparison(candidate);
  if (!normalized) return true;
  const blockedSnippets = [
    'claude can make mistakes',
    'start a new chat',
    'type your message',
    'new chat',
    'upgrade plan',
    'sign in',
    'log in',
  ];
  if (blockedSnippets.some((snippet) => normalized.includes(snippet))) return true;

  // Reject Claude streaming status text ("Working", "Searching the web", etc.)
  // These appear in .progressive-markdown during extended thinking / web search.
  const statusOnly = normalized.replace(/\s+/g, ' ').trim();
  const statusPatterns = [
    /^(working\s*)+$/,
    /^(working\s*)*(searching the web\s*)+$/,
    /^(working\s*)*(searching\s*)+$/,
    /^(thinking\s*)+$/,
    /^(analyzing\s*)+$/,
  ];
  if (statusPatterns.some((pattern) => pattern.test(statusOnly))) return true;

  return false;
}

async function extractClaudeAssistantTurnText(page: Page): Promise<string> {
  const extracted = await page.evaluate((turnSelectors: string[]) => {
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

    const turns: HTMLElement[] = [];
    const seen = new Set<Element>();
    for (const selector of turnSelectors) {
      try {
        const found = Array.from(document.querySelectorAll(selector)).filter(isVisible);
        if (found.length > 0) {
          for (const candidate of found) {
            if (seen.has(candidate)) continue;
            seen.add(candidate);
            if (candidate instanceof HTMLElement) {
              turns.push(candidate);
            }
          }
        }
      } catch {
        // Ignore selector errors.
      }
    }
    if (turns.length === 0) return '';

    // Choose the most likely latest visible assistant turn by screen position.
    let lastTurn: HTMLElement | null = null;
    let bestTop = -Infinity;
    for (const turn of turns) {
      const rect = turn.getBoundingClientRect();
      if (rect.top >= bestTop) {
        bestTop = rect.top;
        lastTurn = turn;
      }
    }
    if (!lastTurn) return '';

    const contentCandidates = Array.from(
      lastTurn.querySelectorAll(
        '[data-testid*="message-content"], .prose, .markdown, .whitespace-pre-wrap, p, li, pre, code, h1, h2, h3, h4'
      )
    ).filter(isVisible) as HTMLElement[];

    if (contentCandidates.length > 0) {
      const chunks = contentCandidates
        .map((node) => (node.innerText || node.textContent || '').trim())
        .filter((text) => text.length > 0);
      if (chunks.length > 0) return chunks.join('\n\n');
    }

    return (lastTurn.innerText || lastTurn.textContent || '').trim();
  }, SELECTORS.assistantTurn);

  return cleanResponseText(extracted);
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
        const elements = Array.from(document.querySelectorAll(selector));
        if (elements.some(isVisible)) {
          return true;
        }
      } catch {
        // Invalid selector; continue.
      }
    }

    return false;
  }, SELECTORS.loading);
}

async function getLatestResponse(page: Page): Promise<string> {
  // Prefer visible turn extraction first (less likely to return stale hidden DOM nodes).
  const turnExtract = await extractClaudeAssistantTurnText(page);
  const cleanedTurnExtract = cleanResponseText(turnExtract);

  // Use markdown extractor for formatting, but treat it as secondary.
  const markdown = await extractMarkdownFromPage(page, CLAUDE_MARKDOWN_SELECTORS);
  const cleanedMarkdown = cleanResponseText(markdown);

  const turnIsValid = cleanedTurnExtract.length > 0 && !looksLikeUiScaffold(cleanedTurnExtract);
  const markdownIsValid = cleanedMarkdown.length > 0 && !looksLikeUiScaffold(cleanedMarkdown);

  if (turnIsValid && markdownIsValid) {
    // Prefer markdown extraction — it preserves formatting (headings, code blocks, lists, bold).
    // The turn extractor returns plain innerText which loses all structure.
    return cleanedMarkdown;
  }

  if (turnIsValid) {
    return cleanedTurnExtract;
  }

  if (markdownIsValid) {
    return cleanedMarkdown;
  }

  // Fallback: grab visible assistant text directly from DOM.
  const textFallback = await page.evaluate((selectors: string[]) => {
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

    function roleHints(node: Element | null): string {
      const chunks: string[] = [];
      let current: Element | null = node;
      let depth = 0;
      while (current && depth < 6) {
        const attrs = [
          current.getAttribute('data-testid') || '',
          current.getAttribute('data-message-author') || '',
          current.getAttribute('data-message-author-role') || '',
          current.getAttribute('data-author') || '',
          current.getAttribute('data-role') || '',
          current.getAttribute('aria-label') || '',
          current.getAttribute('class') || '',
        ];
        chunks.push(attrs.join(' '));
        current = current.parentElement;
        depth++;
      }
      return chunks.join(' ').toLowerCase();
    }

    function isLikelyAssistant(node: HTMLElement): boolean {
      const hints = roleHints(node);
      const assistantHint =
        hints.includes('assistant') ||
        hints.includes('claude') ||
        hints.includes('model');
      const userHint =
        hints.includes('user') ||
        hints.includes('human') ||
        hints.includes('author-user');
      if (assistantHint && !userHint) return true;
      if (userHint && !assistantHint) return false;
      return assistantHint;
    }

    function extractNodeText(node: HTMLElement): string {
      const contentNodes = Array.from(
        node.querySelectorAll(
          '[data-testid*="message-content"], .prose, .markdown, .whitespace-pre-wrap, p, li, pre, code, h1, h2, h3, h4'
        )
      ).filter(isVisible) as HTMLElement[];

      if (contentNodes.length > 0) {
        const chunks = contentNodes
          .map((entry) => (entry.innerText || entry.textContent || '').trim())
          .filter((entry) => entry.length > 0);
        if (chunks.length > 0) return chunks.join('\n\n');
      }

      return (node.innerText || node.textContent || '').trim();
    }

    const fallbackSelectors = [
      ...selectors,
      '[data-testid*="assistant"]',
      '[data-message-author="assistant"]',
      '[data-message-author-role="assistant"]',
      '[data-author="assistant"]',
      '[data-role="assistant"]',
      '.font-claude-message',
    ];
    const rejectedSnippets = [
      'claude can make mistakes',
      'start a new chat',
      'type your message',
      'new chat',
    ];
    const candidates: Array<{ text: string; score: number; top: number }> = [];
    const seen = new Set<string>();

    for (const selector of fallbackSelectors) {
      try {
        const elements = Array.from(document.querySelectorAll(selector)).filter(isVisible);
        for (const element of elements) {
          const node = element as HTMLElement;
          const text = extractNodeText(node);
          if (text.length === 0) continue;
          const lower = text.toLowerCase();
          if (rejectedSnippets.some((snippet) => lower.includes(snippet))) continue;
          const normalized = text.replace(/\s+/g, ' ').trim();
          if (!normalized || seen.has(normalized)) continue;
          seen.add(normalized);

          const rect = node.getBoundingClientRect();
          const assistant = isLikelyAssistant(node);
          const parentTurn = node.closest(
            '[data-message-author], [data-message-author-role], [data-author], [data-role], [data-testid*="assistant"], [data-testid*="user"]'
          ) as HTMLElement | null;

          let score = 0;
          if (assistant) score += 28;
          if (parentTurn && isLikelyAssistant(parentTurn)) score += 12;
          if (parentTurn && !isLikelyAssistant(parentTurn)) score -= 10;
          if (
            node.matches(
              '[data-message-author="assistant"], [data-message-author-role="assistant"], [data-author="assistant"], [data-role="assistant"], [data-testid*="assistant"]'
            )
          ) {
            score += 18;
          }
          if (lower.startsWith('you said')) score -= 18;
          score += Math.min(24, Math.floor(normalized.length / 120));
          score += Math.floor(rect.top / 120);

          candidates.push({ text, score, top: rect.top });
        }
      } catch {
        // Invalid selector; continue.
      }
    }

    if (candidates.length === 0) return '';
    candidates.sort((a, b) => {
      if (a.score === b.score) return a.top - b.top;
      return a.score - b.score;
    });
    return candidates[candidates.length - 1].text;
  }, SELECTORS.assistantMessage);

  const cleanedFallback = cleanResponseText(textFallback);
  return looksLikeUiScaffold(cleanedFallback) ? '' : cleanedFallback;
}

async function getAssistantMessageCount(page: Page): Promise<number> {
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

    let maxCount = 0;
    for (const selector of selectors) {
      try {
        const count = Array.from(document.querySelectorAll(selector)).filter(isVisible).length;
        if (count > maxCount) {
          maxCount = count;
        }
      } catch {
        // Invalid selector; continue.
      }
    }
    if (maxCount > 0) return maxCount;

    const fallbackSelectors = [
      '[data-message-author="assistant"]',
      '[data-message-author-role="assistant"]',
      '[data-author="assistant"]',
      '[data-role="assistant"]',
      '[data-testid*="assistant"]',
      '.font-claude-message',
    ];

    const uniqueTurns = new Set<Element>();
    for (const selector of fallbackSelectors) {
      try {
        const nodes = Array.from(document.querySelectorAll(selector)).filter(isVisible) as HTMLElement[];
        for (const node of nodes) {
          const turnNode =
            node.closest(
              '[data-message-author], [data-message-author-role], [data-author], [data-role], [data-testid*="assistant"], [data-testid*="user"]'
            ) || node;
          const attrs = [
            turnNode.getAttribute('data-testid') || '',
            turnNode.getAttribute('data-message-author') || '',
            turnNode.getAttribute('data-message-author-role') || '',
            turnNode.getAttribute('data-author') || '',
            turnNode.getAttribute('data-role') || '',
            turnNode.getAttribute('class') || '',
            turnNode.getAttribute('aria-label') || '',
          ]
            .join(' ')
            .toLowerCase();
          const isAssistant =
            attrs.includes('assistant') ||
            attrs.includes('claude') ||
            attrs.includes('model');
          const isUser =
            attrs.includes('user') ||
            attrs.includes('human') ||
            attrs.includes('author-user');
          if (isAssistant && !isUser) {
            uniqueTurns.add(turnNode);
          }
        }
      } catch {
        // Ignore selector failure.
      }
    }

    return uniqueTurns.size;
  }, SELECTORS.assistantTurn);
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
          return last.value.trim().length > 0;
        }
        const text = (last as HTMLElement).innerText || (last as HTMLElement).textContent || '';
        if (text.trim().length > 0) return true;
      } catch {
        // Invalid selector; continue.
      }
    }

    return false;
  }, SELECTORS.input);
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

async function clickSendButton(page: Page): Promise<boolean> {
  const sendButton = await findElement(page, SELECTORS.sendButton);
  if (sendButton) {
    const clickable = await sendButton.evaluate((el) => {
      const node = el as HTMLButtonElement;
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      if (rect.width <= 0 || rect.height <= 0) return false;
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      if (node.disabled || node.getAttribute('aria-disabled') === 'true') return false;
      return true;
    });
    if (clickable) {
      console.log('[Claude] Clicking send button');
      await sendButton.click();
      return true;
    }
  }

  const fallbackClick = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    let best: HTMLButtonElement | null = null;
    let bestScore = -Infinity;

    for (const button of buttons) {
      const node = button as HTMLButtonElement;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.bottom < window.innerHeight * 0.45) continue;
      if (node.disabled || node.getAttribute('aria-disabled') === 'true') continue;
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;

      const aria = (node.getAttribute('aria-label') || '').toLowerCase();
      const testid = (node.getAttribute('data-testid') || '').toLowerCase();
      const cls = (node.getAttribute('class') || '').toLowerCase();
      let score = 0;
      if (aria.includes('send')) score += 20;
      if (testid.includes('send')) score += 14;
      if (cls.includes('send')) score += 10;
      if (node.querySelector('svg')) score += 4;
      if (rect.left > window.innerWidth * 0.75) score += 6;
      if (score > bestScore) {
        best = node;
        bestScore = score;
      }
    }

    if (!best || bestScore < 8) return false;
    best.click();
    return true;
  });

  return fallbackClick;
}

async function dispatchMessageSend(page: Page, input: import('puppeteer-core').ElementHandle): Promise<boolean> {
  await page.bringToFront();

  const clicked = await clickSendButton(page);
  if (clicked && await waitForSendDispatch(page)) {
    return true;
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

async function waitForCompletion(
  page: Page,
  timeout = 180000,
  previousContent = '',
  previousCount = 0,
  prompt = ''
): Promise<string> {
  const startTime = Date.now();
  const baseline = cleanResponseText(previousContent);
  let lastContent = '';
  let sawNewContent = false;
  let sawNewTurn = false;
  let stableCount = 0;
  let idleWithoutNew = 0;
  let pollCount = 0;

  await new Promise(r => setTimeout(r, 2000));

  while (Date.now() - startTime < timeout) {
    const generating = await isGenerating(page);
    const [content, count] = await Promise.all([
      getLatestResponse(page),
      getAssistantMessageCount(page),
    ]);
    const hasNewContent =
      content.length > 0 &&
      !looksLikeSameResponse(content, baseline) &&
      !looksLikePromptEcho(content, prompt);
    const hasNewTurn = count > previousCount;
    const hasProgress = hasNewContent || hasNewTurn;

    if (hasProgress) {
      if (hasNewTurn) sawNewTurn = true;
      if (hasNewContent) sawNewContent = true;
      idleWithoutNew = 0;
      if (content.length > 0) {
        if (content === lastContent) {
          stableCount++;
          // Prefer completion when generation stopped, but also allow
          // stable fallback in case loading detection is noisy.
          if ((!generating && stableCount >= 2) || stableCount >= 6) {
            return content;
          }
        } else {
          stableCount = 0;
          lastContent = content;
        }
      }
    } else {
      if (!generating) {
        idleWithoutNew++;
      } else {
        idleWithoutNew = 0;
      }
      if (!sawNewContent && idleWithoutNew >= 90) {
        break;
      }
    }

    pollCount++;
    if (CLAUDE_VERBOSE_POLL_LOGS && pollCount % 6 === 0) {
      console.log(`[Claude] Poll: gen=${generating}, len=${content.length}, count=${count}, stable=${stableCount}`);
    }
    // Always log every 10th poll when no content found yet, to help diagnose selector issues
    if (!sawNewContent && pollCount % 10 === 0) {
      console.log(`[Claude] Poll #${pollCount}: no content yet. gen=${generating}, turnCount=${count}, prevCount=${previousCount}, idle=${idleWithoutNew}`);
    }

    await new Promise(r => setTimeout(r, 500));
  }

  const fallback = await getLatestResponse(page);
  const cleanedFallback = cleanResponseText(fallback);
  if (
    cleanedFallback.length > 0 &&
    !looksLikeSameResponse(cleanedFallback, baseline) &&
    (!looksLikePromptEcho(cleanedFallback, prompt) || sawNewTurn)
  ) {
    return cleanedFallback;
  }
  return (sawNewContent || sawNewTurn) ? lastContent : '';
}

async function detectClaudeServiceIssue(page: Page): Promise<string | null> {
  try {
    const bodyText = await page.evaluate(() => (document.body?.innerText || '').toLowerCase());
    if (!bodyText) return null;

    const hasOverloaded =
      bodyText.includes('overloaded') ||
      bodyText.includes('at capacity') ||
      bodyText.includes('temporarily unavailable');
    if (hasOverloaded) {
      return 'Claude appears overloaded right now. Please retry in a moment.';
    }

    const hasRateLimit =
      bodyText.includes('rate limit') ||
      bodyText.includes('too many requests');
    if (hasRateLimit) {
      return 'Claude appears rate-limited right now. Please retry shortly.';
    }

    return null;
  } catch {
    return null;
  }
}

async function getClaudeExtractionDiagnostics(page: Page): Promise<string> {
  try {
    const details = await page.evaluate((selectorMap: {
      assistantTurn: string[];
      assistantMessage: string[];
      loading: string[];
      input: string[];
    }) => {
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

      function countVisible(selectors: string[]): number {
        let maxCount = 0;
        for (const selector of selectors) {
          try {
            const count = Array.from(document.querySelectorAll(selector)).filter(isVisible).length;
            if (count > maxCount) maxCount = count;
          } catch {
            // Ignore bad selectors.
          }
        }
        return maxCount;
      }

      function lastPreview(selectors: string[]): string {
        for (const selector of selectors) {
          try {
            const elements = Array.from(document.querySelectorAll(selector)).filter(isVisible) as HTMLElement[];
            if (elements.length === 0) continue;
            const text = (elements[elements.length - 1].innerText || elements[elements.length - 1].textContent || '')
              .replace(/\s+/g, ' ')
              .trim();
            if (text.length > 0) {
              return text.slice(0, 180);
            }
          } catch {
            // Ignore bad selectors.
          }
        }
        return '';
      }

      // --- Enhanced DOM discovery ---
      // 1. Collect all data-testid values on the page
      const testIdElements = Array.from(document.querySelectorAll('[data-testid]'));
      const testIds = [...new Set(testIdElements.map(el => el.getAttribute('data-testid') || ''))].slice(0, 50);

      // 2. Collect data-* attributes related to messages/assistant/role
      const relevantDataKeywords = ['message', 'author', 'role', 'assistant', 'turn', 'content', 'human', 'user', 'response', 'chat'];
      const dataAttrHits: string[] = [];
      const allElements = document.querySelectorAll('*');
      const seenDataAttrs = new Set<string>();
      for (let i = 0; i < allElements.length && dataAttrHits.length < 40; i++) {
        const el = allElements[i];
        for (const attr of Array.from(el.attributes)) {
          if (!attr.name.startsWith('data-')) continue;
          const key = attr.name;
          const val = attr.value;
          const combined = (key + '=' + val).toLowerCase();
          if (relevantDataKeywords.some(kw => combined.includes(kw))) {
            const entry = `${el.tagName.toLowerCase()}[${key}="${val}"]`;
            if (!seenDataAttrs.has(entry)) {
              seenDataAttrs.add(entry);
              dataAttrHits.push(entry);
            }
          }
        }
      }

      // 3. Collect class names containing relevant keywords
      const classKeywords = ['message', 'assistant', 'claude', 'response', 'turn', 'prose', 'chat', 'conversation', 'reply', 'content', 'markdown', 'streaming'];
      const classHits: string[] = [];
      const seenClasses = new Set<string>();
      for (let i = 0; i < allElements.length && classHits.length < 40; i++) {
        const el = allElements[i];
        const cls = el.getAttribute('class') || '';
        if (!cls) continue;
        const classNames = cls.split(/\s+/);
        for (const cn of classNames) {
          if (cn.length < 3) continue;
          const lower = cn.toLowerCase();
          if (classKeywords.some(kw => lower.includes(kw)) && !seenClasses.has(cn)) {
            seenClasses.add(cn);
            classHits.push(`${el.tagName.toLowerCase()}.${cn}`);
          }
        }
      }

      // 4. Find conversation container and get a snippet
      const containerCandidates = [
        document.querySelector('main'),
        document.querySelector('[role="main"]'),
        document.querySelector('[class*="conversation"]'),
        document.querySelector('[class*="chat"]'),
        document.querySelector('[class*="thread"]'),
      ].filter(Boolean) as Element[];

      let containerSnippet = '';
      if (containerCandidates.length > 0) {
        const container = containerCandidates[0];
        // Get children structure (tag + key attrs) instead of full HTML
        const children = Array.from(container.children).slice(0, 20);
        containerSnippet = children.map(c => {
          const tag = c.tagName.toLowerCase();
          const testId = c.getAttribute('data-testid') || '';
          const role = c.getAttribute('role') || '';
          const cls = (c.getAttribute('class') || '').split(/\s+/).slice(0, 4).join(' ');
          const childCount = c.children.length;
          let s = `<${tag}`;
          if (testId) s += ` data-testid="${testId}"`;
          if (role) s += ` role="${role}"`;
          if (cls) s += ` class="${cls}"`;
          s += `> (${childCount} children)`;
          return s;
        }).join('\n  ');
      }

      // 5. Check each selector individually to see which ones match
      const selectorResults: Record<string, number> = {};
      const allSelectors = [
        ...selectorMap.assistantTurn,
        ...selectorMap.assistantMessage,
      ];
      const uniqueSelectors = [...new Set(allSelectors)];
      for (const sel of uniqueSelectors) {
        try {
          const count = document.querySelectorAll(sel).length;
          if (count > 0) {
            selectorResults[sel] = count;
          }
        } catch {
          // skip
        }
      }

      return {
        href: location.href,
        title: document.title || '',
        assistantTurnCount: countVisible(selectorMap.assistantTurn),
        assistantMessageCount: countVisible(selectorMap.assistantMessage),
        loadingCount: countVisible(selectorMap.loading),
        inputCount: countVisible(selectorMap.input),
        assistantPreview: lastPreview(selectorMap.assistantMessage),
        // Enhanced discovery
        dataTestIds: testIds,
        dataAttrHits: dataAttrHits,
        classHits: classHits,
        containerStructure: containerSnippet,
        matchingSelectors: selectorResults,
      };
    }, {
      assistantTurn: SELECTORS.assistantTurn,
      assistantMessage: SELECTORS.assistantMessage,
      loading: SELECTORS.loading,
      input: SELECTORS.input,
    });

    return JSON.stringify(details, null, 2);
  } catch (error) {
    return `diagnostics_unavailable:${error instanceof Error ? error.message : 'unknown'}`;
  }
}

/**
 * Set text in a contenteditable element using evaluate
 */
async function setContentEditableText(page: Page, selector: string, text: string): Promise<boolean> {
  return await page.evaluate((sel: string, content: string) => {
    const element = document.querySelector(sel) as HTMLElement | null;
    if (!element) return false;

    element.focus();

    // Claude uses ProseMirror. Build paragraphs with textContent to avoid HTML injection.
    while (element.firstChild) {
      element.removeChild(element.firstChild);
    }
    const lines = content.split('\n');
    for (const line of lines) {
      const paragraph = document.createElement('p');
      if (line.length === 0) {
        paragraph.appendChild(document.createElement('br'));
      } else {
        paragraph.textContent = line;
      }
      element.appendChild(paragraph);
    }

    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: content }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    
    return true;
  }, selector, text);
}

export async function checkAuth(page: Page): Promise<boolean> {
  const input = await findElement(page, SELECTORS.input);
  const loginButton = await findElement(page, SELECTORS.loginButton);
  return input !== null && loginButton === null;
}

export async function sendMessage(page: Page, prompt: string): Promise<SendMessageResponse> {
  console.log('[Claude] sendMessage called, length:', prompt.length);
  
  try {
    const previousContent = await getLatestResponse(page);
    const previousCount = await getAssistantMessageCount(page);
    console.log('[Claude] Previous visible response length:', previousContent.length);

    const input = await waitForAny(page, SELECTORS.input, 15000);
    if (!input) {
      throw new Error('Input field not found - make sure you are logged in');
    }
    
    const workingSelector = await findWorkingInputSelector(page);
    if (!workingSelector) {
      throw new Error('Unable to resolve Claude input selector');
    }
    
    // Set the text directly using evaluate
    const success = await setContentEditableText(page, workingSelector, prompt);
    let composerReady = success ? await hasComposerText(page) : false;
    if (!composerReady) {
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
      composerReady = await hasComposerText(page);
    }

    if (!composerReady) {
      throw new Error('Failed to set Claude input text');
    }

    console.log('[Claude] Text set successfully');
    await new Promise(r => setTimeout(r, 500));
    
    const sent = await dispatchMessageSend(page, input);
    if (!sent) {
      throw new Error('Claude send action did not dispatch (button and keyboard fallbacks failed)');
    }
    
    const response = await waitForCompletion(page, 180000, previousContent, previousCount, prompt);
    console.log('[Claude] Extracted response length:', response.length);

    if (response.length === 0) {
      const serviceIssue = await detectClaudeServiceIssue(page);
      const diagnostics = await getClaudeExtractionDiagnostics(page);
      console.log('\n[Claude] ===== EMPTY EXTRACTION DIAGNOSTICS =====');
      console.log(diagnostics);
      console.log('[Claude] ===== END DIAGNOSTICS =====\n');
      return {
        provider: 'claude',
        content: '',
        success: false,
        error:
          serviceIssue ||
          'No response detected from Claude (empty extraction). Check terminal logs for [Claude] Empty extraction diagnostics.',
      };
    }
    
    return {
      provider: 'claude',
      content: response,
      success: true,
    };
  } catch (error) {
    console.error('[Claude] Error:', error);
    return {
      provider: 'claude',
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Upload a file to Claude
 * @param page Puppeteer page
 * @param filePath Path to the file to upload
 * @returns true if successful
 */
export async function uploadFile(page: Page, filePath: string): Promise<boolean> {
  console.log('[Claude] uploadFile called:', filePath);
  
  try {
    // Method 1: Direct file input
    const fileInput = await findElement(page, SELECTORS.fileInput);
    if (fileInput) {
      console.log('[Claude] Found file input via selector, uploading directly');
      await (fileInput as import('puppeteer-core').ElementHandle<HTMLInputElement>).uploadFile(filePath);
      await new Promise(r => setTimeout(r, 2000));
      return true;
    }
    
    // Method 2: Click attachment button and wait for file chooser
    const attachButton = await findElement(page, SELECTORS.attachButton);
    if (attachButton) {
      console.log('[Claude] Found attach button, using file chooser');
      
      try {
        const [fileChooser] = await Promise.all([
          page.waitForFileChooser({ timeout: 5000 }),
          attachButton.click(),
        ]);
        
        await fileChooser.accept([filePath]);
        await new Promise(r => setTimeout(r, 2000));
        return true;
      } catch {
        console.log('[Claude] File chooser method failed, trying fallback');
      }
    }
    
    // Method 3: Find ANY file input in DOM
    console.log('[Claude] Trying fallback: searching for any input[type=file]...');
    const allFileInputs = await page.$$('input[type="file"]');
    console.log(`[Claude] Found ${allFileInputs.length} file input(s) in DOM`);
    
    if (allFileInputs.length > 0) {
      for (const input of allFileInputs) {
        try {
          await input.uploadFile(filePath);
          console.log('[Claude] Successfully uploaded via fallback file input');
          await new Promise(r => setTimeout(r, 2000));
          return true;
        } catch {
          console.log('[Claude] Upload failed for this input, trying next...');
        }
      }
    }
    
    console.log('[Claude] No working file input found after all methods');
    return false;
  } catch (error) {
    console.error('[Claude] uploadFile error:', error);
    return false;
  }
}

export async function startNewChat(page: Page): Promise<void> {
  await page.goto('https://claude.ai/new', { waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 2000));
}
