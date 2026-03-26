export type ReasoningTemplate = {
  name: string;
  prefix: string;
  suffix: string;
};

const DEFAULT_TEMPLATES: ReasoningTemplate[] = [
  { name: 'think', prefix: '<think>', suffix: '</think>' },
  { name: 'reasoning', prefix: '<reasoning>', suffix: '</reasoning>' },
  { name: 'analysis', prefix: '<analysis>', suffix: '</analysis>' },
  { name: 'thought', prefix: '<thought>', suffix: '</thought>' },
  { name: 'final', prefix: '<final>', suffix: '</final>' },
];

const FINAL_MARKER_PATTERNS: RegExp[] = [
  /(?:^|\n)\s*final answer\s*[:\-]\s*([\s\S]+)$/i,
  /(?:^|\n)\s*final response\s*[:\-]\s*([\s\S]+)$/i,
  /(?:^|\n)\s*final\s*[:\-]\s*([\s\S]+)$/i,
  /(?:^|\n)\s*answer\s*[:\-]\s*([\s\S]+)$/i,
  /(?:^|\n)\s*response\s*[:\-]\s*([\s\S]+)$/i,
];

const QUOTED_FINAL_PATTERNS: RegExp[] = [
  /(?:respond|reply|answer)\s*(?:with|:)?\s*[“"]([^”"]{1,400})[”"]/i,
  /(?:respond|reply|answer)\s*(?:with|:)?\s*'([^']{1,400})'/i,
];

