// Type definitions for AI Roundtable

export type SpeakerType = 'user' | 'agent' | 'system';
export type TriggerType = 'user' | 'continue';
export type ChatMode =
  | 'nRoundsThenPause' // Standard: run N rounds, then pause for user
  | 'userRequiredEveryRound' // Legacy/compat: always 1 round per user input
  | 'council' // Debate + Judge (Council pipeline)
  // Experience pipelines (fixed multi-step flows)
  | 'divergeConverge'
  | 'redTeam'
  | 'courtroom'
  | 'tournament';
// Reply order strategies (inspired by SillyTavern)
// - sequential: Agents respond in list order, one after another
// - parallel: All agents respond simultaneously
// - natural: Mention detection + talkativeness factor decides who speaks
// - pooled: Round-robin - each agent speaks once before repeating
export type AgentOrder = 'sequential' | 'parallel' | 'natural' | 'pooled';

// Context mode: how agent system prompts are combined (inspired by SillyTavern)
// - swap: Only the speaking agent's system prompt is in context (default, uses fewer tokens)
// - append: ALL enabled agents' prompts are combined (agents know about each other)
export type ContextMode = 'swap' | 'append';

// Response length preference mode
// - global: One length target for all agents
// - perAgent: Each agent can have its own length target
export type ResponseLengthMode = 'global' | 'perAgent';

// Auto-continue settings: agents automatically continue conversing
export interface AutoContinueSettings {
  enabled: boolean;
  delaySeconds: number;      // Delay between auto-continue rounds (default 5)
  maxRounds: number | null;  // Max rounds before stopping (null = endless)
  endless: boolean;          // If true, ignore maxRounds and continue forever
}

// Provider mode: API uses OpenRouter, WebUI automates browser interfaces
export type ProviderMode = 'api' | 'webui';
export type WebUIProvider = 'chatgpt' | 'claude' | 'gemini' | 'deepseek' | 'grok' | 'perplexity' | 'kimi' | 'zai';

// Web UI agent configuration (for webui mode)
export interface WebUIAgentConfig {
  provider: WebUIProvider;
  displayName: string;
  systemPrompt: string;
  color: string;
  enabled: boolean;
}

// Council Mode Types
export type CouncilStage = 'first_opinions' | 'review' | 'final_response';

export interface CouncilSettings {
  enabled: boolean;
  chairmanModelId: string | null; // The model ID of the designated Chairman
}

// Experience Mode Settings
export interface DivergeConvergeSettings {
  // Model used for the final synthesis step; if null, defaults to the first enabled agent
  synthesizerModelId: string | null;
  // If true, show all phase-1 responses before synthesis; otherwise UI may collapse them (UI-only)
  showDivergePhase: boolean;
}

export interface RedTeamSettings {
  builderModelId: string | null;
  redTeamModelId: string | null;
  judgeModelId: string | null;
  // 1-5 (higher = more adversarial)
  intensity: number;
}

export interface CourtroomSettings {
  witnessModelId: string | null;
  defenseModelId: string | null;
  prosecutorModelId: string | null;
  judgeModelId: string | null;
  // 1-5 (higher = stricter verdict)
  strictness: number;
}

export interface TournamentSettings {
  judgeModelId: string | null;
  ideasPerAgent: number; // 1-3
  topK: number;          // 1-3
}

export interface CouncilReview {
  reviewerAgentId: string;
  reviewerDisplayName: string;
  rankings: Array<{
    anonymizedId: string; // "Candidate A", "Candidate B", etc.
    rank: number;
    reasoning: string;
  }>;
}

export interface AgentConfig {
  id?: string;
  modelId: string;
  displayName: string;
  systemPrompt: string;
  enabled: boolean;
  color: string;
  variant?: string | null; // Selected variant: 'free', 'thinking', 'online', 'nitro', 'exacto', 'extended'
  pricing?: { prompt: string; completion: string }; // Dynamic pricing from models API
  // SillyTavern-inspired features
  talkativeness?: number; // 0-100: How likely to speak when not mentioned (default 50)
  muted?: boolean; // If true, agent won't auto-reply (can still be force-triggered)
  responseLength?: number; // 1-5: preferred response length (per-agent when enabled)
}

export interface ChatPolicy {
  mode: ChatMode;
  roundLimit: number;
  messagesPerAgentPerRound: number;
  agentOrder: AgentOrder;
  maxTokensPerAgent: number;
  autoMaxTokens: boolean;
  temperature: number;
  responseLength: number; // 1-5: preferred response length (soft target)
  responseLengthMode?: ResponseLengthMode; // 'global' (default) or 'perAgent'
  councilSettings?: CouncilSettings;
  divergeConvergeSettings?: DivergeConvergeSettings;
  redTeamSettings?: RedTeamSettings;
  courtroomSettings?: CourtroomSettings;
  tournamentSettings?: TournamentSettings;
  // New SillyTavern-inspired settings
  contextMode?: ContextMode;           // 'swap' (default) or 'append'
  autoContinue?: AutoContinueSettings; // Auto-continue conversation settings
}

export interface RunRequest {
  chatId: string;
  userMessage?: string | null;
  selectedAgents: AgentConfig[];
  policy: ChatPolicy;
  councilSettings?: CouncilSettings;
  forceAgentModelId?: string; // Force a specific agent to respond (bypasses mute, natural selection, etc.)
}

