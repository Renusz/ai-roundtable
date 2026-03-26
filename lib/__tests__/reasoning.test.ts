import { describe, it, expect } from 'vitest';
import { splitReasoningFromContent, extractTextFromAny, mergeReasoning } from '../reasoning';

describe('splitReasoningFromContent', () => {
  it('extracts reasoning from think tags', () => {
    const input = '<think>my reasoning here</think>The actual answer.';
    const result = splitReasoningFromContent(input);
    expect(result.reasoning).toBe('my reasoning here');
    expect(result.content).toBe('The actual answer.');
  });

  it('handles content without reasoning tags', () => {
    const input = 'Just a plain answer with no tags.';
    const result = splitReasoningFromContent(input);
    expect(result.reasoning).toBeNull();
    expect(result.content).toBe('Just a plain answer with no tags.');
  });

  it('handles empty string', () => {
    const result = splitReasoningFromContent('');
    expect(result.content).toBe('');
    expect(result.reasoning).toBeNull();
  });

  it('handles multiple reasoning tags', () => {
    const input = '<think>first thought</think>Middle text.<reasoning>second thought</reasoning>End.';
    const result = splitReasoningFromContent(input);
    expect(result.reasoning).toContain('first thought');
    expect(result.reasoning).toContain('second thought');
  });

  it('extracts final answer from <final> tags', () => {
    const input = '<think>reasoning here</think>Some text.<final>The final answer.</final>';
    const result = splitReasoningFromContent(input);
    expect(result.content).toBe('The final answer.');
    expect(result.reasoning).toContain('reasoning here');
  });

  it('handles "final answer:" marker pattern', () => {
    const input = 'Let me think about this carefully.\nFinal answer: The result is 42.';
    const result = splitReasoningFromContent(input);
    expect(result.content).toBe('The result is 42.');
  });
});

describe('extractTextFromAny', () => {
  it('returns string input as-is', () => {
    expect(extractTextFromAny('hello')).toBe('hello');
  });

  it('returns empty string for null', () => {
    expect(extractTextFromAny(null)).toBe('');
  });

  it('returns empty string for undefined', () => {
    expect(extractTextFromAny(undefined)).toBe('');
  });

  it('extracts text from object with text property', () => {
    expect(extractTextFromAny({ text: 'found it' })).toBe('found it');
  });

  it('extracts text from object with content property', () => {
    expect(extractTextFromAny({ content: 'content here' })).toBe('content here');
  });

  it('extracts text from nested structure', () => {
    expect(extractTextFromAny({ text: { content: 'deep value' } })).toBe('deep value');
  });

  it('handles array input by joining', () => {
    expect(extractTextFromAny(['hello', ' ', 'world'])).toBe('hello world');
  });

  it('extracts from object with value property', () => {
    expect(extractTextFromAny({ value: 'val' })).toBe('val');
  });

  it('extracts from object with output_text property', () => {
    expect(extractTextFromAny({ output_text: 'output' })).toBe('output');
  });

  it('returns empty string for empty object', () => {
    expect(extractTextFromAny({})).toBe('');
  });
});

describe('mergeReasoning', () => {
  it('merges two non-empty chunks', () => {
    const result = mergeReasoning('chunk one', 'chunk two');
    expect(result).toBe('chunk one\n\nchunk two');
  });

  it('returns null for all empty/null chunks', () => {
    expect(mergeReasoning('', null, undefined, '   ')).toBeNull();
  });

  it('skips empty chunks and merges non-empty', () => {
    const result = mergeReasoning('', 'only this', null);
    expect(result).toBe('only this');
  });

  it('returns null when called with no arguments', () => {
    expect(mergeReasoning()).toBeNull();
  });
});
