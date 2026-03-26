/**
 * Direct OpenRouter Client for Client-Side API Calls
 * Makes API calls directly from the browser/app without a backend server
 * Supports streaming responses via fetch + ReadableStream
 */

// OpenRouter API configuration
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_DEBUG = process.env.NEXT_PUBLIC_OPENROUTER_DEBUG === 'true';

const debugLog = (...args: unknown[]) => {
    if (OPENROUTER_DEBUG) {
        console.log(...args);
    }
};

// Types
export interface OpenRouterMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

export interface OpenRouterRequest {
    model: string;
    messages: OpenRouterMessage[];
    temperature?: number;
    max_tokens?: number;
    stream?: boolean;
}

export interface OpenRouterUsage {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCost: number;
}

export interface OpenRouterResponse {
    content: string;
    usage: OpenRouterUsage | null;
    finishReason?: string;
}

export interface StreamCallbacks {
    onToken?: (token: string) => void;
    onComplete?: (response: OpenRouterResponse) => void;
    onError?: (error: Error) => void;
}

const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_STREAM_TIMEOUT_MS = 60000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;
const RETRY_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

// Calculate estimated cost based on model pricing
function calculateCost(
    promptTokens: number,
    completionTokens: number,
    pricing?: { prompt: number; completion: number }
): number {
    if (!pricing) return 0;
    return (promptTokens * pricing.prompt) + (completionTokens * pricing.completion);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object') return null;
    return value as Record<string, unknown>;
}

function buildAbortSignal(timeoutMs: number, externalSignal?: AbortSignal) {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const abortWith = (reason?: unknown) => {
        if (!controller.signal.aborted) {
            controller.abort(reason);
        }
    };

    const onAbort = () => abortWith(externalSignal?.reason);

    if (externalSignal) {
        if (externalSignal.aborted) {
            abortWith(externalSignal.reason);
        } else {
            externalSignal.addEventListener('abort', onAbort);
        }
    }

    if (timeoutMs > 0) {
        timeoutId = setTimeout(() => {
            abortWith(new DOMException('Request timed out', 'AbortError'));
        }, timeoutMs);
    }

    const cleanup = () => {
        if (timeoutId) clearTimeout(timeoutId);
        if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    };

    return { signal: controller.signal, cleanup };
}

async function fetchWithTimeout(
    url: string,
    options: RequestInit,
    timeoutMs: number,
    externalSignal?: AbortSignal
): Promise<Response> {
    const { signal, cleanup } = buildAbortSignal(timeoutMs, externalSignal);
    try {
        return await fetch(url, { ...options, signal });
    } finally {
        cleanup();
    }
}

function getRetryDelayMs(response: Response | null, attempt: number, baseDelayMs: number): number {
    if (response) {
        const retryAfter = response.headers.get('retry-after');
        if (retryAfter) {
            const seconds = Number.parseInt(retryAfter, 10);
            if (!Number.isNaN(seconds)) {
                return Math.min(seconds * 1000, 30000);
            }
            const date = Date.parse(retryAfter);
            if (!Number.isNaN(date)) {
                const diff = date - Date.now();
                if (diff > 0) {
                    return Math.min(diff, 30000);
                }
            }
        }
    }

    const jitter = Math.random() * 200;
    return Math.min(baseDelayMs * Math.pow(2, attempt) + jitter, 30000);
}

