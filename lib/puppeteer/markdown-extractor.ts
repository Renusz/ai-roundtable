/**
 * Shared utility for extracting markdown-formatted content from HTML
 * Used by all Web UI providers to preserve formatting in responses
 */

import type { Page } from 'puppeteer-core';

const MARKDOWN_EXTRACTOR_DEBUG = process.env.WEBUI_MARKDOWN_DEBUG === '1';

/**
 * Extract markdown-formatted content from the last matching element
 * This runs directly in the browser context via page.evaluate
 */
export async function extractMarkdownFromPage(page: Page, selectors: string[]): Promise<string> {
  try {
    const result = await page.evaluate((selectorList: string[]) => {
      // Constants for code blocks
      const BT = String.fromCharCode(96); // backtick
      const TBT = BT + BT + BT; // triple backtick
      const NL = '\n'; // newline character
      const BLOCK_TAGS = new Set([
        'address',
        'article',
        'aside',
        'blockquote',
        'div',
        'dl',
        'fieldset',
        'figcaption',
        'figure',
        'footer',
        'form',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'header',
        'hr',
        'li',
        'main',
        'nav',
        'ol',
        'p',
        'pre',
        'section',
        'table',
        'tr',
        'ul',
      ]);

      function normalizeText(value: string): string {
        return value
          .replace(/\u00a0/g, ' ')
          .replace(/[ \t]+\n/g, NL)
          .replace(/\n[ \t]+/g, NL)
          .replace(/[ \t]{2,}/g, ' ');
      }

      function normalizeMarkdown(value: string): string {
        return normalizeText(value.replace(/\r\n/g, NL))
          .replace(/\n{3,}/g, NL + NL)
          .trim();
      }

      // Helper to get text content recursively with inline formatting preserved.
      // When preserveBlocks=true, block-level tags introduce newline boundaries.
      function getDeepText(el: Element, preserveBlocks = false): string {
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
              const label = getDeepText(childEl).trim();
              if (href && label) {
                text += '[' + label + '](' + href + ')';
              } else {
                text += label;
              }
            } else if (tag === 'br') {
              text += NL;
            } else {
              const childText = getDeepText(childEl, preserveBlocks);
              if (!childText) continue;

              if (preserveBlocks && BLOCK_TAGS.has(tag)) {
                if (text && !text.endsWith(NL)) text += NL;
                text += childText;
                if (!text.endsWith(NL)) text += NL;
              } else {
                text += childText;
              }
            }
          }
        }
        return normalizeText(text);
      }

      function renderList(listEl: Element, depth = 0, ordered = false): string {
        const lines: string[] = [];
        const liElements = Array.from(listEl.children).filter(
          (child) => child.tagName.toLowerCase() === 'li'
        ) as Element[];

        let idx = 1;
        for (const li of liElements) {
          const clone = li.cloneNode(true) as Element;
          for (const child of Array.from(clone.children)) {
            const childTag = child.tagName.toLowerCase();
            if (childTag === 'ul' || childTag === 'ol') {
              child.remove();
            }
          }

          const baseText = normalizeText(getDeepText(clone, true))
            .replace(/\n+/g, ' ')
            .replace(/[ \t]{2,}/g, ' ')
            .trim();

          const indent = '  '.repeat(depth);
          const marker = ordered ? `${idx}. ` : '- ';
          let line = indent + marker + baseText;

          const nestedBlocks: string[] = [];
          for (const child of Array.from(li.children)) {
            const childTag = child.tagName.toLowerCase();
            if (childTag === 'ul' || childTag === 'ol') {
              const nested = renderList(child as Element, depth + 1, childTag === 'ol');
              if (nested) nestedBlocks.push(nested);
            }
          }

          if (nestedBlocks.length > 0) {
            line += NL + nestedBlocks.join(NL);
          }

          lines.push(line.trimEnd());
          idx++;
        }

        return lines.join(NL).trim();
      }

      // Convert HTML element to markdown format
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
                const pText = getDeepText(el, true).trim();
                if (pText) parts.push(pText);
                break;
              case 'pre': {
                const codeEl = el.querySelector('code');
                const langMatch = codeEl?.className?.match(/language-(\w+)/);
                const lang = langMatch ? langMatch[1] : '';
                const code = codeEl?.textContent || el.textContent || '';
                parts.push(TBT + lang + NL + code.trim() + NL + TBT);
                break;
              }
              case 'ul': {
                const listText = renderList(el, 0, false);
                if (listText) parts.push(listText);
                break;
              }
              case 'ol': {
                const listText = renderList(el, 0, true);
                if (listText) parts.push(listText);
                break;
              }
              case 'blockquote': {
                const bqContent = getDeepText(el, true).trim();
                if (bqContent) {
                  parts.push(bqContent.split(NL).map((l: string) => '> ' + l).join(NL));
                }
                break;
              }
              case 'table': {
                const rows = el.querySelectorAll('tr');
                const tableLines: string[] = [];
                rows.forEach((row, rowIdx) => {
                  const cells = row.querySelectorAll('th, td');
                  const cellTexts = Array.from(cells).map(c => getDeepText(c as Element).trim());
                  tableLines.push('| ' + cellTexts.join(' | ') + ' |');
                  if (rowIdx === 0) {
                    tableLines.push('| ' + cellTexts.map(() => '---').join(' | ') + ' |');
                  }
                });
                if (tableLines.length > 0) parts.push(tableLines.join(NL));
                break;
              }
              case 'hr':
                parts.push('---');
                break;
              case 'br':
                // handled elsewhere
                break;
              case 'li':
                // Skip - handled by ul/ol parent
                break;
              case 'div':
              case 'section':
              case 'article':
              case 'span':
                {
                  const innerContent = htmlToMarkdown(el).trim();
                  if (innerContent) {
                    parts.push(innerContent);
                  }
                }
                break;
              default: {
                // For unknown elements (including custom web components like model-response, message-content)
                // Recursively process children to preserve internal structure (lists, paragraphs, etc.)
                const innerContent = htmlToMarkdown(el).trim();
                if (innerContent) {
                  parts.push(innerContent);
                } else {
                  const fallbackText = getDeepText(el, true).trim();
                  if (fallbackText) parts.push(fallbackText);
                }
              }
            }
          }
        }

        // Join with double newlines for paragraph separation
        return parts.filter((p) => p.length > 0).join(NL + NL);
      }

      // Find the last matching element
      let lastElement: Element | null = null;

      for (const selector of selectorList) {
        try {
          const elements = document.querySelectorAll(selector);
          if (elements.length > 0) {
            lastElement = elements[elements.length - 1];
            break;
          }
        } catch {
          // Invalid selector, try next
        }
      }
      
      if (!lastElement) return '';

      const markdown = normalizeMarkdown(htmlToMarkdown(lastElement));
      return markdown;
    }, selectors);

    if (MARKDOWN_EXTRACTOR_DEBUG && typeof result === 'string') {
      console.log(
        '[MarkdownExtractor] Extracted length:',
        result.length,
        'First 200 chars:',
        result.substring(0, 200)
      );
    }

    return typeof result === 'string' ? result : '';
  } catch (e) {
    console.error('[MarkdownExtractor] Error:', e);
    return '';
  }
}
