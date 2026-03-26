const SPEND_STORAGE_KEY = 'openrouter_daily_spend_v1';
const LIMIT_STORAGE_KEY = 'openrouter_daily_spend_limit_v1';

type StoredSpend = {
  date: string;
  total: number;
};

function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function readSpend(): StoredSpend {
  if (typeof localStorage === 'undefined') {
    return { date: getUtcDateKey(), total: 0 };
  }

  const raw = localStorage.getItem(SPEND_STORAGE_KEY);
  if (!raw) {
    return { date: getUtcDateKey(), total: 0 };
  }

  try {
    const parsed = JSON.parse(raw) as StoredSpend;
    if (!parsed || typeof parsed.date !== 'string' || typeof parsed.total !== 'number') {
      return { date: getUtcDateKey(), total: 0 };
    }
    return parsed;
  } catch {
    return { date: getUtcDateKey(), total: 0 };
  }
}

function writeSpend(entry: StoredSpend) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(SPEND_STORAGE_KEY, JSON.stringify(entry));
}

export function getDailySpend(): number {
  const today = getUtcDateKey();
  const stored = readSpend();
  if (stored.date !== today) {
    const reset = { date: today, total: 0 };
    writeSpend(reset);
    return 0;
  }
  return Math.max(0, stored.total);
}

export function addDailySpend(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    return getDailySpend();
  }
  const today = getUtcDateKey();
  const stored = readSpend();
  const next: StoredSpend = stored.date === today
    ? { date: today, total: Math.max(0, stored.total + amount) }
    : { date: today, total: Math.max(0, amount) };
  writeSpend(next);
  return next.total;
}

export function getDailySpendLimit(): number | null {
  if (typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(LIMIT_STORAGE_KEY);
  if (!raw) return null;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function setDailySpendLimit(limit: number | null) {
  if (typeof localStorage === 'undefined') return;
  if (limit === null || !Number.isFinite(limit) || limit <= 0) {
    localStorage.removeItem(LIMIT_STORAGE_KEY);
    return;
  }
  localStorage.setItem(LIMIT_STORAGE_KEY, limit.toFixed(2));
}
