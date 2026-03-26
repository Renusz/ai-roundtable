import type { ResponseLengthMode } from './types';

export const RESPONSE_LENGTH_FALLBACK = 3;

const RESPONSE_LENGTH_PRESETS: Record<number, { label: string; target: string }> = {
  1: { label: 'Very short', target: '1-2 sentences (~30-60 words)' },
  2: { label: 'Short', target: '3-5 sentences (~80-150 words)' },
  3: { label: 'Medium', target: '2-4 short paragraphs (~200-400 words)' },
  4: { label: 'Long', target: '4-7 paragraphs (~500-900 words)' },
  5: { label: 'Very long', target: '7-12 paragraphs (~900-1500 words)' },
};

export function clampResponseLength(value?: number): number {
  const raw = typeof value === 'number' ? value : RESPONSE_LENGTH_FALLBACK;
  return Math.min(5, Math.max(1, Math.round(raw)));
}

export function resolveResponseLengthLevel(options: {
  globalLevel?: number;
  mode?: ResponseLengthMode;
  perAgentLevel?: number;
}): number {
  const globalLevel = clampResponseLength(options.globalLevel);
  if (options.mode === 'perAgent') {
    return clampResponseLength(options.perAgentLevel ?? globalLevel);
  }
  return globalLevel;
}

export function getResponseLengthPreset(level?: number): { label: string; target: string } {
  const normalized = clampResponseLength(level);
  return RESPONSE_LENGTH_PRESETS[normalized] ?? RESPONSE_LENGTH_PRESETS[RESPONSE_LENGTH_FALLBACK];
}

export function buildResponseLengthPreferenceInstruction(level?: number): string {
  const preset = getResponseLengthPreset(level);
  return (
    `Response length preference: ${preset.label}. ` +
    `Target length: ${preset.target}. ` +
    `Stay within this target range; if you need more, summarize. ` +
    `Follow any stricter system length/format instructions or the user's explicit length request.`
  );
}

export function buildWebUIMessageLengthHint(level?: number): string {
  const normalized = clampResponseLength(level);
  if (normalized === 3) {
    // "Normal" should not inject any explicit length guidance.
    return '';
  }
  if (normalized <= 1) {
    return 'Response length: Extra short. Keep it to 1-2 concise sentences.';
  }
  if (normalized === 2) {
    return 'Response length: Short. Keep it brief (about 3-5 sentences).';
  }
  return 'Response length: Long. Provide a detailed and thorough answer.';
}
