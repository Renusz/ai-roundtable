// System prompt and transcript building for the run endpoint

import type { AgentConfig, ChatPolicy, ContextMode } from '@/lib/types';
import { splitReasoningFromContent } from '@/lib/reasoning';
import {
  buildResponseLengthPreferenceInstruction,
  resolveResponseLengthLevel,
} from '@/lib/response-length';

export function appendResponseLengthInstruction(prompt: string, agent: AgentConfig, policy: ChatPolicy): string {
  const level = resolveResponseLengthLevel({
    globalLevel: policy.responseLength,
    mode: policy.responseLengthMode,
    perAgentLevel: agent.responseLength,
  });
  const instruction = buildResponseLengthPreferenceInstruction(level);
  return instruction ? `${prompt}\n\n${instruction}` : prompt;
}

export function cleanContentForContext(content: string): string {
  const { content: cleaned } = splitReasoningFromContent(content);
  return cleaned || content;
}

// Get the latest context summary from messages (for rolling summarization)
export function getLatestSummaryFromMessages(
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
export function buildSystemPrompt(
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
export function formatTranscript(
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
