import { describe, it, expect } from 'vitest';
import { normalizeChatPolicy, parseStoredChatPolicy, serializeChatPolicy } from '../chat-policy';
import { DEFAULT_POLICY } from '../types';

describe('normalizeChatPolicy', () => {
  it('returns defaults when called with no arguments', () => {
    const result = normalizeChatPolicy();
    expect(result.mode).toBe(DEFAULT_POLICY.mode);
    expect(result.temperature).toBe(DEFAULT_POLICY.temperature);
    expect(result.roundLimit).toBe(DEFAULT_POLICY.roundLimit);
    expect(result.responseLengthMode).toBe('global');
  });

  it('returns defaults for null input', () => {
    const result = normalizeChatPolicy(null);
    expect(result.mode).toBe(DEFAULT_POLICY.mode);
  });

  it('preserves provided values', () => {
    const result = normalizeChatPolicy({
      mode: 'council',
      temperature: 1.2,
      roundLimit: 5,
    });
    expect(result.mode).toBe('council');
    expect(result.temperature).toBe(1.2);
    expect(result.roundLimit).toBe(5);
  });

  it('merges partial councilSettings with defaults', () => {
    const result = normalizeChatPolicy({
      councilSettings: { enabled: true, chairmanModelId: 'gpt-4' },
    });
    expect(result.councilSettings?.enabled).toBe(true);
    expect(result.councilSettings?.chairmanModelId).toBe('gpt-4');
  });

  it('provides default autoContinue settings', () => {
    const result = normalizeChatPolicy({});
    expect(result.autoContinue).toBeDefined();
    expect(result.autoContinue?.enabled).toBe(false);
    expect(result.autoContinue?.delaySeconds).toBe(5);
  });
});

describe('parseStoredChatPolicy', () => {
  it('returns null for null input', () => {
    expect(parseStoredChatPolicy(null)).toBeNull();
  });

  it('returns null for undefined input', () => {
    expect(parseStoredChatPolicy(undefined)).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(parseStoredChatPolicy('')).toBeNull();
  });

  it('returns null for invalid JSON', () => {
    expect(parseStoredChatPolicy('not json{')).toBeNull();
  });

  it('returns null for non-object JSON', () => {
    expect(parseStoredChatPolicy('"just a string"')).toBeNull();
  });

  it('parses valid JSON into a normalized policy', () => {
    const json = JSON.stringify({ mode: 'council', temperature: 0.5 });
    const result = parseStoredChatPolicy(json);
    expect(result).not.toBeNull();
    expect(result!.mode).toBe('council');
    expect(result!.temperature).toBe(0.5);
    // Should have defaults for unspecified fields
    expect(result!.roundLimit).toBe(DEFAULT_POLICY.roundLimit);
  });
});

describe('serializeChatPolicy', () => {
  it('returns null for null input', () => {
    expect(serializeChatPolicy(null)).toBeNull();
  });

  it('returns null for undefined input', () => {
    expect(serializeChatPolicy(undefined)).toBeNull();
  });

  it('round-trips correctly', () => {
    const original = { mode: 'redTeam' as const, temperature: 1.0 };
    const serialized = serializeChatPolicy(original);
    expect(serialized).not.toBeNull();
    const parsed = parseStoredChatPolicy(serialized);
    expect(parsed).not.toBeNull();
    expect(parsed!.mode).toBe('redTeam');
    expect(parsed!.temperature).toBe(1.0);
  });

  it('serializes a full policy to valid JSON', () => {
    const serialized = serializeChatPolicy(DEFAULT_POLICY);
    expect(serialized).not.toBeNull();
    const reparsed = JSON.parse(serialized!);
    expect(reparsed.mode).toBe('nRoundsThenPause');
  });
});
