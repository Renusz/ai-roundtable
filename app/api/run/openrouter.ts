// OpenRouter API call wrapper for the run endpoint

import type { AgentConfig, ChatPolicy } from '@/lib/types';
import {
  fetchWithRetry,
  createApiError,
  generateCorrelationId,
  API_CONFIG,
  type FetchRetryInfo,
} from '@/lib/api-utils';
import {
  extractFinalAnswerFromReasoning,
  extractReasoningFromMessage,
  extractTextFromAny,
  mergeReasoning,
  splitReasoningFromContent,
} from '@/lib/reasoning';
import {
  getInvalidModelEntry,
  markModelInvalid,
  applyCooldownForError,
  assertNotCooling,
  isModelUnavailableError,
  MODEL_UNAVAILABLE_MESSAGE,
} from './model-cooldown';
import { runDebugLog } from './debug';

// OpenRouter API configuration
export const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

// Response type for callOpenRouter
export interface OpenRouterResponse {
  content: string;
  reasoning?: string | null;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCost: number;
  } | null;
}

export type OpenRouterPayload = {
  choices?: Array<{
    message?: unknown;
    text?: unknown;
    reasoning?: unknown;
    reasoning_content?: unknown;
    reasoning_details?: unknown;
    thinking?: unknown;
    thoughts?: unknown;
  }>;
  content?: unknown;
  reasoning?: unknown;
  reasoning_details?: unknown;
};

export type ChatMessageRecord = {
  speakerType: string;
  content: string;
  hidden: boolean;
  roundIndex: number;
  summary?: string | null;
  agent?: { displayName: string } | null;
};

export type ChatAgentRecord = {
  id: string;
  modelId: string;
  displayName: string;
  systemPrompt: string;
  enabled: boolean;
  color: string;
  variant?: string | null;
  pricing?: { prompt: string; completion: string } | null;
  talkativeness?: number | null;
  muted?: boolean | null;
  responseLength?: number | null;
};

export type ChatRecord = {
  id: string;
  messages: ChatMessageRecord[];
  agents: ChatAgentRecord[];
};

// Get pricing for a model - uses passed pricing from frontend (live OpenRouter data)
// Falls back to $0 for :free variants
export function getModelPricing(
  modelId: string,
  passedPricing?: { prompt: string; completion: string }
): { prompt: number; completion: number } | null {
  // Check for :free variant - these cost $0
  if (modelId.includes(':free')) {
    return { prompt: 0, completion: 0 };
  }

  // Use pricing passed from frontend (from live OpenRouter API)
  if (passedPricing) {
    return {
      prompt: parseFloat(passedPricing.prompt) || 0,
      completion: parseFloat(passedPricing.completion) || 0,
    };
  }

  // No pricing available - cost will show as $0
  return null;
}

export function hasFreePricing(pricing?: { prompt: string; completion: string }): boolean {
  if (!pricing) return false;
  const prompt = Number.parseFloat(pricing.prompt);
  const completion = Number.parseFloat(pricing.completion);
  return Number.isFinite(prompt) && Number.isFinite(completion) && prompt === 0 && completion === 0;
}

export function getFullModelId(agentConfig: AgentConfig): string {
  if (agentConfig.variant) {
    return `${agentConfig.modelId}:${agentConfig.variant}`;
  }
  if (agentConfig.modelId.includes(':')) {
    return agentConfig.modelId;
  }
  if (hasFreePricing(agentConfig.pricing)) {
    return `${agentConfig.modelId}:free`;
  }
  return agentConfig.modelId;
}

export function isFreeAgent(agentConfig: AgentConfig): boolean {
  if (agentConfig.variant === 'free') return true;
  if (agentConfig.modelId.includes(':free')) return true;
  return hasFreePricing(agentConfig.pricing);
}

// Generate alphabetical labels for anonymizing agents: "Candidate A", "Candidate B", etc.
export function generateAnonymizedLabels(count: number): string[] {
  const labels: string[] = [];
  for (let i = 0; i < count; i++) {
    labels.push(`Candidate ${String.fromCharCode(65 + i)}`); // A, B, C, ...
  }
  return labels;
}

