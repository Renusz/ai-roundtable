import { describe, it, expect } from 'vitest';
import { isCodingOnlyModel, isCodingOnlyModelId } from '../model-utils';

describe('isCodingOnlyModel', () => {
  it('returns true for a model with "coder" in the id', () => {
    expect(isCodingOnlyModel({ id: 'deepseek/deepseek-coder', name: '', description: '' })).toBe(true);
  });

  it('returns true for codestral', () => {
    expect(isCodingOnlyModel({ id: 'mistral/codestral-latest', name: '', description: '' })).toBe(true);
  });

  it('returns true for starcoder', () => {
    expect(isCodingOnlyModel({ id: 'bigcode/starcoder2', name: '', description: '' })).toBe(true);
  });

  it('returns true when name contains coding pattern', () => {
    expect(isCodingOnlyModel({ id: 'some/model', name: 'CodeGemma 7B', description: '' })).toBe(true);
  });

  it('returns true when description mentions coder', () => {
    expect(isCodingOnlyModel({ id: 'some/model', name: 'Model', description: 'A coder model' })).toBe(true);
  });

  it('returns false for a general-purpose model', () => {
    expect(isCodingOnlyModel({ id: 'openai/gpt-4', name: 'GPT-4', description: 'General assistant' })).toBe(false);
  });

  it('returns false for a chat model', () => {
    expect(isCodingOnlyModel({ id: 'anthropic/claude-3', name: 'Claude', description: '' })).toBe(false);
  });

  it('is case insensitive', () => {
    expect(isCodingOnlyModel({ id: 'DEEPSEEK/DEEPSEEK-CODER', name: '', description: '' })).toBe(true);
  });
});

describe('isCodingOnlyModelId', () => {
  it('returns true for coding model id', () => {
    expect(isCodingOnlyModelId('qwen/qwen-coder-32b')).toBe(true);
  });

  it('returns false for non-coding model id', () => {
    expect(isCodingOnlyModelId('openai/gpt-4o')).toBe(false);
  });
});
