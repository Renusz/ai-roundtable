import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getDailySpend, addDailySpend, getDailySpendLimit, setDailySpendLimit } from '../spend-cap';

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key),
});

beforeEach(() => {
  storage.clear();
});

describe('getDailySpend / addDailySpend', () => {
  it('returns 0 when nothing has been spent', () => {
    expect(getDailySpend()).toBe(0);
  });

  it('accumulates spend amounts', () => {
    addDailySpend(0.05);
    addDailySpend(0.10);
    const total = getDailySpend();
    expect(total).toBeCloseTo(0.15, 5);
  });

  it('ignores non-positive amounts', () => {
    addDailySpend(0.10);
    addDailySpend(0);
    addDailySpend(-5);
    expect(getDailySpend()).toBeCloseTo(0.10, 5);
  });

  it('ignores NaN and Infinity', () => {
    addDailySpend(0.10);
    addDailySpend(NaN);
    addDailySpend(Infinity);
    expect(getDailySpend()).toBeCloseTo(0.10, 5);
  });

  it('resets spend on a new date', () => {
    addDailySpend(1.00);
    // Simulate a date change by writing a stale date entry
    storage.set('openrouter_daily_spend_v1', JSON.stringify({ date: '2020-01-01', total: 5.0 }));
    expect(getDailySpend()).toBe(0);
  });
});

describe('getDailySpendLimit / setDailySpendLimit', () => {
  it('returns null when no limit is set', () => {
    expect(getDailySpendLimit()).toBeNull();
  });

  it('stores and retrieves a limit', () => {
    setDailySpendLimit(10.0);
    expect(getDailySpendLimit()).toBeCloseTo(10.0, 2);
  });

  it('clears limit when set to null', () => {
    setDailySpendLimit(5.0);
    setDailySpendLimit(null);
    expect(getDailySpendLimit()).toBeNull();
  });

  it('clears limit when set to 0 or negative', () => {
    setDailySpendLimit(5.0);
    setDailySpendLimit(0);
    expect(getDailySpendLimit()).toBeNull();

    setDailySpendLimit(5.0);
    setDailySpendLimit(-1);
    expect(getDailySpendLimit()).toBeNull();
  });
});
