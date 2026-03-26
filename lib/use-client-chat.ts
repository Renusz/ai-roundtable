/**
 * Client-Side Chat Hook
 * Handles chat operations entirely on the client for mobile apps
 * Uses IndexedDB for storage and direct OpenRouter API calls
 */

import { useState, useCallback } from 'react';
import * as DataService from './data-service';
import * as OpenRouterClient from './openrouter-client';
import type { ChatMessage, AgentConfig, ChatPolicy } from './types';

export interface ClientSideChatState {
    isLoading: boolean;
    streamingContent: Map<string, string>; // agentId -> current streamed content
    error: string | null;
}

export interface SendMessageResult {
    userMessage?: ChatMessage;
    agentMessages: ChatMessage[];
}

const MIN_VALID_RESPONSE_LENGTH = 5;
const MAX_RETRIES_FOR_EMPTY = 2;
const REQUEST_TIMEOUT_MS = 20000;

function isOpenRouterTimeoutError(error: unknown): boolean {
    if (error instanceof Error && error.name === 'AbortError') {
        return true;
    }
    const raw = error instanceof Error ? error.message : String(error);
    const lowered = raw.toLowerCase();
    return raw.includes('(524)') || lowered.includes('timeout') || lowered.includes('timed out');
}

/**
 * Send a message in client-side mode
 * This replaces the /api/run endpoint for mobile
 */
