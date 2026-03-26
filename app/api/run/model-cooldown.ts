// Model cooldown and invalid model cache management

import { createApiError, type ApiError } from '@/lib/api-utils';

// Cooldown constants
export const COOLDOWN_PER_MIN_MS = 60 * 1000;
export const COOLDOWN_PER_DAY_MS = 15 * 60 * 1000;
export const COOLDOWN_RATE_LIMIT_MS = 30 * 1000;
export const COOLDOWN_PAYMENT_MS = 5 * 60 * 1000;
export const INVALID_MODEL_TTL_MS = 30 * 60 * 1000;
export const MODEL_UNAVAILABLE_MESSAGE = 'Model unavailable - pick a different one.';

// State maps
export const modelCooldowns = new Map<string, number>();
export const invalidModelCache = new Map<string, { expiresAt: number; reason: string }>();

export function getInvalidModelEntry(modelId: string): { expiresAt: number; reason: string } | null {
  const entry = invalidModelCache.get(modelId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    invalidModelCache.delete(modelId);
    return null;
  }
  return entry;
}

export function markModelInvalid(modelId: string, reason: string) {
  invalidModelCache.set(modelId, {
    expiresAt: Date.now() + INVALID_MODEL_TTL_MS,
    reason,
  });
}

export function getCooldownRemainingMs(modelId: string): number {
  const until = modelCooldowns.get(modelId) ?? 0;
  return Math.max(0, until - Date.now());
}

export function getCooldownDurationMs(error: unknown): number {
  const apiError = error as ApiError;
  const raw = apiError?.message || String(error);
  const lowered = raw.toLowerCase();
  if (raw.includes("free-models-per-day")) return COOLDOWN_PER_DAY_MS;
  if (raw.includes("free-models-per-min")) return COOLDOWN_PER_MIN_MS;
  if (apiError?.status === 402 || lowered.includes("payment required") || lowered.includes("insufficient credits")) {
    return COOLDOWN_PAYMENT_MS;
  }
  if (apiError?.status === 429 || raw.includes("(429)") || lowered.includes("rate limit")) {
    return COOLDOWN_RATE_LIMIT_MS;
  }
  return 0;
}

export function applyCooldownForError(modelId: string, error: unknown) {
  const duration = getCooldownDurationMs(error);
  if (duration <= 0) return;
  const until = Date.now() + duration;
  const current = modelCooldowns.get(modelId) ?? 0;
  if (until > current) {
    modelCooldowns.set(modelId, until);
  }
}

export function assertNotCooling(modelId: string) {
  const remaining = getCooldownRemainingMs(modelId);
  if (remaining > 0) {
    throw createApiError(
      `OpenRouter cooldown active for ${modelId}. Try again in ${Math.ceil(remaining / 1000)}s.`,
      429
    );
  }
}

export function isModelUnavailableError(error: unknown): boolean {
  const apiError = error as ApiError;
  const raw = apiError?.message || String(error);
  const lowered = raw.toLowerCase();
  if (apiError?.status !== 404 && !raw.includes('(404)')) return false;
  if (lowered.includes('data policy')) return false;
  return (
    lowered.includes('model/variant') ||
    lowered.includes('no endpoints found') ||
    lowered.includes('model not found') ||
    lowered.includes('not available')
  );
}