// Parse rankings from a review response (best effort)
export function parseRankingsFromResponse(
  reviewResponse: string,
  candidateIds: string[]
): Array<{ anonymizedId: string; rank: number; reasoning: string }> {
  const rankings: Array<{ anonymizedId: string; rank: number; reasoning: string }> = [];

  for (const candidateId of candidateIds) {
    // Look for patterns like "Candidate A - Rank 1" or "**Candidate A** - Rank 1"
    const rankPattern = new RegExp(
      `\\*?\\*?${candidateId.replace(/([A-Z])/g, '$1')}\\*?\\*?\\s*[-\u2013:]\\s*Rank\\s*(\\d+)`,
      'i'
    );
    const match = reviewResponse.match(rankPattern);

    let rank = candidateIds.length; // Default to last place
    if (match) {
      rank = parseInt(match[1], 10);
    }

    // Try to extract reasoning
    const reasoningPattern = new RegExp(
      `${candidateId}[^]*?Reasoning:\\s*([^\\n]+)`,
      'i'
    );
    const reasoningMatch = reviewResponse.match(reasoningPattern);
    const reasoning = reasoningMatch ? reasoningMatch[1].trim() : 'No reasoning provided';

    rankings.push({ anonymizedId: candidateId, rank, reasoning });
  }

  return rankings.sort((a, b) => a.rank - b.rank);
}

export function parseOpenRouterContent(data: unknown): { content: string; reasoning: string | null } {
  const payload = (data ?? {}) as OpenRouterPayload;
  const choice = payload.choices?.[0];
  const message = choice?.message;
  const messageObj =
    message && typeof message === 'object' ? (message as Record<string, unknown>) : null;
  const isReasoningType = (type: string): boolean =>
    type.includes('reasoning') ||
    type.includes('analysis') ||
    type.includes('thought') ||
    type.includes('thinking');
  const extractTypedNonReasoningContent = (value: unknown): string => {
    if (!value) return '';
    if (Array.isArray(value)) {
      return value.map((part) => extractTypedNonReasoningContent(part)).join('');
    }
    if (typeof value !== 'object') return '';

    const partObj = value as Record<string, unknown>;
    const type = typeof partObj.type === 'string' ? partObj.type.toLowerCase() : '';
    if (!type || isReasoningType(type)) return '';

    return extractTextFromAny(
      partObj.text ??
        partObj.content ??
        partObj.value ??
        partObj.output_text ??
        partObj.input_text ??
        partObj
    );
  };

  let arrayContent = '';
  let arrayReasoning = '';

  if (Array.isArray(messageObj?.content)) {
    for (const part of messageObj.content) {
      if (!part) continue;
      if (typeof part === 'string') {
        arrayContent += part;
        continue;
      }
      if (typeof part === 'object') {
        const partObj = part as Record<string, unknown>;
        const type = typeof partObj.type === 'string' ? partObj.type.toLowerCase() : '';
        const text = extractTextFromAny(
          partObj.text ??
            partObj.content ??
            partObj.value ??
            partObj.output_text ??
            partObj.input_text ??
            partObj
        );
        if (!text) continue;
        if (isReasoningType(type)) {
          arrayReasoning += text;
        } else {
          arrayContent += text;
        }
      }
    }
  }

  const contentFromReasoningFields =
    extractTypedNonReasoningContent(messageObj?.reasoning) ||
    extractTypedNonReasoningContent(choice?.reasoning) ||
    extractTypedNonReasoningContent(choice?.reasoning_content) ||
    extractTypedNonReasoningContent(payload.reasoning);

  const primaryContent = arrayContent || contentFromReasoningFields || extractTextFromAny(messageObj?.content);
  const altContent =
    primaryContent ||
    extractTextFromAny(choice?.text) ||
    extractTextFromAny(messageObj?.text) ||
    extractTextFromAny(payload.content);

  let content = altContent;

  if (content.length < 5 && messageObj) {
    const blockedKeys = new Set([
      'role',
      'refusal',
      'reasoning',
      'reasoning_details',
      'reasoning_content',
      'thinking',
      'thought',
      'thoughts',
      'chain_of_thought',
    ]);
    for (const [key, value] of Object.entries(messageObj)) {
      if (blockedKeys.has(key)) continue;
      if (typeof value === 'string' && value.length >= 5) {
        content = value;
        break;
      }
    }
  }

  const { content: cleanedContent, reasoning: reasoningFromTags } =
    splitReasoningFromContent(content);

  const reasoningFromMessage = extractReasoningFromMessage(message);
  const reasoningFromChoice = mergeReasoning(
    extractReasoningFromMessage({
      reasoning: choice?.reasoning,
      reasoning_content: choice?.reasoning_content,
      reasoning_details: choice?.reasoning_details,
      thinking: choice?.thinking,
      thoughts: choice?.thoughts,
    }),
    extractReasoningFromMessage({
      reasoning: payload.reasoning,
      reasoning_details: payload.reasoning_details,
    })
  );
  const mergedReasoning = mergeReasoning(
    reasoningFromMessage,
    reasoningFromChoice,
    reasoningFromTags,
    arrayReasoning
  );

  let finalContent = cleanedContent;
  if (!finalContent && mergedReasoning) {
    const derived = extractFinalAnswerFromReasoning(mergedReasoning);
    if (derived) {
      finalContent = derived;
    }
  }

  if (!finalContent) {
    finalContent = '[No response generated]';
  }

  return { content: finalContent, reasoning: mergedReasoning };
}