export async function sendMessageClientSide(
    chatId: string,
    userMessageContent: string | null, // null for "continue" mode
    agents: AgentConfig[],
    policy: ChatPolicy,
    apiKey: string,
    existingMessages: ChatMessage[],
    callbacks: {
        onUserMessage?: (message: ChatMessage) => void;
        onAgentStart?: (agentId: string, displayName: string, color: string) => void;
        onAgentToken?: (agentId: string, token: string, fullContent: string) => void;
        onAgentComplete?: (message: ChatMessage) => void;
        onError?: (error: Error) => void;
        onRetry?: (message: string) => void;
        onRetryPrompt?: (info: {
            reason: 'openrouter-timeout' | 'openrouter-empty';
            agentName: string;
            attempt: number;
            maxAttempts: number;
        }) => Promise<boolean> | boolean;
    }
): Promise<SendMessageResult> {
    const result: SendMessageResult = {
        agentMessages: [],
    };

    // Calculate round index
    const maxRoundIndex = existingMessages.length > 0
        ? Math.max(...existingMessages.map((m) => m.roundIndex))
        : 0;
    const currentRoundIndex = maxRoundIndex + 1;

    // Save user message if provided
    if (userMessageContent) {
        try {
            const userMsg = await DataService.saveUserMessage(
                chatId,
                userMessageContent,
                currentRoundIndex
            );
            result.userMessage = userMsg;
            callbacks.onUserMessage?.(userMsg);
        } catch (error) {
            callbacks.onError?.(error instanceof Error ? error : new Error(String(error)));
            return result;
        }
    }

    // Get enabled agents
    const enabledAgents = agents.filter((a) => a.enabled && !a.muted);

    if (enabledAgents.length === 0) {
        callbacks.onError?.(new Error('No enabled agents to respond'));
        return result;
    }

    // Build conversation history for API
    const conversationHistory = existingMessages
        .filter((m) => !m.hidden)
        .map((m) => ({
            speakerType: m.speakerType,
            content: m.content,
            agentDisplayName: m.agent?.displayName,
        }));

    // Add the new user message to history
    if (userMessageContent) {
        conversationHistory.push({
            speakerType: 'user',
            content: userMessageContent,
            agentDisplayName: undefined,
        });
    }

    // Determine which agents should respond based on policy
    let respondingAgents: AgentConfig[];

    switch (policy.agentOrder) {
        case 'parallel':
            respondingAgents = enabledAgents;
            break;
        case 'natural':
        case 'pooled':
            // For natural/pooled, pick one agent (simplified for now)
            respondingAgents = [enabledAgents[Math.floor(Math.random() * enabledAgents.length)]];
            break;
        default: // sequential
            respondingAgents = enabledAgents;
    }

    // Call each agent
    for (const agent of respondingAgents) {
        callbacks.onAgentStart?.(agent.modelId, agent.displayName, agent.color);

        try {
            // Build system prompt
            const otherAgentNames = enabledAgents
                .filter((a) => a.modelId !== agent.modelId)
                .map((a) => a.displayName);

            const systemPrompt = OpenRouterClient.buildSystemPrompt(
                agent.displayName,
                agent.systemPrompt,
                otherAgentNames,
                policy.roundLimit
            );

            // Format conversation
            const messages = OpenRouterClient.formatConversation(
                conversationHistory,
                agent.displayName
            );

            // Add system prompt
            const apiMessages: OpenRouterClient.OpenRouterMessage[] = [
                { role: 'system', content: systemPrompt },
                ...messages,
            ];

            // Get pricing info if available
            const pricing = agent.pricing ? {
                prompt: parseFloat(agent.pricing.prompt) || 0,
                completion: parseFloat(agent.pricing.completion) || 0,
            } : undefined;

            const fullModelId = agent.variant
                ? `${agent.modelId}:${agent.variant}`
                : agent.pricing && Number.parseFloat(agent.pricing.prompt) === 0 && Number.parseFloat(agent.pricing.completion) === 0
                    ? `${agent.modelId}:free`
                    : agent.modelId;

            let response: OpenRouterClient.OpenRouterResponse | null = null;
            let fullContent = '';

            let attempt = 0;
            while (true) {
                if (attempt > 0) {
                    callbacks.onRetry?.(`Retrying ${agent.displayName} (${attempt}/${MAX_RETRIES_FOR_EMPTY}). This may use extra tokens.`);
                    await new Promise((resolve) => setTimeout(resolve, 500));
                }

                try {
                    response = await OpenRouterClient.callOpenRouter(
                        apiKey,
                        fullModelId,
                        apiMessages,
                        {
                            temperature: policy.temperature,
                            maxTokens: policy.maxTokensPerAgent,
                            pricing,
                            timeoutMs: REQUEST_TIMEOUT_MS,
                            maxRetries: 0,
                        }
                    );
                } catch (error) {
                    if (isOpenRouterTimeoutError(error) && attempt < MAX_RETRIES_FOR_EMPTY) {
                        const shouldRetry = await callbacks.onRetryPrompt?.({
                            reason: 'openrouter-timeout',
                            agentName: agent.displayName,
                            attempt: attempt + 1,
                            maxAttempts: MAX_RETRIES_FOR_EMPTY,
                        });
                        if (shouldRetry) {
                            attempt += 1;
                            continue;
                        }
                    }
                    throw error;
                }

                fullContent = response.content || '';
                const contentLength = fullContent.trim().length;
                const isEmptyPlaceholder = fullContent.includes('[No response generated');

                if (contentLength >= MIN_VALID_RESPONSE_LENGTH && !isEmptyPlaceholder) {
                    break;
                }

                if (attempt < MAX_RETRIES_FOR_EMPTY) {
                    const shouldRetry = await callbacks.onRetryPrompt?.({
                        reason: 'openrouter-empty',
                        agentName: agent.displayName,
                        attempt: attempt + 1,
                        maxAttempts: MAX_RETRIES_FOR_EMPTY,
                    });
                    if (shouldRetry) {
                        attempt += 1;
                        continue;
                    }
                }

                break;
            }

            const agentMsg = await DataService.saveAgentMessage(
                chatId,
                fullContent,
                currentRoundIndex,
                {
                    modelId: agent.modelId,
                    displayName: agent.displayName,
                    color: agent.color,
                },
                response?.usage ? {
                    promptTokens: response.usage.promptTokens,
                    completionTokens: response.usage.completionTokens,
                    estimatedCost: response.usage.estimatedCost,
                } : undefined
            );

            result.agentMessages.push(agentMsg);
            callbacks.onAgentComplete?.(agentMsg);

            // Add agent response to conversation history for next agent
            conversationHistory.push({
                speakerType: 'agent',
                content: fullContent,
                agentDisplayName: agent.displayName,
            });

        } catch (error) {
            // Create error message for this agent
            const errorContent = `[Error: ${error instanceof Error ? error.message : 'Unknown error'}]`;

            try {
                const errorMsg = await DataService.saveAgentMessage(
                    chatId,
                    errorContent,
                    currentRoundIndex,
                    {
                        modelId: agent.modelId,
                        displayName: agent.displayName,
                        color: agent.color,
                    }
                );
                result.agentMessages.push(errorMsg);
                callbacks.onAgentComplete?.(errorMsg);
            } catch {
                // If we can't even save the error, just log it
                console.error('Failed to save error message:', error);
            }
        }
    }

    return result;
}

/**
 * Hook for managing client-side chat state
 */
export function useClientSideChat() {
    const [state, setState] = useState<ClientSideChatState>({
        isLoading: false,
        streamingContent: new Map(),
        error: null,
    });

    const setLoading = useCallback((loading: boolean) => {
        setState((prev) => ({ ...prev, isLoading: loading }));
    }, []);

    const setError = useCallback((error: string | null) => {
        setState((prev) => ({ ...prev, error }));
    }, []);

    const updateStreamingContent = useCallback((agentId: string, content: string) => {
        setState((prev) => {
            const newMap = new Map(prev.streamingContent);
            newMap.set(agentId, content);
            return { ...prev, streamingContent: newMap };
        });
    }, []);

    const clearStreamingContent = useCallback(() => {
        setState((prev) => ({ ...prev, streamingContent: new Map() }));
    }, []);

    return {
        ...state,
        setLoading,
        setError,
        updateStreamingContent,
        clearStreamingContent,
    };
}
