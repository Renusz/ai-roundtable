import { describe, it, expect, vi } from 'vitest';
import { sleep, asRecord } from '../shared-utils';

describe('sleep', () => {
  it('resolves after the specified delay', async () => {
    vi.useFakeTimers();
    const promise = sleep(1000);
    vi.advanceTimersByTime(1000);
    await expect(promise).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  it('returns a promise', () => {
    vi.useFakeTimers();
    const result = sleep(100);
    expect(result).toBeInstanceOf(Promise);
    vi.advanceTimersByTime(100);
    vi.useRealTimers();
  });
});

describe('asRecord', () => {
  it('returns the object for a plain object', () => {
    const obj = { a: 1, b: 'two' };
    expect(asRecord(obj)).toBe(obj);
  });

  it('returns null for null', () => {
    expect(asRecord(null)).toBeNull();
  });

  it('returns null for undefined', () => {
    expect(asRecord(undefined)).toBeNull();
  });

  it('returns null for a string', () => {
    expect(asRecord('hello')).toBeNull();
  });

  it('returns null for a number', () => {
    expect(asRecord(42)).toBeNull();
  });

  it('returns the array as a record for an array (since arrays are objects)', () => {
    const arr = [1, 2, 3];
    const result = asRecord(arr);
    expect(result).not.toBeNull();
    // Arrays are objects, so asRecord returns them
    expect(result).toBe(arr);
  });

  it('returns null for boolean false', () => {
    expect(asRecord(false)).toBeNull();
  });
});
