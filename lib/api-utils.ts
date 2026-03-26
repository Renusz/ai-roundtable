/**
 * API Utilities - Production-ready fetch patterns
 * 
 * Implements:
 * - Timeouts (connect + response)
 * - Retry with exponential backoff + jitter
 * - Respect Retry-After headers
 * - Request correlation IDs
 * - Error classification
 * - Circuit breaker pattern
 */

// =============================================================================
// CONFIGURATION
// =============================================================================

export const API_CONFIG = {
  // Timeouts
  CONNECT_TIMEOUT_MS: 5000,      // 5 seconds to establish connection
  RESPONSE_TIMEOUT_MS: 60000,   // 60 seconds for AI responses (can be slow)
  
  // Retry settings
  MAX_RETRIES: 3,
  BASE_DELAY_MS: 1000,          // Start with 1 second
  MAX_DELAY_MS: 30000,          // Cap at 30 seconds
  JITTER_FACTOR: 0.3,           // Add up to 30% random jitter
  
  // Circuit breaker
  CIRCUIT_FAILURE_THRESHOLD: 5,  // Open circuit after 5 consecutive failures
  CIRCUIT_RESET_MS: 30000,       // Try again after 30 seconds
} as const;

// =============================================================================
// TYPES
// =============================================================================

export interface FetchOptions extends RequestInit {
  timeout?: number;
  retries?: number;
  retryOn?: number[];            // Status codes to retry on
  correlationId?: string;        // For request tracing
  onRetry?: (info: FetchRetryInfo) => void;
}

export interface FetchRetryInfo {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  status?: number;
  correlationId: string;
  reason: 'status' | 'network';
}

export interface ApiError extends Error {
  status?: number;
  code?: string;
  isRetryable: boolean;
  userMessage: string;
  correlationId?: string;
}

// =============================================================================
// CORRELATION ID
// =============================================================================

export function generateCorrelationId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

// =============================================================================
// CIRCUIT BREAKER
// =============================================================================

interface CircuitState {
  failures: number;
  lastFailure: number;
  isOpen: boolean;
}

const circuits = new Map<string, CircuitState>();

function getCircuitKey(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname;
  } catch {
    return url;
  }
}

function checkCircuit(url: string): void {
  const key = getCircuitKey(url);
  const circuit = circuits.get(key);
  
  if (circuit?.isOpen) {
    const elapsed = Date.now() - circuit.lastFailure;
    if (elapsed < API_CONFIG.CIRCUIT_RESET_MS) {
      const error = new Error('Service temporarily unavailable') as ApiError;
      error.isRetryable = false;
      error.userMessage = 'Service is temporarily unavailable. Please try again in a moment.';
      throw error;
    }
    // Reset circuit to try again
    circuit.isOpen = false;
    circuit.failures = 0;
  }
}

function recordSuccess(url: string): void {
  const key = getCircuitKey(url);
  circuits.set(key, { failures: 0, lastFailure: 0, isOpen: false });
}

function recordFailure(url: string): void {
  const key = getCircuitKey(url);
  const circuit = circuits.get(key) || { failures: 0, lastFailure: 0, isOpen: false };
  
  circuit.failures++;
  circuit.lastFailure = Date.now();
  
  if (circuit.failures >= API_CONFIG.CIRCUIT_FAILURE_THRESHOLD) {
    circuit.isOpen = true;
    console.warn(`[Circuit Breaker] Opened for ${key} after ${circuit.failures} failures`);
  }
  
  circuits.set(key, circuit);
}

// =============================================================================
// RETRYABLE STATUS CODES
// =============================================================================

const DEFAULT_RETRYABLE_CODES = [
  408, // Request Timeout
  429, // Too Many Requests
  500, // Internal Server Error
  502, // Bad Gateway
  503, // Service Unavailable
  504, // Gateway Timeout
];

function isRetryableStatus(status: number, retryOn: number[] = DEFAULT_RETRYABLE_CODES): boolean {
  return retryOn.includes(status);
}

// =============================================================================
// ERROR MAPPING - User-friendly messages
// =============================================================================

export function createApiError(
  message: string,
  status?: number,
  correlationId?: string
): ApiError {
  const error = new Error(message) as ApiError;
  error.status = status;
  error.correlationId = correlationId;
  error.isRetryable = status ? isRetryableStatus(status) : false;
  
  // Map to user-friendly messages
  switch (status) {
    case 400:
      error.userMessage = 'Invalid request. Please check your input.';
      error.code = 'BAD_REQUEST';
      break;
    case 401:
      error.userMessage = 'API key is invalid or expired. Please check your OpenRouter settings.';
      error.code = 'UNAUTHORIZED';
      break;
    case 402:
      error.userMessage = 'Insufficient credits. Add funds at openrouter.ai';
      error.code = 'INSUFFICIENT_CREDITS';
      break;
    case 403:
      error.userMessage = 'Access denied. This model may require additional permissions.';
      error.code = 'FORBIDDEN';
      break;
    case 404:
      error.userMessage = 'Model not found. It may have been removed or renamed.';
      error.code = 'NOT_FOUND';
      break;
    case 408:
      error.userMessage = 'Request timed out. The server is taking too long to respond.';
      error.code = 'TIMEOUT';
      break;
    case 429:
      error.userMessage = 'Rate limited. Please wait a moment before trying again.';
      error.code = 'RATE_LIMITED';
      break;
    case 500:
    case 502:
    case 503:
    case 504:
      error.userMessage = 'Server error. Please try again in a moment.';
      error.code = 'SERVER_ERROR';
      break;
    default:
      error.userMessage = message || 'An unexpected error occurred.';
      error.code = 'UNKNOWN';
  }
  
  return error;
}

