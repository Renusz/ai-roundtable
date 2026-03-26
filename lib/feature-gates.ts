/**
 * Feature Gates - Single source of truth for Pro features
 * 
 * Each feature has metadata for UI generation (labels, categories, descriptions).
 * PRO_FEATURE_IDS derived set enables O(1) lookups.
 */

export type FeatureCategory = 
  | 'orchestration'
  | 'responseStyle'
  | 'agentConfig'
  | 'chatManagement'
  | 'export'
  | 'providers';

export interface FeatureDefinition {
  readonly id: string;
  readonly label: string;
  readonly category: FeatureCategory;
  readonly description: string;
  readonly isPro: boolean;
}

/**
 * All features in the app - both free and Pro
 * This registry powers: gates, upgrade modal, feature comparison, settings UI
 */
export const FEATURES = {
  // ============================================================================
  // ORCHESTRATION MODES
  // ============================================================================
  MODE_COUNCIL: {
    id: 'mode.council',
    label: 'Council',
    category: 'orchestration',
    description: 'Debate + Judge',
    isPro: true,
  },
  MODE_DIVERGE_CONVERGE: {
    id: 'mode.divergeConverge',
    label: 'Diverge -> Converge',
    category: 'orchestration',
    description: 'Independent ideas, then one final synthesis',
    isPro: true,
  },
  MODE_RED_TEAM: {
    id: 'mode.redTeam',
    label: 'Red Team',
    category: 'orchestration',
    description: 'Stress-test and improve the answer',
    isPro: true,
  },
  MODE_COURTROOM: {
    id: 'mode.courtroom',
    label: 'Courtroom',
    category: 'orchestration',
    description: 'Prosecution vs Defense, Judge decides',
    isPro: true,
  },
  MODE_TOURNAMENT: {
    id: 'mode.tournament',
    label: 'Idea Tournament',
    category: 'orchestration',
    description: 'Ideas compete; best wins',
    isPro: true,
  },

  // ============================================================================
  // RESPONSE STYLES
  // ============================================================================
  STYLE_SEQUENTIAL: {
    id: 'style.sequential',
    label: 'Sequential',
    category: 'responseStyle',
    description: 'Agents respond one by one, seeing previous responses',
    isPro: false,
  },
  STYLE_PARALLEL: {
    id: 'style.parallel',
    label: 'Parallel',
    category: 'responseStyle',
    description: 'All agents respond simultaneously',
    isPro: false,
  },
  STYLE_NATURAL: {
    id: 'style.natural',
    label: 'Natural',
    category: 'responseStyle',
    description: 'Based on @mentions and talkativeness',
    isPro: true,
  },
  STYLE_POOLED: {
    id: 'style.pooled',
    label: 'Pooled Order',
    category: 'responseStyle',
    description: 'Round-robin participation order',
    isPro: true,
  },

  // ============================================================================
  // AGENT CONFIGURATION
  // ============================================================================
  AGENT_DISPLAY_NAME: {
    id: 'agent.displayName',
    label: 'Display Names',
    category: 'agentConfig',
    description: 'Custom names per agent',
    isPro: false,
  },
  AGENT_SYSTEM_PROMPT: {
    id: 'agent.systemPrompt',
    label: 'System Prompts',
    category: 'agentConfig',
    description: 'Custom personas and instructions per agent',
    isPro: false,
  },
  AGENT_MODEL_VARIANT: {
    id: 'agent.modelVariant',
    label: 'Model Variants',
    category: 'agentConfig',
    description: 'Select free, thinking, extended, nitro variants',
    isPro: false,
  },
  AGENT_REGENERATE: {
    id: 'agent.regenerate',
    label: 'Regenerate Response',
    category: 'agentConfig',
    description: 'Delete and regenerate the last agent message',
    isPro: false,
  },
  AGENT_TALKATIVENESS: {
    id: 'agent.talkativeness',
    label: 'Talkativeness',
    category: 'agentConfig',
    description: '0-100% likelihood to speak when not @mentioned',
    isPro: true,
  },
  AGENT_MUTE: {
    id: 'agent.mute',
    label: 'Mute Toggle',
    category: 'agentConfig',
    description: 'Prevent agents from auto-replying',
    isPro: true,
  },
  AGENT_COLORS: {
    id: 'agent.colors',
    label: 'Agent Colors',
    category: 'agentConfig',
    description: 'Unique color per agent',
    isPro: true,
  },
  AGENT_TEMPERATURE: {
    id: 'agent.temperature',
    label: 'Temperature',
    category: 'agentConfig',
    description: 'Control response creativity',
    isPro: true,
  },
  AGENT_MAX_TOKENS: {
    id: 'agent.maxTokens',
    label: 'Max Tokens',
    category: 'agentConfig',
    description: 'Limit response length',
    isPro: false,
  },

  // ============================================================================
  // CHAT MANAGEMENT
  // ============================================================================
  CHAT_CREATE: {
    id: 'chat.create',
    label: 'Create Chat',
    category: 'chatManagement',
    description: 'Start new conversations',
    isPro: false,
  },
  CHAT_HISTORY: {
    id: 'chat.history',
    label: 'Chat History',
    category: 'chatManagement',
    description: 'Full conversation persistence',
    isPro: false,
  },
  CHAT_AUTO_TITLE: {
    id: 'chat.autoTitle',
    label: 'Auto-Summarize Title',
    category: 'chatManagement',
    description: 'AI-generated chat titles',
    isPro: false,
  },
  CHAT_SEARCH: {
    id: 'chat.search',
    label: 'Search',
    category: 'chatManagement',
    description: 'Search across chat titles and content',
    isPro: true,
  },
  CHAT_PINNING: {
    id: 'chat.pinning',
    label: 'Pinning',
    category: 'chatManagement',
    description: 'Pin important chats',
    isPro: true,
  },
  CHAT_FOLDERS: {
    id: 'chat.folders',
    label: 'Folders',
    category: 'chatManagement',
    description: 'Organize chats into folders',
    isPro: true,
  },
  CHAT_BULK_ACTIONS: {
    id: 'chat.bulkActions',
    label: 'Bulk Actions',
    category: 'chatManagement',
    description: 'Select, move, and delete multiple chats',
    isPro: true,
  },

  // ============================================================================
  // EXPORT FEATURES
  // ============================================================================
  EXPORT_MARKDOWN: {
    id: 'export.markdown',
    label: 'Markdown',
    category: 'export',
    description: 'Export as Markdown',
    isPro: false,
  },
  EXPORT_JSON: {
    id: 'export.json',
    label: 'JSON',
    category: 'export',
    description: 'Export as JSON',
    isPro: false,
  },
  EXPORT_CLEAN_SCRIPT: {
    id: 'export.cleanScript',
    label: 'Clean Script',
    category: 'export',
    description: 'Export as speaker: content format',
    isPro: false,
  },
  EXPORT_TIMESTAMPED: {
    id: 'export.timestamped',
    label: 'Timestamped Script',
    category: 'export',
    description: 'Export with timestamps',
    isPro: true,
  },
  EXPORT_SRT: {
    id: 'export.srt',
    label: 'SRT Subtitles',
    category: 'export',
    description: 'Export as SRT subtitle file',
    isPro: true,
  },
  EXPORT_VTT: {
    id: 'export.vtt',
    label: 'WebVTT',
    category: 'export',
    description: 'Export as WebVTT for web players',
    isPro: true,
  },
  EXPORT_HIGHLIGHTS: {
    id: 'export.highlights',
    label: 'Highlights Only',
    category: 'export',
    description: 'Export only highlighted messages',
    isPro: true,
  },
  EXPORT_ANIMATED_HTML: {
    id: 'export.animatedHtml',
    label: 'Animated HTML Replay',
    category: 'export',
    description: 'Interactive playback with AI avatars',
    isPro: true,
  },

  // ============================================================================
  // MESSAGING FEATURES
  // ============================================================================
  MESSAGE_STREAMING: {
    id: 'message.streaming',
    label: 'Real-time Streaming',
    category: 'chatManagement',
    description: 'Watch responses appear as generated',
    isPro: false,
  },
  MESSAGE_MARKDOWN: {
    id: 'message.markdown',
    label: 'Markdown Rendering',
    category: 'chatManagement',
    description: 'Full markdown support in messages',
    isPro: false,
  },
  MESSAGE_SYNTAX: {
    id: 'message.syntax',
    label: 'Syntax Highlighting',
    category: 'chatManagement',
    description: 'Code block syntax highlighting',
    isPro: false,
  },
  MESSAGE_HIGHLIGHTING: {
    id: 'message.highlighting',
    label: 'Message Highlighting',
    category: 'chatManagement',
    description: 'Mark important messages',
    isPro: true,
  },
  MESSAGE_HIGHLIGHT_LABELS: {
    id: 'message.highlightLabels',
    label: 'Highlight Labels',
    category: 'chatManagement',
    description: 'Custom labels for highlighted messages',
    isPro: true,
  },

  // ============================================================================
  // PROVIDER MODES
  // ============================================================================
  PROVIDER_API: {
    id: 'provider.api',
    label: 'API Mode (BYOK)',
    category: 'providers',
    description: 'Use OpenRouter API with your own key',
    isPro: false,
  },
  PROVIDER_WEBUI: {
    id: 'provider.webui',
    label: 'Web UI Mode',
    category: 'providers',
    description: 'Automate free AI web interfaces (Desktop only)',
    isPro: true,
  },

  // ============================================================================
  // CREDITS & PRICING
  // ============================================================================
  CREDITS_PRICING_DISPLAY: {
    id: 'credits.pricingDisplay',
    label: 'Pricing Display',
    category: 'chatManagement',
    description: 'See model costs per 1M tokens',
    isPro: false,
  },
  CREDITS_TOKEN_COUNT: {
    id: 'credits.tokenCount',
    label: 'Token Count',
    category: 'chatManagement',
    description: 'See token usage per message',
    isPro: false,
  },
  CREDITS_WIDGET: {
    id: 'credits.widget',
    label: 'Credits Widget',
    category: 'chatManagement',
    description: 'OpenRouter balance display in sidebar',
    isPro: true,
  },
  CREDITS_BUDGET_FILTERS: {
    id: 'credits.budgetFilters',
    label: 'Budget Filters',
    category: 'chatManagement',
    description: 'Filter models by cheap/balanced/premium',
    isPro: true,
  },
} as const;

// Type for feature keys
export type FeatureKey = keyof typeof FEATURES;

// Type for feature IDs
export type FeatureId = typeof FEATURES[FeatureKey]['id'];

// Derived set of Pro feature IDs for O(1) lookup
export const PRO_FEATURE_IDS = new Set<string>(
  Object.values(FEATURES)
    .filter(f => f.isPro)
    .map(f => f.id)
);

// Get feature by ID
export function getFeature(featureId: string): FeatureDefinition | undefined {
  return Object.values(FEATURES).find(f => f.id === featureId);
}

// Get all features in a category
export function getFeaturesByCategory(category: FeatureCategory): FeatureDefinition[] {
  return Object.values(FEATURES).filter(f => f.category === category);
}

// Get all Pro features (for upgrade modal)
export function getProFeatures(): FeatureDefinition[] {
  return Object.values(FEATURES).filter(f => f.isPro);
}

// Get all free features
export function getFreeFeatures(): FeatureDefinition[] {
  return Object.values(FEATURES).filter(f => !f.isPro);
}