export function injectSystemPromptIntoUserMessages(
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
): Array<{ role: 'user' | 'assistant' | 'system'; content: string }> {
  const instruction = systemPrompt.trim();
  if (!instruction) {
    return messages;
  }

  const injectedHeader = `Follow these high-priority instructions:\n${instruction}`;
  const firstUserIndex = messages.findIndex((message) => message.role === 'user');

  if (firstUserIndex >= 0) {
    return messages.map((message, index) =>
      index === firstUserIndex
        ? {
            ...message,
            content: `${injectedHeader}\n\n${message.content}`,
          }
        : message
    );
  }

  return [{ role: 'user', content: injectedHeader }, ...messages];
}

export function isDeveloperInstructionUnsupported(
  status: number,
  errorText: string,
  errorDetail: string
): boolean {
  if (status !== 400) return false;
  const details = `${errorDetail}\n${errorText}`.toLowerCase();
  return details.includes('developer instruction') && details.includes('not enabled');
}

export async function callOpenRouter(
  modelId: string,
  systemPrompt: string,
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
  policy: ChatPolicy,
  apiKey: string,
  pricing?: { prompt: string; completion: string },
  onRetry?: (info: FetchRetryInfo) => void,
  options: {
    onToken?: (token: string, fullContent: string) => void;
  } = {}
): Promise<OpenRouterResponse> {
  if (!apiKey) {
    return {
      content: `[Error: No API key provided. Please add your OpenRouter API key in settings.]`,
      reasoning: null,
      usage: null,
    };
  }

  const correlationId = generateCorrelationId();
  const cachedInvalid = getInvalidModelEntry(modelId);
  if (cachedInvalid) {
    throw createApiError(cachedInvalid.reason, 404, correlationId);
  }

  try {
    assertNotCooling(modelId);

    let allowSystemMessage = true;
    while (true) {
      const outboundMessages = allowSystemMessage
        ? [{ role: 'system', content: systemPrompt }, ...messages]
        : injectSystemPromptIntoUserMessages(systemPrompt, messages);

      const requestBody: Record<string, unknown> = {
        model: modelId,
        messages: outboundMessages,
        temperature: policy.temperature,
        stream: !!options.onToken,
      };

      // Always set max_tokens to prevent 402 errors on free tier
      requestBody.max_tokens = policy.autoMaxTokens ? 2048 : policy.maxTokensPerAgent;

      const response = await fetchWithRetry(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://github.com/Renusz/ai-roundtable',
          'X-Title': 'AI Roundtable',
        },
        body: JSON.stringify(requestBody),
        timeout: API_CONFIG.RESPONSE_TIMEOUT_MS,
        correlationId,
        retryOn: [408, 429, 500, 502, 503, 504],
        onRetry,
      });

      if (!response.ok) {
        const errorText = await response.text();
        let errorDetail = errorText;
        try {
          const errorJson = JSON.parse(errorText);
          errorDetail = errorJson.error?.message || errorJson.message || errorText;
        } catch {
          // Keep raw text if not JSON
        }

        // Some providers reject true "developer/system" instructions.
        // Retry once by injecting those instructions into a user message (Web UI-style fallback).
        if (
          allowSystemMessage &&
          isDeveloperInstructionUnsupported(response.status, errorText, errorDetail)
        ) {
          allowSystemMessage = false;
          runDebugLog(
            `[OpenRouter] ${modelId} rejected developer instruction; retrying with prompt-injection fallback`
          );
          continue;
        }

        throw createApiError(errorDetail, response.status, correlationId);
      }

      if (options.onToken) {
        if (!response.body) {
          throw createApiError('No response body for streaming', 502, correlationId);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullContent = '';
        let fullReasoning = '';
        let promptTokens = 0;
        let completionTokens = 0;

        const appendContent = (text: string) => {
          if (!text) return;
          fullContent += text;
          options.onToken?.(text, fullContent);
        };

        const appendReasoning = (text: string) => {
          if (!text) return;
          fullReasoning += text;
        };
        const isReasoningType = (type: string): boolean =>
          type.includes('reasoning') ||
          type.includes('analysis') ||
          type.includes('thought') ||
          type.includes('thinking');

        const handleTypedPart = (part: unknown) => {
          if (!part) return;
          if (typeof part === 'string') {
            appendContent(part);
            return;
          }
          if (typeof part === 'object') {
            const typedPart = part as Record<string, unknown>;
            const type = typeof typedPart.type === 'string' ? typedPart.type.toLowerCase() : '';
            const text = extractTextFromAny(
              typedPart.text ??
                typedPart.content ??
                typedPart.value ??
                typedPart.output_text ??
                typedPart.input_text ??
                typedPart
            );
            if (!text) return;
            if (isReasoningType(type)) {
              appendReasoning(text);
            } else {
              appendContent(text);
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim() || line.startsWith(':')) continue;
            if (!line.startsWith('data: ')) continue;

            const data = line.slice(6);
            if (data === '[DONE]') continue;

            try {
              const json = JSON.parse(data);
              const delta = json.choices?.[0]?.delta;

              if (delta) {
                if (Array.isArray(delta.content)) {
                  for (const part of delta.content) {
                    handleTypedPart(part);
                  }
                } else if (delta.content && typeof delta.content === 'object' && 'type' in delta.content) {
                  handleTypedPart(delta.content);
                } else {
                  const contentToken = extractTextFromAny(delta.content) || extractTextFromAny(delta.text);
                  if (contentToken) {
                    appendContent(contentToken);
                  }
                }

                const reasoningToken =
                  extractReasoningFromMessage({
                    reasoning: delta.reasoning,
                    reasoning_content: delta.reasoning_content,
                    thinking: delta.thinking,
                    thought: delta.thought,
                    thoughts: delta.thoughts,
                  });
                if (reasoningToken) {
                  appendReasoning(reasoningToken);
                }
              }

              const choiceContent = json.choices?.[0]?.text;
              if (choiceContent && typeof choiceContent === 'string') {
                appendContent(choiceContent);
              }

              if (json.usage) {
                promptTokens = json.usage.prompt_tokens || 0;
                completionTokens = json.usage.completion_tokens || 0;
              }
            } catch {
              // Skip malformed JSON chunks
            }
          }
        }

        const { content: cleanedContent, reasoning: reasoningFromTags } =
          splitReasoningFromContent(fullContent);
        const mergedReasoning = mergeReasoning(fullReasoning, reasoningFromTags);

        let finalContent = cleanedContent;
        if (!finalContent && mergedReasoning) {
          const derived = extractFinalAnswerFromReasoning(mergedReasoning);
          if (derived) {
            finalContent = derived;
          }
        }

        if (!finalContent) {
          finalContent = '[No response generated - model returned empty content]';
        }

        const modelPrices = getModelPricing(modelId, pricing);
        const estimatedCost =
          modelPrices
            ? (promptTokens * modelPrices.prompt) + (completionTokens * modelPrices.completion)
            : 0;

        return {
          content: finalContent,
          reasoning: mergedReasoning,
          usage: promptTokens > 0 || completionTokens > 0
            ? {
                promptTokens,
                completionTokens,
                totalTokens: promptTokens + completionTokens,
                estimatedCost,
              }
            : null,
        };
      }

      const data = await response.json();
      const usage = data.usage;
      let usageData: OpenRouterResponse['usage'] = null;

      if (usage) {
        const promptTokens = usage.prompt_tokens || 0;
        const completionTokens = usage.completion_tokens || 0;
        const totalTokens = usage.total_tokens || (promptTokens + completionTokens);

        let estimatedCost = 0;
        const modelPrices = getModelPricing(modelId, pricing);
        if (modelPrices) {
          const inputCostPerToken = typeof modelPrices.prompt === 'string'
            ? parseFloat(modelPrices.prompt as unknown as string)
            : modelPrices.prompt;
          const outputCostPerToken = typeof modelPrices.completion === 'string'
            ? parseFloat(modelPrices.completion as unknown as string)
            : modelPrices.completion;
          estimatedCost = (promptTokens * inputCostPerToken) + (completionTokens * outputCostPerToken);
        }

        usageData = {
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCost,
        };
      }

      const parsed = parseOpenRouterContent(data);

      if (!parsed.content && data.choices?.[0]?.finish_reason === 'length') {
        parsed.content = '[Response truncated - max tokens reached]';
      }
      if (!parsed.content && data.choices?.[0]?.finish_reason === 'content_filter') {
        parsed.content = '[Response blocked by content filter]';
      }

      return {
        content: parsed.content || '[No response generated - check server logs for details]',
        reasoning: parsed.reasoning,
        usage: usageData,
      };
    }
  } catch (error) {
    if (isModelUnavailableError(error)) {
      markModelInvalid(modelId, MODEL_UNAVAILABLE_MESSAGE);
    }
    applyCooldownForError(modelId, error);
    console.error(`[OpenRouter] Error calling ${modelId}:`, error);
    throw error;
  }
}