// =============================================================================
// EXPONENTIAL BACKOFF WITH JITTER
// =============================================================================

function calculateBackoff(attempt: number, retryAfter?: number): number {
  // If server specified Retry-After, use it
  if (retryAfter) {
    return Math.min(retryAfter * 1000, API_CONFIG.MAX_DELAY_MS);
  }
  
  // Exponential backoff: 1s, 2s, 4s, 8s...
  const exponentialDelay = API_CONFIG.BASE_DELAY_MS * Math.pow(2, attempt);
  
  // Add jitter to prevent thundering herd
  const jitter = exponentialDelay * API_CONFIG.JITTER_FACTOR * Math.random();
  
  return Math.min(exponentialDelay + jitter, API_CONFIG.MAX_DELAY_MS);
}

function parseRetryAfter(headers: Headers): number | undefined {
  const retryAfter = headers.get('Retry-After');
  if (!retryAfter) return undefined;
  
  // Could be seconds or HTTP-date
  const seconds = parseInt(retryAfter, 10);
  if (!isNaN(seconds)) return seconds;
  
  // Try parsing as date
  const date = Date.parse(retryAfter);
  if (!isNaN(date)) {
    return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  }
  
  return undefined;
}

// =============================================================================
// FETCH WITH TIMEOUT
// =============================================================================

export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeout: number = API_CONFIG.RESPONSE_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return response;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw createApiError('Request timed out', 408);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

// =============================================================================
// FETCH WITH RETRY - Main utility
// =============================================================================

export async function fetchWithRetry(
  url: string,
  options: FetchOptions = {}
): Promise<Response> {
  const {
    timeout = API_CONFIG.RESPONSE_TIMEOUT_MS,
    retries = API_CONFIG.MAX_RETRIES,
    retryOn = DEFAULT_RETRYABLE_CODES,
    correlationId = generateCorrelationId(),
    onRetry,
    ...fetchOptions
  } = options;
  
  // Check circuit breaker
  checkCircuit(url);
  
  // Add correlation ID to headers
  const headers = new Headers(fetchOptions.headers);
  headers.set('X-Correlation-ID', correlationId);
  
  let lastError: Error | null = null;
  
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetchWithTimeout(
        url,
        { ...fetchOptions, headers },
        timeout
      );
      
      // Success - record and return
      if (response.ok) {
        recordSuccess(url);
        return response;
      }
      
      // Check if we should retry
      if (!isRetryableStatus(response.status, retryOn) || attempt === retries) {
        recordFailure(url);
        const errorText = await response.text().catch(() => response.statusText);
        throw createApiError(errorText, response.status, correlationId);
      }
      
      // Calculate backoff
      const retryAfter = parseRetryAfter(response.headers);
      const delay = calculateBackoff(attempt, retryAfter);
      onRetry?.({
        attempt: attempt + 1,
        maxRetries: retries,
        delayMs: delay,
        status: response.status,
        correlationId,
        reason: 'status',
      });
      
      console.warn(
        `[Retry] Attempt ${attempt + 1}/${retries + 1} for ${url} ` +
        `(status: ${response.status}, retry in ${delay}ms) [${correlationId}]`
      );
      
      await new Promise(resolve => setTimeout(resolve, delay));
      
    } catch (error) {
      lastError = error as Error;
      
      // Network errors are retryable
      if (error instanceof TypeError && error.message.includes('fetch')) {
        if (attempt < retries) {
          const delay = calculateBackoff(attempt);
          onRetry?.({
            attempt: attempt + 1,
            maxRetries: retries,
            delayMs: delay,
            correlationId,
            reason: 'network',
          });
          console.warn(
            `[Retry] Network error, attempt ${attempt + 1}/${retries + 1}, ` +
            `retry in ${delay}ms [${correlationId}]`
          );
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
      }
      
      // Non-retryable error or max retries reached
      recordFailure(url);
      throw error;
    }
  }
  
  recordFailure(url);
  throw lastError || createApiError('Max retries exceeded', undefined, correlationId);
}

// =============================================================================
// LOGGING UTILITIES - Secret redaction
// =============================================================================

const SENSITIVE_HEADERS = ['authorization', 'x-api-key', 'cookie', 'set-cookie'];
const SECRET_PATTERN = /sk-or-[a-zA-Z0-9-]+/g;

export function redactSecrets(text: string): string {
  return text.replace(SECRET_PATTERN, '[REDACTED]');
}

export function safeLogHeaders(headers: Headers | Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  const entries = headers instanceof Headers 
    ? Array.from(headers.entries()) 
    : Object.entries(headers);
  
  for (const [key, value] of entries) {
    if (SENSITIVE_HEADERS.includes(key.toLowerCase())) {
      safe[key] = '[REDACTED]';
    } else {
      safe[key] = redactSecrets(value);
    }
  }
  
  return safe;
}

// =============================================================================
// REQUEST LOGGER
// =============================================================================

export interface RequestLogEntry {
  correlationId: string;
  method: string;
  url: string;
  status?: number;
  latencyMs: number;
  attempt: number;
  error?: string;
}

export function logRequest(entry: RequestLogEntry): void {
  const level = entry.error ? 'error' : entry.status && entry.status >= 400 ? 'warn' : 'info';
  const message = `[API] ${entry.method} ${entry.url} → ${entry.status || 'ERR'} (${entry.latencyMs}ms) [${entry.correlationId}]`;
  
  if (level === 'error') {
    console.error(message, { error: entry.error });
  } else if (level === 'warn') {
    console.warn(message);
  } else {
    console.log(message);
  }
}
