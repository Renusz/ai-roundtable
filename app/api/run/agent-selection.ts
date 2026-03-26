// Agent selection strategies (SillyTavern-inspired)

import type { AgentConfig } from '@/lib/types';
import { runDebugLog } from './debug';

// Extract words from text for @mention matching (unicode-safe)
export function extractWords(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase();
  const wordRe = /[\p{L}\p{N}_-]+/gu;
  return Array.from(normalized.matchAll(wordRe), (m) => m[0]).filter((w) => w.length > 0);
}

export function extractMentions(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase();
  const mentionRe = /@([\p{L}\p{N}_-]{2,})/gu;
  return Array.from(normalized.matchAll(mentionRe), (m) => m[1]).filter((w) => w.length > 0);
}

// Fisher-Yates shuffle for random ordering
export function shuffle<T>(array: T[]): T[] {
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
export function selectAgentsNatural(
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
export function selectAgentPooled(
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
