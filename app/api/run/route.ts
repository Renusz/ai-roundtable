import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import type { RunRequest, ChatPolicy, AgentConfig, ContextMode } from '@/lib/types';
import { 
  fetchWithRetry, 
  createApiError, 
  generateCorrelationId,
  API_CONFIG,
  type ApiError,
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
  buildResponseLengthPreferenceInstruction,
  resolveResponseLengthLevel,
} from '@/lib/response-length';
import {
  buildConvergeSynthesisPrompt,
  buildCouncilChairmanPrompt,
  buildCouncilReviewPrompt,
  buildCourtroomDefensePrompt,
  buildCourtroomDefenseRebuttalPrompt,
  buildCourtroomJudgePrompt,
  buildCourtroomProsecutionPrompt,
  buildCourtroomProsecutionRebuttalPrompt,
  buildCourtroomWitnessPrompt,
  buildRedTeamBuilderPrompt,
  buildRedTeamCritiquePrompt,
  buildRedTeamJudgePrompt,
  buildRedTeamRevisionPrompt,
  buildTournamentFollowUpPrompt,
  buildTournamentIdeasPrompt,
  buildTournamentJudgePrompt,
} from '@/lib/pipeline-prompts';

// OpenRouter API configuration
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const RUN_DEBUG_LOGS = process.env.RUN_DEBUG === 'true';

const runDebugLog = (...args: unknown[]) => {
  if (RUN_DEBUG_LOGS) {
    console.log(...args);
  }
};

// Model cooldowns / invalid cache (desktop parity with mobile)
const COOLDOWN_PER_MIN_MS = 60 * 1000;
const COOLDOWN_PER_DAY_MS = 15 * 60 * 1000;
const COOLDOWN_RATE_LIMIT_MS = 30 * 1000;
const COOLDOWN_PAYMENT_MS = 5 * 60 * 1000;
const INVALID_MODEL_TTL_MS = 30 * 60 * 1000;
const MODEL_UNAVAILABLE_MESSAGE = 'Model unavailable - pick a different one.';

const modelCooldowns = new Map<string, number>();
const invalidModelCache = new Map<string, { expiresAt: number; reason: string }>();

// Get pricing for a model - uses passed pricing from frontend (live OpenRouter data)
// Falls back to $0 for :free variants
function getModelPricing(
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

function appendResponseLengthInstruction(prompt: string, agent: AgentConfig, policy: ChatPolicy): string {
  const level = resolveResponseLengthLevel({
    globalLevel: policy.responseLength,
    mode: policy.responseLengthMode,
    perAgentLevel: agent.responseLength,
  });
  const instruction = buildResponseLengthPreferenceInstruction(level);
  return instruction ? `${prompt}\n\n${instruction}` : prompt;
}

function getInvalidModelEntry(modelId: string): { expiresAt: number; reason: string } | null {
  const entry = invalidModelCache.get(modelId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    invalidModelCache.delete(modelId);
    return null;
  }
  return entry;
}

function markModelInvalid(modelId: string, reason: string) {
  invalidModelCache.set(modelId, {
    expiresAt: Date.now() + INVALID_MODEL_TTL_MS,
    reason,
  });
}

function getCooldownRemainingMs(modelId: string): number {
  const until = modelCooldowns.get(modelId) ?? 0;
  return Math.max(0, until - Date.now());
}

function getCooldownDurationMs(error: unknown): number {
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

function applyCooldownForError(modelId: string, error: unknown) {
  const duration = getCooldownDurationMs(error);
  if (duration <= 0) return;
  const until = Date.now() + duration;
  const current = modelCooldowns.get(modelId) ?? 0;
  if (until > current) {
    modelCooldowns.set(modelId, until);
  }
}

function assertNotCooling(modelId: string) {
  const remaining = getCooldownRemainingMs(modelId);
  if (remaining > 0) {
    throw createApiError(
      `OpenRouter cooldown active for ${modelId}. Try again in ${Math.ceil(remaining / 1000)}s.`,
      429
    );
  }
}

function isModelUnavailableError(error: unknown): boolean {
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

function cleanContentForContext(content: string): string {
  const { content: cleaned } = splitReasoningFromContent(content);
  return cleaned || content;
}

// Get the latest context summary from messages (for rolling summarization)
function getLatestSummaryFromMessages(
  messages: Array<{ summary?: string | null }>
): string | null {
  // Find the most recent message with a summary
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].summary) {
      return messages[i].summary!;
    }
  }
  return null;
}


// Build system prompt for an agent
// Supports two context modes (inspired by SillyTavern):
// - SWAP (default): Only the speaking agent's system prompt is in context
// - APPEND: ALL enabled agents' prompts are combined (agents know about each other)
function buildSystemPrompt(
  agent: AgentConfig, 
  allAgents: AgentConfig[], 
  round: number = 1,
  contextMode: ContextMode = 'swap',
  contextSummary?: string | null, // Rolling context summary
  policy?: ChatPolicy
): string {
  const enabledAgents = allAgents.filter(a => a.enabled);
  const otherAgents = enabledAgents.filter(a => a.displayName !== agent.displayName);
  const isGroupChat = otherAgents.length > 0;
  
  // === SWAP MODE (default) - Only speaking agent's prompt ===
  if (contextMode === 'swap') {
    let prompt = agent.systemPrompt;
    
    // Inject context summary if available
    if (contextSummary) {
      prompt += `\n\n[Conversation Summary: ${contextSummary}]`;
    }
    
    if (!isGroupChat) {
      prompt += `\n\nYou are "${agent.displayName}".`;
      return policy ? appendResponseLengthInstruction(prompt, agent, policy) : prompt;
    }
    
    const otherNames = otherAgents.map(a => a.displayName).join(', ');
    prompt += `\n\nYou are "${agent.displayName}" in a group conversation with: ${otherNames}.`;
    
    if (round > 1) {
      prompt += ` This is round ${round}.`;
    }
    
    return policy ? appendResponseLengthInstruction(prompt, agent, policy) : prompt;
  }
  
  // === APPEND MODE - Combine all agents' prompts ===
  // This helps agents understand each other's personas and roles
  let combinedPrompt = '';
  
  // Inject context summary at the top if available
  if (contextSummary) {
    combinedPrompt += `[Conversation Summary: ${contextSummary}]\n\n`;
  }
  
  // Add each enabled agent's prompt with a header
  for (const a of enabledAgents) {
    const isCurrentAgent = a.displayName === agent.displayName;
    const marker = isCurrentAgent ? ' (YOU)' : '';
    combinedPrompt += `=== ${a.displayName}${marker} ===\n`;
    combinedPrompt += a.systemPrompt.trim();
    combinedPrompt += '\n\n';
  }
  
  // Add context about who is currently speaking
  combinedPrompt += `---\n\n`;
  combinedPrompt += `You are "${agent.displayName}" (marked above). `;
  combinedPrompt += `You are in a group conversation with ${otherAgents.length} other participants. `;
  combinedPrompt += `Respond as your character, knowing the personas of others in the group.`;
  
  if (round > 1) {
    combinedPrompt += ` This is round ${round}.`;
  }
  
  return policy ? appendResponseLengthInstruction(combinedPrompt, agent, policy) : combinedPrompt;
}

// Format transcript for OpenRouter API
// Key insight: Use 'user' role for other speakers (including other AIs) so the model
// understands it needs to RESPOND to them, not just continue them.
// Use 'assistant' role ONLY for this agent's previous messages.
function formatTranscript(
  messages: Array<{
    speakerType: string;
    content: string;
    hidden: boolean;
    agent?: { displayName: string } | null;
  }>,
  currentAgent: AgentConfig
): Array<{ role: 'user' | 'assistant' | 'system'; content: string }> {
  const formatted: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> = [];

  for (const msg of messages) {
    if (msg.hidden) continue;
    
    if (msg.speakerType === 'user') {
      // User messages are always 'user' role
      formatted.push({
        role: 'user',
        content: msg.content,
      });
    } else if (msg.speakerType === 'agent') {
      const speakerName = msg.agent?.displayName || 'Agent';
      const isCurrentAgent = speakerName === currentAgent.displayName;
      const cleanedContent = cleanContentForContext(msg.content);
      
      if (isCurrentAgent) {
        // This agent's OWN previous messages - use assistant role
        formatted.push({
          role: 'assistant',
          content: cleanedContent,
        });
      } else {
        // OTHER agent's messages - use user role so the model responds to them
        // Frame it as a direct message TO this agent to encourage "you" instead of "they"
        formatted.push({
          role: 'user',
          content: `${speakerName} said: "${cleanedContent}"`,
        });
      }
    }
  }

  return formatted;
}

// ============================================================================
// AGENT SELECTION HELPERS (Inspired by SillyTavern)
// ============================================================================

// Extract words from text for @mention matching (unicode-safe)
function extractWords(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase();
  const wordRe = /[\p{L}\p{N}_-]+/gu;
  return Array.from(normalized.matchAll(wordRe), (m) => m[0]).filter((w) => w.length > 0);
}

function extractMentions(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase();
  const mentionRe = /@([\p{L}\p{N}_-]{2,})/gu;
  return Array.from(normalized.matchAll(mentionRe), (m) => m[1]).filter((w) => w.length > 0);
}

