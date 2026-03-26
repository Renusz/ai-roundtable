import { describe, it, expect } from 'vitest';
import { getAiLogoPath } from '../logo-resolver';

describe('getAiLogoPath', () => {
  it('returns logo path for openai models', () => {
    expect(getAiLogoPath('openai/gpt-4')).toBe('/ai-logos/chatgpt-icon.png');
  });

  it('returns logo path for anthropic models', () => {
    expect(getAiLogoPath('anthropic/claude-3')).toBe('/ai-logos/claude-ai-icon.png');
  });

  it('returns logo path for google/gemini models', () => {
    expect(getAiLogoPath('google/gemini-pro')).toBe('/ai-logos/google-gemini-icon.png');
  });

  it('returns logo path for deepseek models', () => {
    expect(getAiLogoPath('deepseek/deepseek-chat')).toBe('/ai-logos/deepseek-logo-icon.png');
  });

  it('returns logo path for meta/llama models', () => {
    expect(getAiLogoPath('meta-llama/llama-3')).toBe('/ai-logos/MetaIcon.png');
  });

  it('returns logo path for perplexity models', () => {
    expect(getAiLogoPath('perplexity/sonar')).toBe('/ai-logos/perplexity-ai-icon.webp');
  });

  it('returns logo path for qwen models', () => {
    expect(getAiLogoPath('qwen/qwen-2')).toBe('/ai-logos/Qwen-Icon.png');
  });

  it('returns logo path for nvidia models', () => {
    expect(getAiLogoPath('nvidia/nemotron-70b')).toBe('/ai-logos/Nvidia-Icon.png');
  });

  it('returns null for unknown provider', () => {
    expect(getAiLogoPath('unknown/model-xyz')).toBeNull();
  });

  it('is case insensitive', () => {
    expect(getAiLogoPath('OpenAI/GPT-4')).toBe('/ai-logos/chatgpt-icon.png');
    expect(getAiLogoPath('ANTHROPIC/CLAUDE-3')).toBe('/ai-logos/claude-ai-icon.png');
  });

  it('matches x-ai/grok models', () => {
    expect(getAiLogoPath('x-ai/grok-beta')).toBe('/ai-logos/grok-icon.png');
  });
});