async function fetchWithRetry(
    url: string,
    options: RequestInit,
    retryOptions: {
        timeoutMs: number;
        maxRetries: number;
        retryDelayMs: number;
        signal?: AbortSignal;
    }
): Promise<Response> {
    const maxRetries = Math.max(0, retryOptions.maxRetries);
    const retryDelayMs = Math.max(0, retryOptions.retryDelayMs);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (retryOptions.signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
        }

        try {
            const response = await fetchWithTimeout(url, options, retryOptions.timeoutMs, retryOptions.signal);

            if (response.ok) {
                return response;
            }

            const shouldRetry = RETRY_STATUS_CODES.has(response.status) && attempt < maxRetries;
            if (!shouldRetry) {
                return response;
            }

            const delayMs = getRetryDelayMs(response, attempt, retryDelayMs);
            await sleep(delayMs);
        } catch (error) {
            if (retryOptions.signal?.aborted || attempt >= maxRetries) {
                throw error;
            }

            const delayMs = getRetryDelayMs(null, attempt, retryDelayMs);
            await sleep(delayMs);
        }
    }

    throw new Error('Retry loop exited unexpectedly');
}

/**
 * Call OpenRouter API directly from the client
 * No backend required - uses user's API key directly
 */
export async function callOpenRouter(
    apiKey: string,
    model: string,
    messages: OpenRouterMessage[],
    options: {
        temperature?: number;
        maxTokens?: number;
        pricing?: { prompt: number; completion: number };
        includeReasoning?: boolean;
        timeoutMs?: number;
        maxRetries?: number;
        retryDelayMs?: number;
    } = {}
): Promise<OpenRouterResponse> {
    if (!apiKey) {
        throw new Error('No API key provided. Please add your OpenRouter API key in settings.');
    }

    const requestBody: OpenRouterRequest = {
        model,
        messages,
        temperature: options.temperature ?? 0.7,
        max_tokens: options.maxTokens ?? 2048,
        stream: false,
    };
    const includeReasoning = options.includeReasoning === true;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;

    debugLog(`[OpenRouter] Calling model: ${model}`);

    const response = await fetchWithRetry(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://github.com/Renusz/ai-roundtable',
            'X-Title': 'AI Roundtable',
        },
        body: JSON.stringify(requestBody),
    }, {
        timeoutMs,
        maxRetries,
        retryDelayMs,
    });

    if (!response.ok) {
        const errorText = await response.text();
        let errorMessage = errorText;

        try {
            const errorJson = JSON.parse(errorText);
            errorMessage = errorJson.error?.message || errorJson.message || errorText;
        } catch {
            // Keep raw text
        }

        throw new Error(`OpenRouter API error (${response.status}): ${errorMessage}`);
    }

    const data = await response.json();
    
    // Debug log for troubleshooting response format issues
    debugLog(`[OpenRouter] DEBUG - Response for ${model}:`, {
        hasChoices: !!data.choices,
        choicesLength: data.choices?.length,
        finishReason: data.choices?.[0]?.finish_reason,
        messageKeys: data.choices?.[0]?.message ? Object.keys(data.choices[0].message) : [],
    });

    // Extract usage info
    const usage = data.usage;
    let usageData: OpenRouterUsage | null = null;

    if (usage) {
        const promptTokens = usage.prompt_tokens || 0;
        const completionTokens = usage.completion_tokens || 0;
        const totalTokens = usage.total_tokens || (promptTokens + completionTokens);
        const estimatedCost = calculateCost(promptTokens, completionTokens, options.pricing);

        usageData = {
            promptTokens,
            completionTokens,
            totalTokens,
            estimatedCost,
        };

        debugLog(`[OpenRouter] ✓ ${model}: ${promptTokens} in → ${completionTokens} out`);
        if (estimatedCost > 0) {
            debugLog(`[OpenRouter] Cost: $${estimatedCost.toFixed(6)}`);
        }
    }

    // Extract content - handle different response formats including reasoning models
    const choice = data.choices?.[0];
    const message = choice?.message;
    let content = '';
    
    // Helper function to extract text from various formats
    const extractText = (value: unknown): string => {
        if (!value) return '';
        if (typeof value === 'string') return value;
        if (Array.isArray(value)) {
            return value.map((part) => {
                const partObj = asRecord(part);
                if (typeof part === 'string') return part;
                if (typeof partObj?.text === 'string') return partObj.text;
                if (typeof partObj?.content === 'string') return partObj.content;
                return '';
            }).join('');
        }
        const valueObj = asRecord(value);
        if (typeof valueObj?.text === 'string') return valueObj.text;
        if (typeof valueObj?.content === 'string') return valueObj.content;
        return '';
    };
    
    // 1. Try standard content field first
    content = extractText(message?.content);
    if (content.length > 0) {
        debugLog(`[OpenRouter] Content from message.content: ${content.length} chars`);
    }
    
    // 2. Optional: Check reasoning field (some models return reasoning separately)
    if (includeReasoning && content.length < 5) {
        const reasoning = extractText(message?.reasoning);
        if (reasoning.length > 0) {
            debugLog(`[OpenRouter] Using reasoning field for ${model}: ${reasoning.length} chars`);
            content = reasoning;
        }
    }
    
    // 3. Check for thinking/thought fields (some models use these)
    if (includeReasoning && content.length < 5) {
        const thinking = extractText(message?.thinking) || extractText(message?.thought) || extractText(message?.thoughts);
        if (thinking.length > 0) {
            debugLog(`[OpenRouter] Using thinking field for ${model}: ${thinking.length} chars`);
            content = thinking;
        }
    }
    
    // 4. Check reasoning_content (some API wrappers use this)
    if (includeReasoning && content.length < 5) {
        const reasoningContent = extractText(message?.reasoning_content);
        if (reasoningContent.length > 0) {
            debugLog(`[OpenRouter] Using reasoning_content field for ${model}: ${reasoningContent.length} chars`);
            content = reasoningContent;
        }
    }
    
    // 5. Alternative locations on choice object
    if (content.length < 5) {
        const altContent = extractText(choice?.text) || extractText(message?.text) || extractText(data.content);
        if (altContent.length > 0) {
            debugLog(`[OpenRouter] Using alternative content location: ${altContent.length} chars`);
            content = altContent;
        }
    }
    
    // 6. Last resort - check for any other string field, but never surface reasoning
    if (content.length < 5 && message && typeof message === 'object') {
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
        for (const [key, value] of Object.entries(message)) {
            if (blockedKeys.has(key)) continue;
            if (typeof value === 'string' && value.length >= 5) {
                debugLog(`[OpenRouter] Using fallback field '${key}' for ${model}: ${value.length} chars`);
                content = value;
                break;
            }
        }
    }
    
    // Final fallback message
    if (content.length < 5) {
        debugLog(`[OpenRouter] No valid content found for ${model}. Message keys:`, message ? Object.keys(message) : 'null');
        content = '[No response generated]';
    }

    return {
        content,
        usage: usageData,
        finishReason: choice?.finish_reason,
    };
}