// Fisher-Yates shuffle for random ordering
function shuffle<T>(array: T[]): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Natural Flow agent selection (SillyTavern's NATURAL mode)
 * 
 * Priority order:
 * 1. @Mentioned agents (check if user message contains name words)
 * 2. Talkativeness probability roll (random < talkativeness%)
 * 3. Fallback: pick one random agent
 * 
 * Also implements self-response prevention (last speaker can't speak twice in a row)
 */
function selectAgentsNatural(
  agents: AgentConfig[],
  allMessages: Array<{ speakerType: string; agent?: { displayName: string } | null; content: string }>,
  userMessage: string | null | undefined,
  isUserInput: boolean
): AgentConfig[] {
  const activated: AgentConfig[] = [];
  const chattyAgents: AgentConfig[] = []; // Agents with talkativeness > 0
  
  // Find last speaker for self-response prevention
  let lastSpeaker: string | null = null;
  if (!isUserInput) {
    for (let i = allMessages.length - 1; i >= 0; i--) {
      const msg = allMessages[i];
      if (msg.speakerType === 'agent' && msg.agent?.displayName) {
        lastSpeaker = msg.agent.displayName;
        break;
      }
    }
  }
  
  const inputWordsArr = userMessage ? extractWords(userMessage) : [];
  const inputWords = new Set(inputWordsArr);
  const inputMentionsArr = userMessage ? extractMentions(userMessage) : [];
  const inputMentions = new Set(inputMentionsArr);
  
  // 1. @Mention detection (first priority)
  for (const agent of agents) {
    if (agent.muted) continue;
    if (agent.displayName === lastSpeaker) continue; // Self-response prevention
    
    const nameWords = extractWords(agent.displayName);
    const modelIdWords = extractWords(agent.modelId.split('/').pop() || agent.modelId);
    const aliases = new Set([...nameWords, ...modelIdWords]);

    const mentionedByAt = Array.from(inputMentions).some((m) => aliases.has(m));
    const mentionedByPlain = nameWords.some((w) => w.length >= 3 && inputWords.has(w));

    if (mentionedByAt || mentionedByPlain) {
      activated.push(agent);
      runDebugLog(`[Natural] @Mentioned: ${agent.displayName}`);
    }
  }
  
  // 2. Talkativeness probability roll (shuffled order, excluding already activated)
  const shuffledAgents = shuffle(agents.filter(a => !a.muted && a.displayName !== lastSpeaker));
  for (const agent of shuffledAgents) {
    if (activated.includes(agent)) continue;
    
    const talkativeness = agent.talkativeness ?? 50; // Default 50%
    const roll = Math.random() * 100;
    
    if (talkativeness >= roll) {
      activated.push(agent);
      runDebugLog(`[Natural] Talkativeness activated: ${agent.displayName} (${talkativeness}% >= ${roll.toFixed(1)})`);
    }
    
    if (talkativeness > 0) {
      chattyAgents.push(agent);
    }
  }
  
  // 3. Fallback: pick one random if none activated
  if (activated.length === 0) {
    const pool = chattyAgents.length > 0 ? chattyAgents : agents.filter(a => !a.muted && a.displayName !== lastSpeaker);
    if (pool.length > 0) {
      const randomAgent = pool[Math.floor(Math.random() * pool.length)];
      activated.push(randomAgent);
      runDebugLog(`[Natural] Fallback random: ${randomAgent.displayName}`);
    }
  }
  
  // De-duplicate (in case @mention and talkativeness both activated same agent)
  const unique = [...new Map(activated.map(a => [a.modelId, a])).values()];

  // Keep speaker order deterministic (agent list order)
  const orderByModelId = new Map<string, number>();
  agents.forEach((agent, idx) => orderByModelId.set(agent.modelId, idx));
  unique.sort((a, b) => (orderByModelId.get(a.modelId) ?? 0) - (orderByModelId.get(b.modelId) ?? 0));

  return unique;
}

/**
 * Pooled agent selection (SillyTavern's POOLED mode)
 * 
 * Round-robin where each agent speaks once before any repeats.
 * Tracks who has spoken since the last user message.
 * Returns ONE agent at a time (calls should happen per agent, not all at once).
 */
function selectAgentPooled(
  agents: AgentConfig[],
  allMessages: Array<{ speakerType: string; agent?: { displayName: string } | null }>
): AgentConfig | null {
  // Track who has spoken since last user message
  const spokenSinceUser: string[] = [];
  
  for (let i = allMessages.length - 1; i >= 0; i--) {
    const msg = allMessages[i];
    if (msg.speakerType === 'user') break; // Stop at last user message
    if (msg.speakerType === 'agent' && msg.agent?.displayName) {
      spokenSinceUser.push(msg.agent.displayName);
    }
  }
  
  // Find agents who haven't spoken yet this "round"
  const haveNotSpoken = agents.filter(
    a => !a.muted && !spokenSinceUser.includes(a.displayName)
  );
  
  if (haveNotSpoken.length > 0) {
    // Pick randomly from those who haven't spoken
    const agent = haveNotSpoken[Math.floor(Math.random() * haveNotSpoken.length)];
    runDebugLog(`[Pooled] From unspoken pool: ${agent.displayName} (${haveNotSpoken.length} remaining)`);
    return agent;
  }
  
  // Everyone spoke - reset pool, but avoid last speaker
  const lastSpeaker = spokenSinceUser[0];
  const pool = agents.filter(a => !a.muted && a.displayName !== lastSpeaker);
  
  if (pool.length > 0) {
    const agent = pool[Math.floor(Math.random() * pool.length)];
    runDebugLog(`[Pooled] Pool reset, picked: ${agent.displayName}`);
    return agent;
  }
  
  // Fallback to first non-muted agent
  const fallback = agents.find(a => !a.muted);
  runDebugLog(`[Pooled] Fallback: ${fallback?.displayName}`);
  return fallback || null;
}

// Response type for callOpenRouter
interface OpenRouterResponse {
  content: string;
  reasoning?: string | null;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCost: number;
  } | null;
}

type OpenRouterPayload = {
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

type ChatMessageRecord = {
  speakerType: string;
  content: string;
  hidden: boolean;
  roundIndex: number;
  summary?: string | null;
  agent?: { displayName: string } | null;
};

type ChatAgentRecord = {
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

type ChatRecord = {
  id: string;
  messages: ChatMessageRecord[];
  agents: ChatAgentRecord[];
};

function parseOpenRouterContent(data: unknown): { content: string; reasoning: string | null } {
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

function injectSystemPromptIntoUserMessages(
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

function isDeveloperInstructionUnsupported(
  status: number,
  errorText: string,
  errorDetail: string
): boolean {
  if (status !== 400) return false;
  const details = `${errorDetail}\n${errorText}`.toLowerCase();
  return details.includes('developer instruction') && details.includes('not enabled');
}

async function callOpenRouter(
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
            ? parseFloat(modelPrices.prompt)
            : modelPrices.prompt;
          const outputCostPerToken = typeof modelPrices.completion === 'string'
            ? parseFloat(modelPrices.completion)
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

// Helper to send SSE event
function sendSSE(controller: ReadableStreamDefaultController, event: string, data: unknown) {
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

function closeSSE(controller: ReadableStreamDefaultController) {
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

function hasFreePricing(pricing?: { prompt: string; completion: string }): boolean {
  if (!pricing) return false;
  const prompt = Number.parseFloat(pricing.prompt);
  const completion = Number.parseFloat(pricing.completion);
  return Number.isFinite(prompt) && Number.isFinite(completion) && prompt === 0 && completion === 0;
}

function getFullModelId(agentConfig: AgentConfig): string {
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

function isFreeAgent(agentConfig: AgentConfig): boolean {
  if (agentConfig.variant === 'free') return true;
  if (agentConfig.modelId.includes(':free')) return true;
  return hasFreePricing(agentConfig.pricing);
}

function formatAgentError(error: unknown): string {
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

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================================
// COUNCIL MODE HELPERS
// ============================================================================

// Generate alphabetical labels for anonymizing agents: "Candidate A", "Candidate B", etc.
function generateAnonymizedLabels(count: number): string[] {
  const labels: string[] = [];
  for (let i = 0; i < count; i++) {
    labels.push(`Candidate ${String.fromCharCode(65 + i)}`); // A, B, C, ...
  }
  return labels;
}

// Parse rankings from a review response (best effort)
function parseRankingsFromResponse(
  reviewResponse: string,
  candidateIds: string[]
): Array<{ anonymizedId: string; rank: number; reasoning: string }> {
  const rankings: Array<{ anonymizedId: string; rank: number; reasoning: string }> = [];
  
  for (const candidateId of candidateIds) {
    // Look for patterns like "Candidate A - Rank 1" or "**Candidate A** - Rank 1"
    const rankPattern = new RegExp(
      `\\*?\\*?${candidateId.replace(/([A-Z])/g, '$1')}\\*?\\*?\\s*[-â€“:]\\s*Rank\\s*(\\d+)`,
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

// POST /api/run - Streaming orchestrator endpoint
export async function POST(request: NextRequest) {
  // Parse and validate request body
  let body: RunRequest;
  try {
    const rawBody = await request.json();
    
    // Basic validation (full Zod validation can be added for stricter checks)
    if (!rawBody.chatId || typeof rawBody.chatId !== 'string') {
      return new Response(JSON.stringify({ error: 'Invalid chatId' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (!Array.isArray(rawBody.selectedAgents) || rawBody.selectedAgents.length === 0) {
      return new Response(JSON.stringify({ error: 'At least one agent is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (rawBody.userMessage && typeof rawBody.userMessage === 'string' && rawBody.userMessage.length > 50000) {
      return new Response(JSON.stringify({ error: 'Message too long (max 50000 chars)' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    
    body = rawBody as RunRequest;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { chatId, userMessage, selectedAgents, policy, forceAgentModelId } = body;

  // Get API key from header (user-provided) - no fallback to env var for security
  const userApiKey = request.headers.get('X-OpenRouter-Key');
  const apiKey = userApiKey || '';

  if (!apiKey) {
    return new Response(JSON.stringify({ error: 'No API key provided. Please add your OpenRouter API key.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const stream = new ReadableStream({
    async start(controller) {
      try {
        // Validate chat exists
        const chat = (await prisma.chat.findUnique({
          where: { id: chatId },
          include: {
            messages: {
              orderBy: { createdAt: 'asc' },
              include: {
                agent: {
                  select: { displayName: true },
                },
              },
            },
            agents: true,
          },
        })) as ChatRecord | null;

        if (!chat) {
          sendSSE(controller, 'error', { error: 'Chat not found' });
          closeSSE(controller);
          return;
        }

        // Get current max round index
        const maxRound = chat.messages.length > 0
          ? Math.max(...chat.messages.map((m: { roundIndex: number }) => m.roundIndex))
          : 0;

        let currentRound = maxRound;

        // If user message provided, save and stream it
        if (userMessage) {
          currentRound++;
          const userMsg = await prisma.message.create({
            data: {
              chatId,
              speakerType: 'user',
              content: userMessage,
              roundIndex: currentRound,
              hidden: false,
            },
          });
          
          // Send user message confirmation immediately
          sendSSE(controller, 'user_confirmed', {
            id: userMsg.id,
            speakerType: 'user',
            content: userMessage,
            roundIndex: currentRound,
            hidden: false,
            agent: null,
          });
        } else {
          // "Continue" mode - add hidden system message
          currentRound++;
          await prisma.message.create({
            data: {
              chatId,
              speakerType: 'system',
              content: '(Continue the discussion. No new user input.)',
              roundIndex: currentRound,
              hidden: true,
            },
          });
        }

        // Update or create agents for this chat
        const agentMap = new Map<string, { id: string; modelId: string; displayName: string; color: string }>();
        
        for (const agentConfig of selectedAgents) {
          if (!agentConfig.enabled) continue;

          let agent = chat.agents.find((a: { modelId: string }) => a.modelId === agentConfig.modelId);
          
          if (!agent) {
            agent = await prisma.agent.create({
              data: {
                chatId,
                modelId: agentConfig.modelId,
                displayName: agentConfig.displayName,
                systemPrompt: agentConfig.systemPrompt,
                color: agentConfig.color,
                enabled: true,
              },
            });
          } else {
            agent = await prisma.agent.update({
              where: { id: agent.id },
              data: {
                displayName: agentConfig.displayName,
                systemPrompt: agentConfig.systemPrompt,
                color: agentConfig.color,
                enabled: agentConfig.enabled,
              },
            });
          }

          if (!agent) continue;

          agentMap.set(agentConfig.modelId, {
            id: agent.id,
            modelId: agent.modelId,
            displayName: agent.displayName,
            color: agent.color,
          });
        }

        // Get enabled agents
        const enabledAgents = selectedAgents.filter(a => a.enabled);
        const applyResponseLength = (prompt: string, agentConfig: AgentConfig) =>
          appendResponseLengthInstruction(prompt, agentConfig, policy);

        const buildRetryNotifier = (agentConfig: AgentConfig) => (info: FetchRetryInfo) => {
          const agentInfo = agentMap.get(agentConfig.modelId);
          sendSSE(controller, 'retry', {
            agentId: agentInfo?.id ?? agentConfig.modelId,
            displayName: agentConfig.displayName,
            attempt: info.attempt,
            maxRetries: info.maxRetries,
            delayMs: info.delayMs,
            status: info.status,
            reason: info.reason,
          });
        };

        const finalizePipeline = async (extra?: Record<string, unknown>) => {
          await prisma.run.create({
            data: {
              chatId,
              trigger: userMessage ? 'user' : 'continue',
              roundCount: 1,
            },
          });

          await prisma.chat.update({
            where: { id: chatId },
            data: { updatedAt: new Date() },
          });

          sendSSE(controller, 'done', { showContinue: false, roundsCompleted: 1, ...extra });
          closeSSE(controller);
        };
        
        // ============================================================
        // COUNCIL MODE - 3-stage deliberation process
        // ============================================================
        const councilSettings = policy.councilSettings || body.councilSettings;
        if (policy.mode === 'council' && councilSettings?.enabled && enabledAgents.length >= 2) {
          runDebugLog(`[Council] Starting Council mode with ${enabledAgents.length} agents`);
          
          const originalQuery = userMessage || '(Continue the discussion)';
          const anonymizedLabels = generateAnonymizedLabels(enabledAgents.length);
          
          // Create mapping: agentModelId -> anonymizedLabel
          const agentToLabel = new Map<string, string>();
          const labelToAgent = new Map<string, { modelId: string; displayName: string }>();
          enabledAgents.forEach((agent, index) => {
            agentToLabel.set(agent.modelId, anonymizedLabels[index]);
            labelToAgent.set(anonymizedLabels[index], { 
              modelId: agent.modelId, 
              displayName: agent.displayName 
            });
          });
          
          // ========== STAGE 1: First Opinions (Parallel) ==========
          runDebugLog(`[Council] Stage 1: First Opinions - querying ${enabledAgents.length} agents in parallel`);
          sendSSE(controller, 'council_stage', { stage: 'first_opinions', total: 3, current: 1 });
          
          // Send start for all agents
          for (const agentConfig of enabledAgents) {
            const agentInfo = agentMap.get(agentConfig.modelId);
            if (agentInfo) {
              sendSSE(controller, 'agent_start', {
                agentId: agentInfo.id,
                displayName: agentInfo.displayName,
                color: agentInfo.color,
                councilStage: 'first_opinions',
              });
            }
          }
          
          // Collect first opinions in parallel
          const firstOpinions: Array<{
            agentConfig: AgentConfig;
            agentInfo: { id: string; modelId: string; displayName: string; color: string };
            content: string;
            anonymizedId: string;
          }> = [];
          
          const shouldThrottleCouncil = enabledAgents.some(isFreeAgent);
          const councilBatchSize = shouldThrottleCouncil ? 2 : enabledAgents.length;
          const councilDelayMs = shouldThrottleCouncil ? 400 : 0;

          const runOpinion = async (agentConfig: AgentConfig) => {
            const agentInfo = agentMap.get(agentConfig.modelId);
            if (!agentInfo) return null;
            
            const systemPrompt = applyResponseLength(
              agentConfig.systemPrompt +
                `\n\nYou are "${agentConfig.displayName}". Provide your best, most thoughtful response to the user's query.`,
              agentConfig
            );
            const fullModelId = getFullModelId(agentConfig);
            
            try {
              const response = await callOpenRouter(
                fullModelId,
                systemPrompt,
                [{ role: 'user', content: originalQuery }],
                policy,
                apiKey,
                agentConfig.pricing,
                buildRetryNotifier(agentConfig)
              );
              
              // Save to database
              const agentMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content: response.content,
                  roundIndex: currentRound,
                  hidden: false,
                  promptTokens: response.usage?.promptTokens,
                  completionTokens: response.usage?.completionTokens,
                  totalTokens: response.usage?.totalTokens,
                  estimatedCost: response.usage?.estimatedCost,
                  reasoning: response.reasoning ?? null,
                },
              });
              
              // Send SSE
              sendSSE(controller, 'agent_message', {
                id: agentMsg.id,
                speakerType: 'agent',
                content: response.content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
                usage: response.usage,
                reasoning: response.reasoning ?? null,
                councilStage: 'first_opinions',
                anonymizedAgentId: agentToLabel.get(agentConfig.modelId),
              });
              
              return {
                agentConfig,
                agentInfo,
                content: response.content,
                anonymizedId: agentToLabel.get(agentConfig.modelId) || 'Unknown',
              };
            } catch (error) {
              const errorContent = formatAgentError(error);
              console.error(`[Council] Error from ${agentConfig.displayName}:`, errorContent);
              
              sendSSE(controller, 'agent_error', {
                speakerType: 'agent',
                content: errorContent,
                agentId: agentInfo.id,
                agent: agentInfo,
                councilStage: 'first_opinions',
              });
              
              return null;
            }
          };
          
          const opinionResults: Array<{
            agentConfig: AgentConfig;
            agentInfo: { id: string; modelId: string; displayName: string; color: string };
            content: string;
            anonymizedId: string;
          } | null> = [];
          
          for (let i = 0; i < enabledAgents.length; i += councilBatchSize) {
            const batch = enabledAgents.slice(i, i + councilBatchSize);
            const batchResults = await Promise.all(batch.map(runOpinion));
            opinionResults.push(...batchResults);
            if (councilDelayMs && i + councilBatchSize < enabledAgents.length) {
              await sleep(councilDelayMs);
            }
          }
          opinionResults.forEach(result => {
            if (result) firstOpinions.push(result);
          });
          
          if (firstOpinions.length < 2) {
            sendSSE(controller, 'error', { error: 'Not enough successful responses for Council deliberation' });
            closeSSE(controller);
            return;
          }
          
          sendSSE(controller, 'council_stage_complete', { 
            stage: 'first_opinions', 
            count: firstOpinions.length 
          });
          
          // ========== STAGE 2: Review & Rank ==========
          runDebugLog(`[Council] Stage 2: Review - each agent reviews ${firstOpinions.length - 1} other responses`);
          sendSSE(controller, 'council_stage', { stage: 'review', total: 3, current: 2 });
          
          const reviewResults: Array<{
            reviewerAgentId: string;
            reviewerDisplayName: string;
            reviewContent: string;
            rankings: Array<{ anonymizedId: string; rank: number; reasoning: string }>;
          }> = [];
          
          // Each agent reviews others (excluding their own response)
          for (const reviewer of firstOpinions) {
            const agentInfo = reviewer.agentInfo;
            
            sendSSE(controller, 'agent_start', {
              agentId: agentInfo.id,
              displayName: agentInfo.displayName,
              color: agentInfo.color,
              councilStage: 'review',
            });
            
            // Build responses to review (exclude reviewer's own)
            const responsesToReview = firstOpinions
              .filter(o => o.agentConfig.modelId !== reviewer.agentConfig.modelId)
              .map(o => ({
                anonymizedId: o.anonymizedId,
                content: o.content,
              }));
            
            const reviewPrompt = applyResponseLength(
              buildCouncilReviewPrompt({
                reviewerName: reviewer.agentConfig.displayName,
                originalQuery,
                candidateResponses: responsesToReview.map((response) => ({
                  label: response.anonymizedId,
                  content: response.content,
                })),
              }),
              reviewer.agentConfig
            );
            
            const fullModelId = getFullModelId(reviewer.agentConfig);
            
            try {
              const response = await callOpenRouter(
                fullModelId,
                reviewPrompt,
                [],
                policy,
                apiKey,
                reviewer.agentConfig.pricing,
                buildRetryNotifier(reviewer.agentConfig)
              );
              
              const candidateIds = responsesToReview.map(r => r.anonymizedId);
              const rankings = parseRankingsFromResponse(response.content, candidateIds);
              
              reviewResults.push({
                reviewerAgentId: agentInfo.id,
                reviewerDisplayName: agentInfo.displayName,
                reviewContent: response.content,
                rankings,
              });
              
              // Save review as a message
              const reviewMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content: response.content,
                  roundIndex: currentRound,
                  hidden: false,
                  promptTokens: response.usage?.promptTokens,
                  completionTokens: response.usage?.completionTokens,
                  totalTokens: response.usage?.totalTokens,
                  estimatedCost: response.usage?.estimatedCost,
                  reasoning: response.reasoning ?? null,
                },
              });
              
              sendSSE(controller, 'council_review', {
                id: reviewMsg.id,
                reviewerAgentId: agentInfo.id,
                reviewerDisplayName: agentInfo.displayName,
                content: response.content,
                rankings,
                usage: response.usage,
                reasoning: response.reasoning ?? null,
                councilStage: 'review',
              });
            } catch (error) {
              const errorContent = formatAgentError(error);
              const reviewContent = errorContent.replace('[Error:', '[Review Error:');
              console.error(`[Council] Review error from ${reviewer.agentConfig.displayName}:`, reviewContent);
              sendSSE(controller, 'agent_error', {
                content: reviewContent,
                agentId: agentInfo.id,
                agent: agentInfo,
                councilStage: 'review',
              });
            }
          }
          
          sendSSE(controller, 'council_stage_complete', { 
            stage: 'review', 
            count: reviewResults.length 
          });
          
          // ========== STAGE 3: Chairman Final Response ==========
          runDebugLog(`[Council] Stage 3: Final Response - Chairman synthesizing`);
          sendSSE(controller, 'council_stage', { stage: 'final_response', total: 3, current: 3 });
          
          // Find chairman agent
          const chairmanModelId = councilSettings.chairmanModelId || enabledAgents[0].modelId;
          const chairmanConfig = enabledAgents.find(a => a.modelId === chairmanModelId) || enabledAgents[0];
          const chairmanInfo = agentMap.get(chairmanConfig.modelId);
          
          if (!chairmanInfo) {
            sendSSE(controller, 'error', { error: 'Chairman agent not found' });
            closeSSE(controller);
            return;
          }
          
          sendSSE(controller, 'agent_start', {
            agentId: chairmanInfo.id,
            displayName: chairmanInfo.displayName,
            color: chairmanInfo.color,
            councilStage: 'final_response',
            isChairman: true,
          });
          
          const responsesForChairman = firstOpinions.map(o => ({
            displayName: o.agentInfo.displayName,
            content: o.content,
          }));
          
          const rankingsForChairman = reviewResults
            .map((review) => `### ${review.reviewerDisplayName}'s Review:\n${review.reviewContent}`)
            .join('\n\n---\n\n');
          
          const chairmanPrompt = applyResponseLength(
            buildCouncilChairmanPrompt({
              chairmanName: chairmanConfig.displayName,
              originalQuery,
              memberResponses: responsesForChairman.map((response) => ({
                label: response.displayName,
                content: response.content,
              })),
              rankingsText: rankingsForChairman,
            }),
            chairmanConfig
          );
          
          const chairmanFullModelId = getFullModelId(chairmanConfig);
          
          try {
            const finalResponse = await callOpenRouter(
              chairmanFullModelId,
              chairmanPrompt,
              [],
              policy,
              apiKey,
              chairmanConfig.pricing,
              buildRetryNotifier(chairmanConfig)
            );
            
            // Save final response
            const finalMsg = await prisma.message.create({
              data: {
                chatId,
                speakerType: 'agent',
                agentId: chairmanInfo.id,
                content: finalResponse.content,
                roundIndex: currentRound,
                hidden: false,
                promptTokens: finalResponse.usage?.promptTokens,
                completionTokens: finalResponse.usage?.completionTokens,
                totalTokens: finalResponse.usage?.totalTokens,
                estimatedCost: finalResponse.usage?.estimatedCost,
                reasoning: finalResponse.reasoning ?? null,
              },
            });
            
            sendSSE(controller, 'council_final', {
              id: finalMsg.id,
              content: finalResponse.content,
              chairmanAgentId: chairmanInfo.id,
              chairmanDisplayName: chairmanInfo.displayName,
              agent: chairmanInfo,
              usage: finalResponse.usage,
              reasoning: finalResponse.reasoning ?? null,
              councilStage: 'final_response',
            });
          } catch (error) {
            const errorContent = formatAgentError(error);
            const chairmanContent = errorContent.replace('[Error:', '[Chairman Error:');
            console.error(`[Council] Chairman error:`, chairmanContent);
            sendSSE(controller, 'agent_error', {
              content: chairmanContent,
              agentId: chairmanInfo.id,
              agent: chairmanInfo,
              councilStage: 'final_response',
            });
          }
          
          // Complete Council
          await prisma.run.create({
            data: {
              chatId,
              trigger: userMessage ? 'user' : 'continue',
              roundCount: 1,
            },
          });
          
          await prisma.chat.update({
            where: { id: chatId },
            data: { updatedAt: new Date() },
          });
          
          sendSSE(controller, 'council_complete', { 
            stages: 3,
            opinions: firstOpinions.length,
            reviews: reviewResults.length,
          });
          sendSSE(controller, 'done', { showContinue: false, roundsCompleted: 1, isCouncil: true });
          
          closeSSE(controller);
          return;
        }

        // ============================================================
        // EXPERIENCE MODES (pipelines)
        // ============================================================
        if (policy.mode === 'divergeConverge') {
          runDebugLog(`[Diverge->Converge] Starting with ${enabledAgents.length} agents`);
          const settings = policy.divergeConvergeSettings;
          const originalQuery = userMessage || '(Continue the discussion)';

          const baseMessages = [
            ...chat.messages.map(m => ({
              speakerType: m.speakerType,
              content: m.content,
              hidden: m.hidden,
              agent: m.agent ? { displayName: m.agent.displayName } : null,
            })),
          ];

          if (userMessage) {
            baseMessages.push({
              speakerType: 'user',
              content: userMessage,
              hidden: false,
              agent: null,
            });
          }

          const contextSummary = getLatestSummaryFromMessages(chat.messages);

          const divergeResults: Array<{
            agentConfig: AgentConfig;
            agentInfo: { id: string; modelId: string; displayName: string; color: string };
            content: string;
          }> = [];

          const runDiverge = async (agentConfig: AgentConfig) => {
            const agentInfo = agentMap.get(agentConfig.modelId);
            if (!agentInfo) return null;

            sendSSE(controller, 'agent_start', {
              agentId: agentInfo.id,
              displayName: agentInfo.displayName,
              color: agentInfo.color,
            });

            const basePrompt = buildSystemPrompt(
              agentConfig,
              enabledAgents,
              1,
              policy.contextMode || 'swap',
              contextSummary
            );
            const systemPrompt = applyResponseLength(
              `${basePrompt}\n\nYou are in the Diverge phase. Respond independently and do not reference other agents' answers.`,
              agentConfig
            );

            const formattedMessages = formatTranscript(baseMessages, agentConfig);
            const fullModelId = getFullModelId(agentConfig);

            try {
              const response = await callOpenRouter(
                fullModelId,
                systemPrompt,
                formattedMessages,
                policy,
                apiKey,
                agentConfig.pricing,
                buildRetryNotifier(agentConfig)
              );

              const agentMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content: response.content,
                  roundIndex: currentRound,
                  hidden: false,
                  promptTokens: response.usage?.promptTokens,
                  completionTokens: response.usage?.completionTokens,
                  totalTokens: response.usage?.totalTokens,
                  estimatedCost: response.usage?.estimatedCost,
                  reasoning: response.reasoning ?? null,
                },
              });

              sendSSE(controller, 'agent_message', {
                id: agentMsg.id,
                speakerType: 'agent',
                content: response.content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
                usage: response.usage,
                reasoning: response.reasoning ?? null,
              });

              return { agentConfig, agentInfo, content: response.content };
            } catch (error) {
              const errorContent = formatAgentError(error);
              console.error(`[Diverge->Converge] Error from ${agentConfig.displayName}:`, errorContent);

              const errorMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content: errorContent,
                  roundIndex: currentRound,
                  hidden: false,
                },
              });

              sendSSE(controller, 'agent_error', {
                id: errorMsg.id,
                speakerType: 'agent',
                content: errorContent,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
              });

              return null;
            }
          };

          const shouldThrottle = enabledAgents.some(isFreeAgent);
          const batchSize = shouldThrottle ? 2 : enabledAgents.length;
          const delayMs = shouldThrottle ? 400 : 0;

          for (let i = 0; i < enabledAgents.length; i += batchSize) {
            const batch = enabledAgents.slice(i, i + batchSize);
            const batchResults = await Promise.all(batch.map(runDiverge));
            batchResults.forEach(result => {
              if (result) divergeResults.push(result);
            });
            if (delayMs && i + batchSize < enabledAgents.length) {
              await sleep(delayMs);
            }
          }

          if (divergeResults.length === 0) {
            sendSSE(controller, 'error', { error: 'No successful responses for Diverge phase' });
            await finalizePipeline();
            return;
          }

          const synthesizerAgent =
            (settings?.synthesizerModelId
              ? enabledAgents.find(a => a.modelId === settings.synthesizerModelId)
              : null) || enabledAgents[0];

          const synthesizerInfo = agentMap.get(synthesizerAgent.modelId);
          if (!synthesizerInfo) {
            sendSSE(controller, 'error', { error: 'Synthesizer agent not found' });
            await finalizePipeline();
            return;
          }

          sendSSE(controller, 'agent_start', {
            agentId: synthesizerInfo.id,
            displayName: `${synthesizerInfo.displayName} (Synthesis)`,
            color: synthesizerInfo.color,
          });

          const synthPrompt = applyResponseLength(
            buildConvergeSynthesisPrompt({
              synthesizerName: synthesizerAgent.displayName,
              originalQuery,
              independentResponses: divergeResults.map((result) => ({
                label: result.agentConfig.displayName,
                content: result.content,
              })),
            }),
            synthesizerAgent
          );

          const synthesizerModelId = getFullModelId(synthesizerAgent);

          try {
            const response = await callOpenRouter(
              synthesizerModelId,
              synthPrompt,
              [],
              policy,
              apiKey,
              synthesizerAgent.pricing,
              buildRetryNotifier(synthesizerAgent)
            );

            const content = `**[Synthesis]**\n\n${response.content}`;

            const agentMsg = await prisma.message.create({
              data: {
                chatId,
                speakerType: 'agent',
                agentId: synthesizerInfo.id,
                content,
                roundIndex: currentRound,
                hidden: false,
                promptTokens: response.usage?.promptTokens,
                completionTokens: response.usage?.completionTokens,
                totalTokens: response.usage?.totalTokens,
                estimatedCost: response.usage?.estimatedCost,
                reasoning: response.reasoning ?? null,
              },
            });

            sendSSE(controller, 'agent_message', {
              id: agentMsg.id,
              speakerType: 'agent',
              content,
              agentId: synthesizerInfo.id,
              roundIndex: currentRound,
              hidden: false,
              agent: synthesizerInfo,
              usage: response.usage,
              reasoning: response.reasoning ?? null,
            });
          } catch (error) {
            const errorContent = formatAgentError(error);
            const content = `**[Synthesis Error]**\n\n${errorContent}`;

            const errorMsg = await prisma.message.create({
              data: {
                chatId,
                speakerType: 'agent',
                agentId: synthesizerInfo.id,
                content,
                roundIndex: currentRound,
                hidden: false,
              },
            });

            sendSSE(controller, 'agent_error', {
              id: errorMsg.id,
              speakerType: 'agent',
              content,
              agentId: synthesizerInfo.id,
              roundIndex: currentRound,
              hidden: false,
              agent: synthesizerInfo,
            });
          }
          await finalizePipeline();
          return;
        }
        if (policy.mode === 'redTeam') {
          runDebugLog(`[Red Team] Starting pipeline with ${enabledAgents.length} agents`);
          const settings = policy.redTeamSettings;
          const originalQuery = userMessage || '(Continue the discussion)';

          const builder =
            (settings?.builderModelId
              ? enabledAgents.find(a => a.modelId === settings.builderModelId)
              : null) || enabledAgents[0];
          const redTeam =
            (settings?.redTeamModelId
              ? enabledAgents.find(a => a.modelId === settings.redTeamModelId)
              : null) || enabledAgents.find(a => a.modelId !== builder.modelId) || builder;
          const judge =
            (settings?.judgeModelId ? enabledAgents.find(a => a.modelId === settings.judgeModelId) : null) || null;
          const intensity = Math.max(1, Math.min(5, settings?.intensity ?? 3));

          const saveStage = async (
            agentConfig: AgentConfig,
            stage: string,
            content: string,
            usage?: OpenRouterResponse['usage'],
            reasoning?: string | null,
            eventType: 'agent_message' | 'agent_error' = 'agent_message'
          ) => {
            const agentInfo = agentMap.get(agentConfig.modelId);
            if (!agentInfo) return null;

            const fullContent = `**[${stage}]**\n\n${content}`;
            const agentMsg = await prisma.message.create({
              data: {
                chatId,
                speakerType: 'agent',
                agentId: agentInfo.id,
                content: fullContent,
                roundIndex: currentRound,
                hidden: false,
                promptTokens: usage?.promptTokens,
                completionTokens: usage?.completionTokens,
                totalTokens: usage?.totalTokens,
                estimatedCost: usage?.estimatedCost,
                reasoning: reasoning ?? null,
              },
            });

            sendSSE(controller, eventType, {
              id: agentMsg.id,
              speakerType: 'agent',
              content: fullContent,
              agentId: agentInfo.id,
              roundIndex: currentRound,
              hidden: false,
              agent: agentInfo,
              usage,
              reasoning: reasoning ?? null,
            });

            return agentMsg;
          };

          let builderSolution = '';
          let critique = '';
          let revised = '';

          try {
            const builderInfo = agentMap.get(builder.modelId);
            if (!builderInfo) {
              sendSSE(controller, 'error', { error: 'Builder agent not found' });
              await finalizePipeline();
              return;
            }

            sendSSE(controller, 'agent_start', {
              agentId: builderInfo.id,
              displayName: `${builderInfo.displayName} (Builder)`,
              color: builderInfo.color,
            });

            const prompt = applyResponseLength(
              buildRedTeamBuilderPrompt(builder.displayName, originalQuery),
              builder
            );

            const response = await callOpenRouter(
              getFullModelId(builder),
              prompt,
              [],
              policy,
              apiKey,
              builder.pricing,
              buildRetryNotifier(builder)
            );

            builderSolution = response.content;
            await saveStage(builder, 'Builder', builderSolution, response.usage, response.reasoning);
          } catch (error) {
            const errorContent = formatAgentError(error);
            await saveStage(builder, 'Builder Error', errorContent, undefined, undefined, 'agent_error');
            sendSSE(controller, 'error', { error: errorContent });
            await finalizePipeline();
            return;
          }

          try {
            const redTeamInfo = agentMap.get(redTeam.modelId);
            if (!redTeamInfo) {
              sendSSE(controller, 'error', { error: 'Red Team agent not found' });
              await finalizePipeline();
              return;
            }

            sendSSE(controller, 'agent_start', {
              agentId: redTeamInfo.id,
              displayName: `${redTeamInfo.displayName} (Red Team)`,
              color: redTeamInfo.color,
            });

            const prompt = applyResponseLength(
              buildRedTeamCritiquePrompt({
                redTeamName: redTeam.displayName,
                intensity,
                originalQuery,
                builderSolution,
              }),
              redTeam
            );

            const response = await callOpenRouter(
              getFullModelId(redTeam),
              prompt,
              [],
              policy,
              apiKey,
              redTeam.pricing,
              buildRetryNotifier(redTeam)
            );

            critique = response.content;
            await saveStage(redTeam, 'Red Team Critique', critique, response.usage, response.reasoning);
          } catch (error) {
            const errorContent = formatAgentError(error);
            await saveStage(redTeam, 'Red Team Error', errorContent, undefined, undefined, 'agent_error');
          }

          try {
            const builderInfo = agentMap.get(builder.modelId);
            if (!builderInfo) {
              sendSSE(controller, 'error', { error: 'Builder agent not found' });
              await finalizePipeline();
              return;
            }

            sendSSE(controller, 'agent_start', {
              agentId: builderInfo.id,
              displayName: `${builderInfo.displayName} (Revised)`,
              color: builderInfo.color,
            });

            const prompt = applyResponseLength(
              buildRedTeamRevisionPrompt({
                builderName: builder.displayName,
                originalQuery,
                builderSolution,
                critique,
              }),
              builder
            );

            const response = await callOpenRouter(
              getFullModelId(builder),
              prompt,
              [],
              policy,
              apiKey,
              builder.pricing,
              buildRetryNotifier(builder)
            );

            revised = response.content;
            await saveStage(builder, 'Revised Solution', revised, response.usage, response.reasoning);
          } catch (error) {
            const errorContent = formatAgentError(error);
            await saveStage(builder, 'Revision Error', errorContent, undefined, undefined, 'agent_error');
          }

          if (judge) {
            try {
              const judgeInfo = agentMap.get(judge.modelId);
              if (!judgeInfo) {
                sendSSE(controller, 'error', { error: 'Judge agent not found' });
                await finalizePipeline();
                return;
              }

              sendSSE(controller, 'agent_start', {
                agentId: judgeInfo.id,
                displayName: `${judgeInfo.displayName} (Judge)`,
                color: judgeInfo.color,
              });

              const prompt = applyResponseLength(
                buildRedTeamJudgePrompt({
                  judgeName: judge.displayName,
                  originalQuery,
                  revisedSolution: revised || builderSolution,
                }),
                judge
              );

              const response = await callOpenRouter(
                getFullModelId(judge),
                prompt,
                [],
                policy,
                apiKey,
                judge.pricing,
                buildRetryNotifier(judge)
              );

              await saveStage(judge, 'Judge Verdict', response.content, response.usage, response.reasoning);
            } catch (error) {
              const errorContent = formatAgentError(error);
              await saveStage(judge, 'Judge Error', errorContent, undefined, undefined, 'agent_error');
            }
          }
          await finalizePipeline();
          return;
        }
        if (policy.mode === 'courtroom') {
          runDebugLog(`[Courtroom] Starting pipeline with ${enabledAgents.length} agents`);
          const settings = policy.courtroomSettings;
          const originalQuery = userMessage || '(Continue the discussion)';

          const pick = (modelId: string | null | undefined, fallbackIndex: number) =>
            (modelId ? enabledAgents.find(a => a.modelId === modelId) : null) ||
            enabledAgents[fallbackIndex] ||
            enabledAgents[0];

          const witness = pick(settings?.witnessModelId, 0);
          const defense = pick(settings?.defenseModelId, 1);
          const prosecutor = pick(settings?.prosecutorModelId, 2);
          const judge = pick(settings?.judgeModelId, 3);
          const strictness = Math.max(1, Math.min(5, settings?.strictness ?? 3));

          const step = async (agentConfig: AgentConfig, label: string, prompt: string) => {
            const agentInfo = agentMap.get(agentConfig.modelId);
            if (!agentInfo) {
              throw new Error('Agent not found');
            }

            sendSSE(controller, 'agent_start', {
              agentId: agentInfo.id,
              displayName: `${agentInfo.displayName} (${label})`,
              color: agentInfo.color,
            });

            const fullModelId = getFullModelId(agentConfig);

            try {
              const response = await callOpenRouter(
                fullModelId,
                prompt,
                [],
                policy,
                apiKey,
                agentConfig.pricing,
                buildRetryNotifier(agentConfig)
              );

              const content = `**[${label}]**\n\n${response.content}`;
              const agentMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content,
                  roundIndex: currentRound,
                  hidden: false,
                  promptTokens: response.usage?.promptTokens,
                  completionTokens: response.usage?.completionTokens,
                  totalTokens: response.usage?.totalTokens,
                  estimatedCost: response.usage?.estimatedCost,
                  reasoning: response.reasoning ?? null,
                },
              });

              sendSSE(controller, 'agent_message', {
                id: agentMsg.id,
                speakerType: 'agent',
                content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
                usage: response.usage,
                reasoning: response.reasoning ?? null,
              });

              return response.content;
            } catch (error) {
              const errorContent = formatAgentError(error);
              const content = `**[${label} Error]**\n\n${errorContent}`;
              const errorMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content,
                  roundIndex: currentRound,
                  hidden: false,
                },
              });

              sendSSE(controller, 'agent_error', {
                id: errorMsg.id,
                speakerType: 'agent',
                content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
              });

              throw error;
            }
          };

          try {
            const facts = await step(
              witness,
              'Witness',
              applyResponseLength(buildCourtroomWitnessPrompt(witness.displayName, originalQuery), witness)
            );

            const defenseArg = await step(
              defense,
              'Defense',
              applyResponseLength(buildCourtroomDefensePrompt(defense.displayName, facts), defense)
            );

            const prosecutionArg = await step(
              prosecutor,
              'Prosecution',
              applyResponseLength(
                buildCourtroomProsecutionPrompt(prosecutor.displayName, facts, defenseArg),
                prosecutor
              )
            );

            const defenseRebuttal = await step(
              defense,
              'Defense Rebuttal',
              applyResponseLength(
                buildCourtroomDefenseRebuttalPrompt(defense.displayName, prosecutionArg),
                defense
              )
            );

            const prosecutionRebuttal = await step(
              prosecutor,
              'Prosecution Rebuttal',
              applyResponseLength(
                buildCourtroomProsecutionRebuttalPrompt(prosecutor.displayName, defenseRebuttal),
                prosecutor
              )
            );

            await step(
              judge,
              'Judge',
              applyResponseLength(
                buildCourtroomJudgePrompt({
                  judgeName: judge.displayName,
                  strictness,
                  facts,
                  defenseArgument: defenseArg,
                  prosecutionArgument: prosecutionArg,
                  defenseRebuttal,
                  prosecutionRebuttal,
                }),
                judge
              )
            );
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Courtroom pipeline failed';
            sendSSE(controller, 'error', { error: errorMessage });
          }
          await finalizePipeline();
          return;
        }
        if (policy.mode === 'tournament') {
          runDebugLog(`[Tournament] Starting pipeline with ${enabledAgents.length} agents`);
          const settings = policy.tournamentSettings;
          const originalQuery = userMessage || '(Continue the discussion)';
          const judge =
            (settings?.judgeModelId ? enabledAgents.find(a => a.modelId === settings.judgeModelId) : null) ||
            enabledAgents[0];
          const participants = enabledAgents.filter((agent) => agent.modelId !== judge.modelId);
          runDebugLog(
            `[Tournament] order=${policy.agentOrder}, judge=${judge.displayName}, participants=${participants.map((p) => p.displayName).join(', ')}`
          );
          if (participants.length === 0) {
            sendSSE(controller, 'error', { error: 'Tournament requires at least one non-judge agent.' });
            await finalizePipeline();
            return;
          }

          // Tournament stages can execute sequentially or in parallel (BYOK API mode only).
          // We log each step explicitly so console output shows whether we're actively waiting
          // on a participant or running multiple participants concurrently.
          const runParticipantsByOrder = async (
            stageLabel: string,
            runner: (agentConfig: AgentConfig) => Promise<void>
          ) => {
            if (policy.agentOrder === 'parallel') {
              runDebugLog(
                `[Tournament][${stageLabel}] Parallel start (${participants.length} participant(s))`
              );
              await Promise.all(participants.map(async (participant, index) => {
                runDebugLog(
                  `[Tournament][${stageLabel}] -> (${index + 1}/${participants.length}) starting ${participant.displayName}`
                );
                await runner(participant);
                runDebugLog(
                  `[Tournament][${stageLabel}] <- (${index + 1}/${participants.length}) finished ${participant.displayName}`
                );
              }));
              runDebugLog(`[Tournament][${stageLabel}] Parallel complete`);
              return;
            }
            if (policy.agentOrder !== 'sequential') {
              runDebugLog(
                `[Tournament] agentOrder="${policy.agentOrder}" is unsupported for tournament pipeline, falling back to sequential`
              );
            }
            runDebugLog(
              `[Tournament][${stageLabel}] Sequential start (${participants.length} participant(s))`
            );
            for (let i = 0; i < participants.length; i++) {
              const participant = participants[i];
              runDebugLog(
                `[Tournament][${stageLabel}] -> (${i + 1}/${participants.length}) running ${participant.displayName} (waiting for completion before next)`
              );
              await runner(participant);
              runDebugLog(
                `[Tournament][${stageLabel}] <- (${i + 1}/${participants.length}) finished ${participant.displayName}`
              );
            }
            runDebugLog(`[Tournament][${stageLabel}] Sequential complete`);
          };

          type TournamentSubmission = {
            agentConfig: AgentConfig;
            agentInfo: { id: string; modelId: string; displayName: string; color: string };
            content: string;
          };
          const firstRoundSubmissionsByModel = new Map<string, TournamentSubmission>();

          const propose = async (agentConfig: AgentConfig) => {
            const agentInfo = agentMap.get(agentConfig.modelId);
            if (!agentInfo) return;

            sendSSE(controller, 'agent_start', {
              agentId: agentInfo.id,
              displayName: `${agentInfo.displayName} (Round 1)`,
              color: agentInfo.color,
            });

            const prompt = applyResponseLength(
              buildTournamentIdeasPrompt({
                originalQuery,
              }),
              agentConfig
            );

            try {
              const response = await callOpenRouter(
                getFullModelId(agentConfig),
                prompt,
                [],
                policy,
                apiKey,
                agentConfig.pricing,
                buildRetryNotifier(agentConfig)
              );

              const content = `**[Tournament Round 1]**\n\n${response.content}`;
              const agentMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content,
                  roundIndex: currentRound,
                  hidden: false,
                  promptTokens: response.usage?.promptTokens,
                  completionTokens: response.usage?.completionTokens,
                  totalTokens: response.usage?.totalTokens,
                  estimatedCost: response.usage?.estimatedCost,
                  reasoning: response.reasoning ?? null,
                },
              });

              sendSSE(controller, 'agent_message', {
                id: agentMsg.id,
                speakerType: 'agent',
                content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
                usage: response.usage,
                reasoning: response.reasoning ?? null,
              });

              if (response.content.trim().length > 0) {
                firstRoundSubmissionsByModel.set(agentConfig.modelId, {
                  agentConfig,
                  agentInfo,
                  content: response.content.trim(),
                });
              }
              runDebugLog(
                `[Tournament][Round 1] ${agentConfig.displayName} succeeded (${response.content.trim().length} chars)`
              );
            } catch (error) {
              const errorContent = formatAgentError(error);
              runDebugLog(`[Tournament][Round 1] ${agentConfig.displayName} failed: ${errorContent}`);
              const content = `**[Tournament Round 1 Error]**\n\n${errorContent}`;
              const errorMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content,
                  roundIndex: currentRound,
                  hidden: false,
                },
              });

              sendSSE(controller, 'agent_error', {
                id: errorMsg.id,
                speakerType: 'agent',
                content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
              });
            }
          };

          await runParticipantsByOrder('Round 1 Ideas', propose);

          const firstRoundSubmissions = participants
            .map((participant) => firstRoundSubmissionsByModel.get(participant.modelId))
            .filter((submission): submission is TournamentSubmission => Boolean(submission));
          runDebugLog(
            `[Tournament][Round 1] Completed with ${firstRoundSubmissions.length}/${participants.length} valid submission(s)`
          );

          if (firstRoundSubmissions.length === 0) {
            sendSSE(controller, 'error', { error: 'No valid ideas were generated in Round 1.' });
            await finalizePipeline();
            return;
          }

          const judgeInfo = agentMap.get(judge.modelId);
          if (!judgeInfo) {
            sendSSE(controller, 'error', { error: 'Judge agent not found' });
            await finalizePipeline();
            return;
          }

          sendSSE(controller, 'agent_start', {
            agentId: judgeInfo.id,
            displayName: `${judgeInfo.displayName} (Judge Ranking)`,
            color: judgeInfo.color,
          });

          const judgePrompt = applyResponseLength(
            buildTournamentJudgePrompt({
              originalQuery,
              submissions: firstRoundSubmissions.map((submission) => ({
                label: submission.agentInfo.displayName,
                content: submission.content,
              })),
            }),
            judge
          );

          let judgeRankingText = '';
          try {
            runDebugLog(
              `[Tournament][Judge] Ranking ${firstRoundSubmissions.length} submission(s) with ${judge.displayName}`
            );
            const response = await callOpenRouter(
              getFullModelId(judge),
              judgePrompt,
              [],
              policy,
              apiKey,
              judge.pricing,
              buildRetryNotifier(judge)
            );

            judgeRankingText = response.content.trim();
            runDebugLog(
              `[Tournament][Judge] Ranking completed (${judgeRankingText.length} chars)`
            );
            const content = `**[Tournament Judge Ranking]**\n\n${response.content}`;
            const agentMsg = await prisma.message.create({
              data: {
                chatId,
                speakerType: 'agent',
                agentId: judgeInfo.id,
                content,
                roundIndex: currentRound,
                hidden: false,
                promptTokens: response.usage?.promptTokens,
                completionTokens: response.usage?.completionTokens,
                totalTokens: response.usage?.totalTokens,
                estimatedCost: response.usage?.estimatedCost,
                reasoning: response.reasoning ?? null,
              },
            });

            sendSSE(controller, 'agent_message', {
              id: agentMsg.id,
              speakerType: 'agent',
              content,
              agentId: judgeInfo.id,
              roundIndex: currentRound,
              hidden: false,
              agent: judgeInfo,
              usage: response.usage,
              reasoning: response.reasoning ?? null,
            });
          } catch (error) {
            const errorContent = formatAgentError(error);
            judgeRankingText = `[Judge error] ${errorContent}`;
            runDebugLog(`[Tournament][Judge] Ranking failed: ${errorContent}`);
            const content = `**[Tournament Judge Ranking Error]**\n\n${errorContent}`;
            const errorMsg = await prisma.message.create({
              data: {
                chatId,
                speakerType: 'agent',
                agentId: judgeInfo.id,
                content,
                roundIndex: currentRound,
                hidden: false,
              },
            });

            sendSSE(controller, 'agent_error', {
              id: errorMsg.id,
              speakerType: 'agent',
              content,
              agentId: judgeInfo.id,
              roundIndex: currentRound,
              hidden: false,
              agent: judgeInfo,
            });
          }

          const runFollowUp = async (agentConfig: AgentConfig) => {
            const agentInfo = agentMap.get(agentConfig.modelId);
            if (!agentInfo) return;

            sendSSE(controller, 'agent_start', {
              agentId: agentInfo.id,
              displayName: `${agentInfo.displayName} (Follow-up)`,
              color: agentInfo.color,
            });

            const otherIdeas = firstRoundSubmissions
              .filter((submission) => submission.agentConfig.modelId !== agentConfig.modelId)
              .map((submission) => ({
                label: submission.agentInfo.displayName,
                content: submission.content,
              }));
            const ideasForPrompt = otherIdeas.length > 0
              ? otherIdeas
              : firstRoundSubmissions.map((submission) => ({
                label: submission.agentInfo.displayName,
                content: submission.content,
              }));

            const prompt = buildTournamentFollowUpPrompt({
              speakerName: agentConfig.displayName,
              originalQuery,
              firstRoundSubmissions: ideasForPrompt,
              judgeRanking: judgeRankingText || '[No ranking returned by judge]',
            });

            try {
              const response = await callOpenRouter(
                getFullModelId(agentConfig),
                prompt,
                [],
                policy,
                apiKey,
                agentConfig.pricing,
                buildRetryNotifier(agentConfig)
              );

              const content = `**[Tournament Follow-up]**\n\n${response.content}`;
              const agentMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content,
                  roundIndex: currentRound,
                  hidden: false,
                  promptTokens: response.usage?.promptTokens,
                  completionTokens: response.usage?.completionTokens,
                  totalTokens: response.usage?.totalTokens,
                  estimatedCost: response.usage?.estimatedCost,
                  reasoning: response.reasoning ?? null,
                },
              });

              sendSSE(controller, 'agent_message', {
                id: agentMsg.id,
                speakerType: 'agent',
                content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
                usage: response.usage,
                reasoning: response.reasoning ?? null,
              });
              runDebugLog(
                `[Tournament][Follow-up] ${agentConfig.displayName} succeeded (${response.content.trim().length} chars)`
              );
            } catch (error) {
              const errorContent = formatAgentError(error);
              runDebugLog(
                `[Tournament][Follow-up] ${agentConfig.displayName} failed: ${errorContent}`
              );
              const content = `**[Tournament Follow-up Error]**\n\n${errorContent}`;
              const errorMsg = await prisma.message.create({
                data: {
                  chatId,
                  speakerType: 'agent',
                  agentId: agentInfo.id,
                  content,
                  roundIndex: currentRound,
                  hidden: false,
                },
              });

              sendSSE(controller, 'agent_error', {
                id: errorMsg.id,
                speakerType: 'agent',
                content,
                agentId: agentInfo.id,
                roundIndex: currentRound,
                hidden: false,
                agent: agentInfo,
              });
            }
          };

          await runParticipantsByOrder('Follow-up', runFollowUp);
          runDebugLog('[Tournament] Pipeline complete');
          await finalizePipeline();
          return;
        }
        
        // ============================================================
        // NORMAL MODE - Standard rounds-based execution
        // ============================================================
        // Calculate rounds to run based on mode:
        // - oneRoundPerUser: exactly 1 round per user message
        // - nRoundsThenPause: use the roundLimit setting
        // - userRequiredEveryRound: exactly 1 round, then pause for user
        const roundsToRun = policy.mode === 'nRoundsThenPause' ? policy.roundLimit : 1;

        // Track new messages for transcript building
        const newMessages: Array<{
          speakerType: string;
          content: string;
          hidden: boolean;
          agent?: { displayName: string } | null;
        }> = [];

        if (userMessage) {
          newMessages.push({
            speakerType: 'user',
            content: userMessage,
            hidden: false,
            agent: null,
          });
        }

        // Run the rounds
        runDebugLog(`[Run] Starting ${roundsToRun} rounds with mode: ${policy.mode}, roundLimit: ${policy.roundLimit}`);
        
        // Extract rolling context summary from chat history (for context compression)
        const contextSummary = getLatestSummaryFromMessages(chat.messages);
        if (contextSummary) {
          runDebugLog(`[Run] Using context summary (${contextSummary.length} chars)`);
        }
        
        for (let round = 0; round < roundsToRun; round++) {
          runDebugLog(`[Run] Starting round ${round + 1} of ${roundsToRun}`);
          const allMessages = [
            ...chat.messages.map(m => ({
              speakerType: m.speakerType,
              content: m.content,
              hidden: m.hidden,
              agent: m.agent ? { displayName: m.agent.displayName } : null,
            })),
            ...newMessages,
          ];

          // Determine which agents should respond based on agent order mode
          let agentsToProcess: AgentConfig[];
          
          // Force-trigger: if a specific agent is requested, use only that agent (bypasses mute, selection logic, etc.)
          if (forceAgentModelId) {
            const forcedAgent = selectedAgents.find(a => a.modelId === forceAgentModelId);
            if (forcedAgent) {
              agentsToProcess = [forcedAgent];
              runDebugLog(`[Run] Force-triggered agent: ${forcedAgent.displayName}`);
            } else {
              // Fallback to normal selection if forced agent not found
              agentsToProcess = enabledAgents;
              runDebugLog(`[Run] Forced agent ${forceAgentModelId} not found, using default selection`);
            }
          } else {
          
          switch (policy.agentOrder) {
            case 'natural':
              // Natural Flow: @mentions + talkativeness probability
              agentsToProcess = selectAgentsNatural(
                enabledAgents,
                allMessages,
                userMessage,
                !!userMessage // isUserInput
              );
              runDebugLog(`[Run] Natural mode selected ${agentsToProcess.length} agent(s): ${agentsToProcess.map(a => a.displayName).join(', ')}`);
              break;
              
            case 'pooled':
              // Pooled: one agent at a time, round-robin fashion
              const pooledAgent = selectAgentPooled(enabledAgents, allMessages);
              agentsToProcess = pooledAgent ? [pooledAgent] : [enabledAgents[0]];
              runDebugLog(`[Run] Pooled mode selected: ${agentsToProcess[0]?.displayName}`);
              break;
              
            case 'parallel':
              // All agents respond simultaneously
              agentsToProcess = enabledAgents;
              runDebugLog(`[Run] Parallel mode: all ${agentsToProcess.length} agents`);
              break;
              
            case 'sequential':
            default:
              // Sequential: all agents in list order
              agentsToProcess = enabledAgents;
              runDebugLog(`[Run] Sequential mode: ${agentsToProcess.length} agents in order`);
              break;
          }
          } // End of else block for force-trigger
          if (policy.agentOrder === 'parallel') {
            const shouldThrottle = agentsToProcess.some(isFreeAgent);
            const batchSize = shouldThrottle ? 2 : agentsToProcess.length;
            const batchDelayMs = shouldThrottle ? 400 : 0;

            for (let msgNum = 0; msgNum < policy.messagesPerAgentPerRound; msgNum++) {
              const baseTranscript = [
                ...chat.messages.map(m => ({
                  speakerType: m.speakerType,
                  content: m.content,
                  hidden: m.hidden,
                  agent: m.agent ? { displayName: m.agent.displayName } : null,
                })),
                ...newMessages,
              ];

              // Send start for all agents (per sub-turn)
              for (const agentConfig of agentsToProcess) {
                const agentInfo = agentMap.get(agentConfig.modelId);
                if (agentInfo) {
                  sendSSE(controller, 'agent_start', {
                    agentId: agentInfo.id,
                    displayName: agentInfo.displayName,
                    color: agentInfo.color,
                  });
                }
              }

              const results = new Map<string, { agentInfo: { id: string; modelId: string; displayName: string; color: string }; content: string }>();

              const runAgent = async (agentConfig: AgentConfig) => {
                const agentInfo = agentMap.get(agentConfig.modelId);
                if (!agentInfo) return;

                const systemPrompt = buildSystemPrompt(
                  agentConfig,
                  enabledAgents,
                  round + 1,
                  policy.contextMode || 'swap',
                  contextSummary,
                  policy
                );
                const formattedMessages = formatTranscript(baseTranscript, agentConfig);
                const fullModelId = getFullModelId(agentConfig);

                try {
                  const startTime = new Date();
                  const response = await callOpenRouter(
                    fullModelId,
                    systemPrompt,
                    formattedMessages,
                    policy,
                    apiKey,
                    agentConfig.pricing,
                    buildRetryNotifier(agentConfig),
                    {
                      onToken: (token, fullContent) => {
                        sendSSE(controller, 'agent_token', {
                          agentId: agentInfo.id,
                          token,
                          content: fullContent,
                        });
                      },
                    }
                  );
                  const endTime = new Date();
                  const durationMs = endTime.getTime() - startTime.getTime();

                  const agentMsg = await prisma.message.create({
                    data: {
                      chatId,
                      speakerType: 'agent',
                      agentId: agentInfo.id,
                      content: response.content,
                      roundIndex: currentRound + round,
                      hidden: false,
                      promptTokens: response.usage?.promptTokens,
                      completionTokens: response.usage?.completionTokens,
                      totalTokens: response.usage?.totalTokens,
                      estimatedCost: response.usage?.estimatedCost,
                      reasoning: response.reasoning ?? null,
                      startTime,
                      endTime,
                      durationMs,
                    },
                  });

                  sendSSE(controller, 'agent_message', {
                    id: agentMsg.id,
                    speakerType: 'agent',
                    content: response.content,
                    agentId: agentInfo.id,
                    roundIndex: currentRound + round,
                    hidden: false,
                    agent: agentInfo,
                    usage: response.usage,
                    reasoning: response.reasoning ?? null,
                  });

                  results.set(agentConfig.modelId, { agentInfo, content: response.content });
                } catch (error) {
                  const errorContent = formatAgentError(error);
                  console.error(`Error getting response from ${agentConfig.displayName}:`, errorContent);

                  const errorMsg = await prisma.message.create({
                    data: {
                      chatId,
                      speakerType: 'agent',
                      agentId: agentInfo.id,
                      content: errorContent,
                      roundIndex: currentRound + round,
                      hidden: true,
                    },
                  });

                  sendSSE(controller, 'agent_error', {
                    id: errorMsg.id,
                    speakerType: 'agent',
                    content: errorContent,
                    agentId: agentInfo.id,
                    roundIndex: currentRound + round,
                    hidden: false,
                    agent: agentInfo,
                  });
                }
              };

              for (let i = 0; i < agentsToProcess.length; i += batchSize) {
                const batch = agentsToProcess.slice(i, i + batchSize);
                await Promise.all(batch.map((agentConfig) => runAgent(agentConfig)));
                if (batchDelayMs && i + batchSize < agentsToProcess.length) {
                  await sleep(batchDelayMs);
                }
              }

              // Update transcript for next sub-turn
              for (const agentConfig of agentsToProcess) {
                const result = results.get(agentConfig.modelId);
                if (result) {
                  newMessages.push({
                    speakerType: 'agent',
                    content: result.content,
                    hidden: false,
                    agent: { displayName: result.agentInfo.displayName },
                  });
                }
              }
            }
          } else {
            // Sequential, Natural, Pooled - process agents one at a time
            for (const agentConfig of agentsToProcess) {
              const agentInfo = agentMap.get(agentConfig.modelId);
              if (!agentInfo) continue;

              // Send agent_start event
              sendSSE(controller, 'agent_start', {
                agentId: agentInfo.id,
                displayName: agentInfo.displayName,
                color: agentInfo.color,
              });

              for (let msgNum = 0; msgNum < policy.messagesPerAgentPerRound; msgNum++) {
                // Rebuild transcript with current newMessages for each iteration
                const currentTranscript = [
                  ...chat.messages.map(m => ({
                    speakerType: m.speakerType,
                    content: m.content,
                    hidden: m.hidden,
                    agent: m.agent ? { displayName: m.agent.displayName } : null,
                  })),
                  ...newMessages,
                ];
                const systemPrompt = buildSystemPrompt(agentConfig, enabledAgents, round + 1, policy.contextMode || 'swap', contextSummary, policy);
                const formattedMessages = formatTranscript(currentTranscript, agentConfig);
                
                const fullModelId = getFullModelId(agentConfig);

                try {
                  const startTime = new Date(); // Capture message start time
                  const response = await callOpenRouter(
                    fullModelId,
                    systemPrompt,
                    formattedMessages,
                    policy,
                    apiKey, // User's API key
                    agentConfig.pricing, // Pass pricing from agent config
                    buildRetryNotifier(agentConfig),
                    {
                      onToken: (token, fullContent) => {
                        sendSSE(controller, 'agent_token', {
                          agentId: agentInfo.id,
                          token,
                          content: fullContent,
                        });
                      },
                    }
                  );
                  const endTime = new Date(); // Capture message end time
                  const durationMs = endTime.getTime() - startTime.getTime();

                  const agentMsg = await prisma.message.create({
                    data: {
                      chatId,
                      speakerType: 'agent',
                      agentId: agentInfo.id,
                      content: response.content,
                      roundIndex: currentRound + round,
                      hidden: false,
                      // Persist token usage
                      promptTokens: response.usage?.promptTokens,
                      completionTokens: response.usage?.completionTokens,
                      totalTokens: response.usage?.totalTokens,
                      estimatedCost: response.usage?.estimatedCost,
                      reasoning: response.reasoning ?? null,
                      // Timing metadata for SRT export
                      startTime,
                      endTime,
                      durationMs,
                    },
                  });

                  // Send agent message with usage data
                  sendSSE(controller, 'agent_message', {
                    id: agentMsg.id,
                    speakerType: 'agent',
                    content: response.content,
                    agentId: agentInfo.id,
                    roundIndex: currentRound + round,
                    hidden: false,
                    agent: agentInfo,
                    usage: response.usage,
                    reasoning: response.reasoning ?? null,
                  });

                  newMessages.push({
                    speakerType: 'agent',
                    content: response.content,
                    hidden: false,
                    agent: { displayName: agentInfo.displayName },
                  });
                } catch (error) {
                  const errorContent = formatAgentError(error);
                  console.error(`Error getting response from ${agentConfig.displayName}:`, errorContent);
                  
                  const errorMsg = await prisma.message.create({
                    data: {
                      chatId,
                      speakerType: 'agent',
                      agentId: agentInfo.id,
                      content: errorContent,
                      roundIndex: currentRound + round,
                      hidden: true, // Hide errors from transcript so other agents don't see them
                    },
                  });

                  sendSSE(controller, 'agent_error', {
                    id: errorMsg.id,
                    speakerType: 'agent',
                    content: errorContent,
                    agentId: agentInfo.id,
                    roundIndex: currentRound + round,
                    hidden: false,
                    agent: agentInfo,
                  });

                  // Don't add errors to transcript - they would confuse other agents
                }
              }
            }
          }
        }

        // Create run record
        await prisma.run.create({
          data: {
            chatId,
            trigger: userMessage ? 'user' : 'continue',
            roundCount: roundsToRun,
          },
        });

        // Update chat timestamp
        await prisma.chat.update({
          where: { id: chatId },
          data: { updatedAt: new Date() },
        });

        // Send done event
        const showContinue = policy.mode === 'nRoundsThenPause';
        sendSSE(controller, 'done', { showContinue, roundsCompleted: roundsToRun });
        
        closeSSE(controller);
      } catch (error) {
        console.error('Error in streaming run endpoint:', error);
        sendSSE(controller, 'error', { error: 'Failed to run chat' });
        closeSSE(controller);
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
