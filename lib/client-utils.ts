/**
 * Frontend API Utilities
 * 
 * Client-side utilities for API calls including:
 * - Request cancellation
 * - User-friendly error messages
 * - Debounce protection
 */

// =============================================================================
// ERROR MESSAGES - User-friendly translations
// =============================================================================

export function getUserFriendlyError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    
    // Network errors
    if (message.includes('fetch') || message.includes('network')) {
      return 'Network error. Please check your internet connection.';
    }
    
    // Timeout
    if (message.includes('timeout') || message.includes('408')) {
      return 'Request timed out. The server is taking too long to respond.';
    }
    
    // Rate limiting
    if (message.includes('429') || message.includes('rate limit')) {
      return 'Rate limited. Please wait a moment before trying again.';
    }
    
    // Auth errors
    if (message.includes('401') || message.includes('unauthorized')) {
      return 'API key is invalid or expired. Please check your OpenRouter settings.';
    }
    
    // Payment required
    if (message.includes('402') || message.includes('insufficient')) {
      return 'Insufficient credits. Add funds at openrouter.ai';
    }
    
    // Forbidden
    if (message.includes('403') || message.includes('forbidden')) {
      return 'Access denied. This model may require additional permissions.';
    }
    
    // Not found
    if (message.includes('404')) {
      return 'Resource not found. It may have been removed or renamed.';
    }
    
    // Server errors
    if (message.includes('500') || message.includes('502') || 
        message.includes('503') || message.includes('504')) {
      return 'Server error. Please try again in a moment.';
    }
    
    // Circuit breaker
    if (message.includes('temporarily unavailable')) {
      return 'Service is temporarily unavailable. Please try again in a moment.';
    }
    
    // Return original if no match
    return error.message;
  }
  
  return 'An unexpected error occurred.';
}

// =============================================================================
// REQUEST CANCELLATION
// =============================================================================

/**
 * Creates an AbortController that automatically aborts after a timeout
 */
export function createTimeoutController(timeoutMs: number = 60000): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  
  return {
    controller,
    cleanup: () => clearTimeout(timeoutId),
  };
}

/**
 * Store for active request controllers
 * Allows cancelling requests when navigating away or starting new ones
 */
class RequestRegistry {
  private controllers = new Map<string, AbortController>();
  
  register(key: string): AbortController {
    // Cancel any existing request with this key
    this.cancel(key);
    
    const controller = new AbortController();
    this.controllers.set(key, controller);
    return controller;
  }
  
  cancel(key: string): boolean {
    const controller = this.controllers.get(key);
    if (controller) {
      controller.abort();
      this.controllers.delete(key);
      return true;
    }
    return false;
  }
  
  cancelAll(): void {
    for (const controller of this.controllers.values()) {
      controller.abort();
    }
    this.controllers.clear();
  }
}

export const requestRegistry = new RequestRegistry();

// =============================================================================
// DEBOUNCE
// =============================================================================

/**
 * Creates a debounced version of a function
 */
export function debounce<T extends (...args: unknown[]) => unknown>(
  fn: T,
  delay: number
): (...args: Parameters<T>) => void {
  let timeoutId: NodeJS.Timeout;
  
  return (...args: Parameters<T>) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

/**
 * Creates a throttled version of a function
 */
export function throttle<T extends (...args: unknown[]) => unknown>(
  fn: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle = false;
  
  return (...args: Parameters<T>) => {
    if (!inThrottle) {
      fn(...args);
      inThrottle = true;
      setTimeout(() => { inThrottle = false; }, limit);
    }
  };
}

// =============================================================================
// SSE STREAM HANDLING
// =============================================================================

export interface SSEOptions {
  onEvent: (eventType: string, data: unknown) => void;
  onError?: (error: Error) => void;
  onDone?: () => void;
  signal?: AbortSignal;
}

/**
 * Reads an SSE stream and calls handlers for events
 */
export async function readSSEStream(
  response: Response,
  options: SSEOptions
): Promise<void> {
  if (!response.body) {
    throw new Error('No response body');
  }
  
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  
  try {
    while (true) {
      // Check if aborted
      if (options.signal?.aborted) {
        reader.cancel();
        return;
      }
      
      const { value, done } = await reader.read();
      
      if (done) {
        // Process any remaining buffer
        if (buffer.trim()) {
          processSSEBuffer(buffer, options.onEvent);
        }
        options.onDone?.();
        return;
      }
      
      buffer += decoder.decode(value, { stream: true });
      
      // Split by double newline to get complete SSE events
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';
      
      for (const eventBlock of events) {
        if (eventBlock.trim()) {
          processSSEBuffer(eventBlock, options.onEvent);
        }
      }
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      // Request was cancelled, not an error
      return;
    }
    options.onError?.(error as Error);
    throw error;
  }
}

function processSSEBuffer(
  eventBlock: string,
  onEvent: (eventType: string, data: unknown) => void
): void {
  const lines = eventBlock.split('\n');
  let eventType = '';
  let dataStr = '';
  
  for (const line of lines) {
    if (line.startsWith('event: ')) {
      eventType = line.slice(7).trim();
    } else if (line.startsWith('data: ')) {
      dataStr = line.slice(6);
    }
  }
  
  if (eventType && dataStr) {
    try {
      const data = JSON.parse(dataStr);
      onEvent(eventType, data);
    } catch (e) {
      console.error('Error parsing SSE data:', e, 'Data:', dataStr);
    }
  }
}
