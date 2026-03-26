// SSE stream utilities for the run endpoint

import type { ApiError } from '@/lib/api-utils';

// Encode and enqueue an SSE event
export function sendSSE(controller: ReadableStreamDefaultController, event: string, data: unknown) {
  const encoder = new TextEncoder();
  try {
    controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  } catch (error) {
    const err = error as { code?: string; message?: string };
    const message = (err?.message || '').toLowerCase();
    const isClosedController =
      err?.code === 'ERR_INVALID_STATE' ||
      message.includes('controller is already closed') ||
      message.includes('invalid state');
    if (!isClosedController) {
      throw error;
    }
  }
}

// Close the SSE stream
export function closeSSE(controller: ReadableStreamDefaultController) {
  try {
    controller.close();
  } catch (error) {
    const err = error as { code?: string; message?: string };
    const message = (err?.message || '').toLowerCase();
    const isClosedController =
      err?.code === 'ERR_INVALID_STATE' ||
      message.includes('controller is already closed') ||
      message.includes('invalid state');
    if (!isClosedController) {
      throw error;
    }
  }
}

// Format agent errors for display
export function formatAgentError(error: unknown): string {
  const baseMessage = error instanceof Error ? error.message : 'Unknown error';
  const apiError = error as ApiError;
  const status = typeof apiError?.status === 'number' ? apiError.status : undefined;
  const userMessage = apiError?.userMessage || baseMessage;

  if (status) {
    if (status === 429) {
      return `[Error: OpenRouter rate limit (429): ${userMessage} Free models are shared and may be busy. Try again later or switch models.]`;
    }
    return `[Error: OpenRouter (${status}): ${userMessage}]`;
  }

  return `[Error: ${userMessage}]`;
}

// Sleep utility
export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