/**
 * Call OpenRouter API with streaming response
 * Tokens are delivered via callback as they arrive
 */
export async function callOpenRouterStream(
    apiKey: string,
    model: string,
    messages: OpenRouterMessage[],
    callbacks: StreamCallbacks,
    options: {
        temperature?: number;
        maxTokens?: number;
        pricing?: { prompt: number; completion: number };
        signal?: AbortSignal;
        includeReasoning?: boolean;
        timeoutMs?: number;
        maxRetries?: number;
        retryDelayMs?: number;
    } = {}
): Promise<void> {
    if (!apiKey) {
        callbacks.onError?.(new Error('No API key provided. Please add your OpenRouter API key in settings.'));
        return;
    }

    const requestBody: OpenRouterRequest = {
        model,
        messages,
        temperature: options.temperature ?? 0.7,
        max_tokens: options.maxTokens ?? 2048,
        stream: true,
    };
    const includeReasoning = options.includeReasoning === true;
    const timeoutMs = options.timeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS;
    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;

    debugLog(`[OpenRouter] Streaming from model: ${model}`);

    try {
        const response = await fetchWithRetry(OPENROUTER_API_URL, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://github.com/Renusz/ai-roundtable',
                'X-Title': 'AI Roundtable',
            },
            body: JSON.stringify(requestBody),
            signal: options.signal,
        }, {
            timeoutMs,
            maxRetries,
            retryDelayMs,
            signal: options.signal,
        });

        if (!response.ok) {
            const errorText = await response.text();
            let errorMessage = errorText;

            try {
                const errorJson = JSON.parse(errorText);
                errorMessage = errorJson.error?.message || errorJson.message || errorText;
            } catch {
                // Keep raw text
            }

            throw new Error(`OpenRouter API error (${response.status}): ${errorMessage}`);
        }

        if (!response.body) {
            throw new Error('No response body for streaming');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullContent = '';
        let promptTokens = 0;
        let completionTokens = 0;
        let finishReason = '';

        while (true) {
            const { done, value } = await reader.read();

            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            // Process complete SSE lines
            const lines = buffer.split('\n');
            buffer = lines.pop() || ''; // Keep incomplete line in buffer

            for (const line of lines) {
                if (!line.trim() || line.startsWith(':')) continue;

                if (line.startsWith('data: ')) {
                    const data = line.slice(6);

                    if (data === '[DONE]') continue;

                    try {
                        const json = JSON.parse(data);

                        // Extract token - handle different delta formats
                        const delta = json.choices?.[0]?.delta;
                        if (delta) {
                            let tokenContent = '';
                            
                            // Helper to extract text from various formats
                            const extractDeltaText = (value: unknown): string => {
                                if (!value) return '';
                                if (typeof value === 'string') return value;
                                if (Array.isArray(value)) {
                                    return value.map((part) => {
                                        const partObj = asRecord(part);
                                        return typeof part === 'string'
                                            ? part
                                            : (typeof partObj?.text === 'string'
                                                ? partObj.text
                                                : (typeof partObj?.content === 'string' ? partObj.content : ''));
                                    }
                                    ).join('');
                                }
                                return '';
                            };
                            
                            // 1. Standard content field
                            tokenContent = extractDeltaText(delta.content);
                            
                            // 2. Alternative: delta.text
                            if (!tokenContent) {
                                tokenContent = extractDeltaText(delta.text);
                            }
                            
                            // 3. Optional: Check reasoning field for reasoning models
                            if (includeReasoning && !tokenContent) {
                                tokenContent = extractDeltaText(delta.reasoning);
                            }
                            
                            // 4. Check thinking/thought fields
                            if (includeReasoning && !tokenContent) {
                                tokenContent = extractDeltaText(delta.thinking) || 
                                              extractDeltaText(delta.thought) || 
                                              extractDeltaText(delta.thoughts);
                            }
                            
                            // 5. Check reasoning_content
                            if (includeReasoning && !tokenContent) {
                                tokenContent = extractDeltaText(delta.reasoning_content);
                            }
                            
                            if (tokenContent) {
                                fullContent += tokenContent;
                                callbacks.onToken?.(tokenContent);
                            }
                        }
                        
                        // Also check for content directly on the choice (some models)
                        const choiceContent = json.choices?.[0]?.text;
                        if (choiceContent && typeof choiceContent === 'string') {
                            fullContent += choiceContent;
                            callbacks.onToken?.(choiceContent);
                        }

                        // Extract finish reason
                        if (json.choices?.[0]?.finish_reason) {
                            finishReason = json.choices[0].finish_reason;
                        }

                        // Extract usage (usually in the last message)
                        if (json.usage) {
                            promptTokens = json.usage.prompt_tokens || 0;
                            completionTokens = json.usage.completion_tokens || 0;
                        }
                    } catch {
                        // Skip malformed JSON chunks
                    }
                }
            }
        }

        // Build final response
        const estimatedCost = calculateCost(promptTokens, completionTokens, options.pricing);

        // Handle empty responses - provide a fallback message
        const finalContent = fullContent.trim() || '[No response generated - model returned empty content]';

        const response_data: OpenRouterResponse = {
            content: finalContent,
            usage: promptTokens > 0 || completionTokens > 0 ? {
                promptTokens,
                completionTokens,
                totalTokens: promptTokens + completionTokens,
                estimatedCost,
            } : null,
            finishReason,
        };

        if (fullContent.length === 0) {
            debugLog(`[OpenRouter] ⚠ ${model}: returned empty response`);
            debugLog(`[OpenRouter] DEBUG - finishReason: ${finishReason}, promptTokens: ${promptTokens}, completionTokens: ${completionTokens}`);
        } else {
            debugLog(`[OpenRouter] ✓ Streamed ${model}: ${fullContent.length} chars`);
        }
        callbacks.onComplete?.(response_data);

    } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
            debugLog('[OpenRouter] Stream aborted');
            return;
        }

        console.error('[OpenRouter] Stream error:', error);
        callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
}