const UNQUOTED_FINAL_PATTERNS: RegExp[] = [
  /(?:respond|reply|answer)\s*(?:with|:)\s*([^\n]{1,300})$/i,
  /(?:i(?:'| a)m going to reply(?: with)?|i(?:'| a)m going to respond(?: with)?)[\s:]*([^\n]{1,300})$/i,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toGlobalRegex(pattern: RegExp): RegExp {
  if (pattern.flags.includes('g')) return pattern;
  return new RegExp(pattern.source, pattern.flags + 'g');
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  return value as Record<string, unknown>;
}

function isReasoningType(type: string): boolean {
  return (
    type.includes('reasoning') ||
    type.includes('analysis') ||
    type.includes('thought') ||
    type.includes('thinking')
  );
}

function extractReasoningValue(
  value: unknown,
  options: { allowUntypedText?: boolean } = {}
): string {
  if (!value) return '';
  if (typeof value === 'string') return value;

  const allowUntypedText = options.allowUntypedText === true;

  if (Array.isArray(value)) {
    return value
      .map((part) => extractReasoningValue(part, options))
      .filter((part) => part.length > 0)
      .join('\n');
  }

  const obj = asRecord(value);
  if (!obj) return '';

  const type = typeof obj.type === 'string' ? obj.type.toLowerCase() : '';
  if (type) {
    if (!isReasoningType(type)) return '';
    return extractTextFromAny(
      obj.text ??
        obj.content ??
        obj.value ??
        obj.output_text ??
        obj.input_text ??
        obj
    );
  }

  const nestedReasoning = mergeReasoning(
    extractReasoningValue(obj.reasoning, options),
    extractReasoningValue(obj.reasoning_content, options),
    extractReasoningValue(obj.thinking, options),
    extractReasoningValue(obj.thought, options),
    extractReasoningValue(obj.thoughts, options)
  );
  if (nestedReasoning) return nestedReasoning;

  if (allowUntypedText) {
    return extractTextFromAny(
      obj.text ??
        obj.content ??
        obj.value ??
        obj.output_text ??
        obj.input_text ??
        ''
    );
  }

  return '';
}

export function mergeReasoning(...chunks: Array<string | null | undefined>): string | null {
  const parts = chunks
    .map((part) => (part ?? '').trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  return parts.join('\n\n');
}

export function extractTextFromAny(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((part) => extractTextFromAny(part)).join('');
  }
  const obj = asRecord(value);
  if (!obj) return '';
  if (typeof obj.text === 'string') return obj.text;
  if (obj.text) return extractTextFromAny(obj.text);
  if (typeof obj.content === 'string') return obj.content;
  if (obj.content) return extractTextFromAny(obj.content);
  if (typeof obj.value === 'string') return obj.value;
  if (obj.value) return extractTextFromAny(obj.value);
  if (typeof obj.output_text === 'string') return obj.output_text;
  if (obj.output_text) return extractTextFromAny(obj.output_text);
  if (typeof obj.input_text === 'string') return obj.input_text;
  if (obj.input_text) return extractTextFromAny(obj.input_text);
  if (Array.isArray(obj.parts)) return extractTextFromAny(obj.parts);
  if (Array.isArray(obj.content)) return extractTextFromAny(obj.content);
  if (typeof obj.reasoning === 'string') return obj.reasoning;
  if (typeof obj.thinking === 'string') return obj.thinking;
  if (typeof obj.thought === 'string') return obj.thought;
  if (obj.reasoning) return extractTextFromAny(obj.reasoning);
  if (obj.thinking) return extractTextFromAny(obj.thinking);
  if (obj.thought) return extractTextFromAny(obj.thought);
  return '';
}

export function splitReasoningFromContent(
  content: string,
  templates: ReasoningTemplate[] = DEFAULT_TEMPLATES
): { content: string; reasoning: string | null } {
  if (!content) {
    return { content: '', reasoning: null };
  }

  let working = content;
  const reasoningChunks: string[] = [];
  let finalAnswer: string | null = null;

  for (const template of templates) {
    const prefix = escapeRegExp(template.prefix);
    const suffix = escapeRegExp(template.suffix);
    const regex = new RegExp(`${prefix}([\\s\\S]*?)${suffix}`, 'gi');

    working = working.replace(regex, (_match, inner: string) => {
      const trimmed = (inner || '').trim();
      if (!trimmed) return '';
      if (template.name === 'final') {
        finalAnswer = trimmed;
      } else {
        reasoningChunks.push(trimmed);
      }
      return '';
    });
  }

  let markerMatch: { index: number; value: string } | null = null;
  for (const pattern of FINAL_MARKER_PATTERNS) {
    const matches = Array.from(working.matchAll(toGlobalRegex(pattern)));
    if (matches.length === 0) continue;
    const last = matches[matches.length - 1];
    if (!last || last.index === undefined || !last[1]) continue;
    const candidateIndex = last.index;
    if (!markerMatch || candidateIndex > markerMatch.index) {
      markerMatch = { index: candidateIndex, value: last[1] };
    }
  }

  if (markerMatch) {
    const before = working.slice(0, markerMatch.index).trim();
    if (before) reasoningChunks.push(before);
    const candidate = markerMatch.value.trim();
    if (candidate) {
      finalAnswer = candidate;
    }
  }

  let cleaned = normalizeWhitespace(working);
  if (finalAnswer) {
    cleaned = normalizeWhitespace(finalAnswer);
  }

  return {
    content: cleaned,
    reasoning: mergeReasoning(...reasoningChunks),
  };
}

export function extractReasoningFromMessage(message: unknown): string | null {
  const msg = asRecord(message);
  if (!msg) return null;

  const chunks: Array<string | null> = [];
  chunks.push(extractReasoningValue(msg.reasoning));
  chunks.push(extractReasoningValue(msg.reasoning_content));
  chunks.push(extractReasoningValue(msg.thinking));
  chunks.push(extractReasoningValue(msg.thought));
  chunks.push(extractReasoningValue(msg.thoughts));

  const details = msg.reasoning_details;
  if (Array.isArray(details)) {
    for (const detail of details) {
      const detailText = extractReasoningValue(detail, { allowUntypedText: true });
      if (detailText) {
        chunks.push(detailText);
      }
    }
  }

  const merged = mergeReasoning(...chunks);
  return merged ? normalizeWhitespace(merged) : null;
}

export function extractFinalAnswerFromReasoning(reasoning: string): string | null {
  const trimmed = (reasoning || '').trim();
  if (!trimmed) return null;

  let candidate: string | null = null;
  for (const pattern of FINAL_MARKER_PATTERNS) {
    const matches = Array.from(trimmed.matchAll(toGlobalRegex(pattern)));
    if (matches.length > 0) {
      const last = matches[matches.length - 1];
      if (last && last[1]) {
        candidate = last[1].trim();
        break;
      }
    }
  }

  if (!candidate) {
    for (const pattern of QUOTED_FINAL_PATTERNS) {
      const matches = Array.from(trimmed.matchAll(toGlobalRegex(pattern)));
      if (matches.length === 0) continue;
      const last = matches[matches.length - 1];
      if (last && last[1]) {
        candidate = last[1].trim();
        break;
      }
    }
  }

  if (!candidate) {
    for (const pattern of UNQUOTED_FINAL_PATTERNS) {
      const matches = Array.from(trimmed.matchAll(toGlobalRegex(pattern)));
      if (matches.length === 0) continue;
      const last = matches[matches.length - 1];
      if (last && last[1]) {
        candidate = last[1].trim();
        break;
      }
    }
  }

  if (!candidate) return null;

  candidate = candidate.replace(/^["'`]+/, '').replace(/["'`]+$/, '');
  candidate = normalizeWhitespace(candidate);

  if (candidate.length === 0) return null;
  if (candidate.length > 800) return null;

  return candidate;
}
