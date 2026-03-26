import { describe, it, expect } from 'vitest';
import {
  clampResponseLength,
  resolveResponseLengthLevel,
  buildResponseLengthPreferenceInstruction,
} from '../response-length';

describe('clampResponseLength', () => {
  it('returns value when in range', () => {
    expect(clampResponseLength(3)).toBe(3);
  });

  it('clamps below minimum to 1', () => {
    expect(clampResponseLength(0)).toBe(1);
    expect(clampResponseLength(-5)).toBe(1);
  });

  it('clamps above maximum to 5', () => {
    expect(clampResponseLength(6)).toBe(5);
    expect(clampResponseLength(100)).toBe(5);
  });

  it('rounds fractional values', () => {
    expect(clampResponseLength(2.7)).toBe(3);
    expect(clampResponseLength(1.4)).toBe(1);
  });

  it('returns fallback (3) for undefined', () => {
    expect(clampResponseLength(undefined)).toBe(3);
  });
});

describe('resolveResponseLengthLevel', () => {
  it('returns global level in default/global mode', () => {
    const level = resolveResponseLengthLevel({ globalLevel: 4, mode: 'global' });
    expect(level).toBe(4);
  });

  it('returns perAgent level when mode is perAgent', () => {
    const level = resolveResponseLengthLevel({
      globalLevel: 2,
      mode: 'perAgent',
      perAgentLevel: 5,
    });
    expect(level).toBe(5);
  });

  it('falls back to global level in perAgent mode when perAgentLevel is undefined', () => {
    const level = resolveResponseLengthLevel({
      globalLevel: 4,
      mode: 'perAgent',
    });
    expect(level).toBe(4);
  });

  it('returns clamped fallback when no options provided', () => {
    const level = resolveResponseLengthLevel({});
    expect(level).toBe(3); // default fallback
  });
});

describe('buildResponseLengthPreferenceInstruction', () => {
  it('includes "Very short" for level 1', () => {
    const instruction = buildResponseLengthPreferenceInstruction(1);
    expect(instruction).toContain('Very short');
  });

  it('includes "Short" for level 2', () => {
    const instruction = buildResponseLengthPreferenceInstruction(2);
    expect(instruction).toContain('Short');
  });

  it('includes "Medium" for level 3', () => {
    const instruction = buildResponseLengthPreferenceInstruction(3);
    expect(instruction).toContain('Medium');
  });

  it('includes "Long" for level 4', () => {
    const instruction = buildResponseLengthPreferenceInstruction(4);
    expect(instruction).toContain('Long');
  });

  it('includes "Very long" for level 5', () => {
    const instruction = buildResponseLengthPreferenceInstruction(5);
    expect(instruction).toContain('Very long');
  });

  it('includes target range text', () => {
    const instruction = buildResponseLengthPreferenceInstruction(3);
    expect(instruction).toContain('Target length');
  });
});