/**
 * Build system prompt for an agent (client-side version)
 * @param agentName - The agent's display name
 * @param agentSystemPrompt - The agent's base system prompt
 * @param otherAgentNames - Names of other agents in the chat
 * @param totalRounds - Total rounds configured (for context)
 * @param currentRound - Current round number (1-indexed)
 */
export function buildSystemPrompt(
    agentName: string,
    agentSystemPrompt: string,
    otherAgentNames: string[],
    totalRounds: number = 1,
    currentRound: number = 1
): string {
    let prompt = agentSystemPrompt;

    const isGroupChat = otherAgentNames.length > 0;

    if (!isGroupChat) {
        prompt += `\n\nYou are "${agentName}".`;
        return prompt;
    }

    prompt += `\n\nYou are "${agentName}" in a group conversation with: ${otherAgentNames.join(', ')}.`;

    if (currentRound > 1) {
        prompt += ` This is round ${currentRound} of ${totalRounds}.`;
    } else if (totalRounds > 1) {
        prompt += ` This discussion will have ${totalRounds} rounds.`;
    }

    return prompt;
}

/**
 * Clean content for context - removes thinking tags and excessive whitespace
 * Some models (like DeepSeek R1) output <think>...</think> blocks that can confuse other models
 */
function cleanContentForContext(content: string): string {
    let cleaned = content;
    
    // Remove thinking/reasoning blocks (DeepSeek R1 style)
    cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '');
    cleaned = cleaned.replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '');
    cleaned = cleaned.replace(/<thought>[\s\S]*?<\/thought>/gi, '');
    
    // Trim and normalize whitespace
    cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
    
    return cleaned || content; // Fallback to original if cleaning removes everything
}

/**
 * Format conversation history for OpenRouter API
 */
export function formatConversation(
    messages: Array<{
        speakerType: string;
        content: string;
        agentDisplayName?: string;
    }>,
    currentAgentName: string
): OpenRouterMessage[] {
    const formatted: OpenRouterMessage[] = [];

    for (const msg of messages) {
        if (msg.speakerType === 'user') {
            formatted.push({
                role: 'user',
                content: msg.content,
            });
        } else if (msg.speakerType === 'agent') {
            const speakerName = msg.agentDisplayName || 'Agent';
            const isCurrentAgent = speakerName === currentAgentName;
            
            // Clean content to remove thinking tags that might confuse other models
            const cleanedContent = cleanContentForContext(msg.content);

            if (isCurrentAgent) {
                // This agent's own previous messages - use assistant role
                formatted.push({
                    role: 'assistant',
                    content: cleanedContent,
                });
            } else {
                // Other agent's messages - format as user message with speaker label
                // Using a cleaner format that's less likely to confuse models
                formatted.push({
                    role: 'user',
                    content: `[${speakerName}]: ${cleanedContent}`,
                });
            }
        }
    }

    return formatted;
}
