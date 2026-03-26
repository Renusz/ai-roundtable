/**
 * Network Interceptor Types
 * 
 * These types define the network interception approach for capturing
 * API responses from AI provider websites.
 */

export interface ProviderConfig {
  id: string;
  name: string;
  url: string;
  // URL patterns to intercept (regex)
  apiPatterns: RegExp[];
  // Whether this provider uses SSE streaming
  usesSSE: boolean;
  // Whether this provider uses WebSockets
  usesWebSocket: boolean;
  // Function to extract message content from response
  extractContent: (data: unknown) => string | null;
  // Function to detect if streaming is complete
  isComplete: (data: unknown) => boolean;
}

export interface InterceptedMessage {
  provider: string;
  content: string;
  isComplete: boolean;
  timestamp: number;
}

export interface InterceptorState {
  isActive: boolean;
  currentConversationId: string | null;
  pendingMessages: Map<string, InterceptedMessage>;
}

// Response from the interceptor
export interface InterceptorResponse {
  provider: string;
  content: string;
  success: boolean;
  error?: string;
}