export interface OpenRouterModel {
  id: string;
  name: string;
  description?: string;
  context_length: number;
  pricing: {
    prompt: string;
    completion: string;
  };
  provider: string;
  variants: string[]; // Available variants: 'free', 'thinking', 'online', 'nitro', 'exacto', 'extended'
}

export interface OpenRouterCredits {
  label: string;
  usage: number;
  usage_daily: number;
  usage_weekly: number;
  usage_monthly: number;
  limit: number | null;
  limit_remaining: number | null;
  limit_reset: string | null;
  is_free_tier: boolean;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  speakerType: SpeakerType;
  agentId: string | null;
  content: string;
  reasoning?: string | null;
  createdAt: Date;
  roundIndex: number;
  hidden: boolean;
  agent?: {
    id: string;
    displayName: string;
    color: string;
    modelId: string;
  } | null;
  // Token usage info (optional, only for agent messages)
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCost: number; // in USD
  };
  // Council mode fields
  councilStage?: CouncilStage;
  anonymizedAgentId?: string; // e.g., "Candidate A", "Candidate B" for review stage
  councilReview?: CouncilReview; // For review messages
  // Timing metadata for SRT/video export (Phase 2)
  startTime?: Date | null;
  endTime?: Date | null;
  durationMs?: number | null;
  // Highlight metadata for export (Phase 3)
  isHighlighted?: boolean;
  highlightLabel?: string | null;
  // Web UI mode fields (for messages from Web UI chats)
  webUIDisplayName?: string | null;
  webUIColor?: string | null;
  webUIProvider?: string | null;
  // Context summarization - rolling summary at this point
  summary?: string | null;
  // Attached file (for user messages with file attachments)
  attachment?: {
    name: string;
    type: string; // MIME type
    dataUrl?: string; // Base64 data URL for images
  } | null;
}

export interface ChatWithDetails {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  isWebUIChat?: boolean; // If true, chat is view-only when reopened
  isPinned?: boolean;    // Pinned chats appear at top
  folder?: string | null; // Optional folder for organization
  policy?: ChatPolicy;
  // Summarization settings
  summaryEnabled?: boolean;
  summaryInterval?: number | null;
  summaryWordLimit?: number | null;
  summaryPaused?: boolean;
  agents: AgentConfig[];
  messages: ChatMessage[];
}

// Default values
export const DEFAULT_COUNCIL_SETTINGS: CouncilSettings = {
  enabled: false,
  chairmanModelId: null,
};

export const DEFAULT_DIVERGE_CONVERGE_SETTINGS: DivergeConvergeSettings = {
  synthesizerModelId: null,
  showDivergePhase: true,
};

export const DEFAULT_RED_TEAM_SETTINGS: RedTeamSettings = {
  builderModelId: null,
  redTeamModelId: null,
  judgeModelId: null,
  intensity: 3,
};

export const DEFAULT_COURTROOM_SETTINGS: CourtroomSettings = {
  witnessModelId: null,
  defenseModelId: null,
  prosecutorModelId: null,
  judgeModelId: null,
  strictness: 3,
};

export const DEFAULT_TOURNAMENT_SETTINGS: TournamentSettings = {
  judgeModelId: null,
  ideasPerAgent: 2,
  topK: 2,
};

export const DEFAULT_AUTO_CONTINUE: AutoContinueSettings = {
  enabled: false,
  delaySeconds: 5,
  maxRounds: 10,
  endless: false,
};

// Summarization settings (SillyTavern-inspired)
export interface SummarizationSettings {
  enabled: boolean;
  promptInterval: number;      // Summarize every N messages (default: 10)
  promptForceWords: number;    // Force summary after N words (0 = disabled)
  promptWords: number;         // Target summary length in words (default: 200)
  paused: boolean;
}

export const DEFAULT_SUMMARIZATION_SETTINGS: SummarizationSettings = {
  enabled: true,
  promptInterval: 10,
  promptForceWords: 0,
  promptWords: 200,
  paused: false,
};

export const DEFAULT_POLICY: ChatPolicy = {
  mode: 'nRoundsThenPause',
  roundLimit: 1,
  messagesPerAgentPerRound: 1,
  agentOrder: 'sequential', // Round-robin by default
  maxTokensPerAgent: 2048,
  autoMaxTokens: true,
  temperature: 0.7,
  responseLength: 3,
  responseLengthMode: 'global',
  councilSettings: DEFAULT_COUNCIL_SETTINGS,
  divergeConvergeSettings: DEFAULT_DIVERGE_CONVERGE_SETTINGS,
  redTeamSettings: DEFAULT_RED_TEAM_SETTINGS,
  courtroomSettings: DEFAULT_COURTROOM_SETTINGS,
  tournamentSettings: DEFAULT_TOURNAMENT_SETTINGS,
  contextMode: 'swap',              // Default: only speaking agent's prompt
  autoContinue: DEFAULT_AUTO_CONTINUE,
};

// Agent colors for cycling
export const AGENT_COLORS = [
  '#dc2626', // red
  '#2563eb', // blue
  '#16a34a', // green
  '#9333ea', // purple
  '#ea580c', // orange
  '#0891b2', // cyan
  '#c026d3', // fuchsia
  '#65a30d', // lime
];
