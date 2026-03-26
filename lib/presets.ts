// Orchestration Mode Presets
// Mode tiles for top-level orchestration choices.

import { ChatPolicy, DEFAULT_POLICY } from './types';
import { FEATURES } from './feature-gates';

export interface OrchestrationPreset {
  id: string;
  name: string;
  description: string;
  icon: string; // Simple text icon
  policy: Partial<ChatPolicy>;
  featureId?: string; // Feature gate ID for Pro check
  isPro: boolean; // Whether this is a Pro-only preset
}

export const ORCHESTRATION_PRESETS: OrchestrationPreset[] = [
  {
    id: 'standard',
    name: 'Standard',
    description: 'Use styles and rounds to control how agents respond',
    icon: 'STD',
    isPro: false,
    policy: {
      mode: 'nRoundsThenPause',
    },
  },
  {
    id: 'council',
    name: 'Council',
    description: 'Debate + Judge',
    icon: 'CO',
    isPro: true,
    featureId: FEATURES.MODE_COUNCIL.id,
    policy: {
      mode: 'council',
      councilSettings: {
        enabled: true,
        chairmanModelId: null,
      },
    },
  },
  {
    id: 'divergeConverge',
    name: 'Diverge -> Converge',
    description: 'Independent ideas, then one final synthesis',
    icon: 'D2C',
    isPro: true,
    featureId: FEATURES.MODE_DIVERGE_CONVERGE.id,
    policy: {
      mode: 'divergeConverge',
    },
  },
  {
    id: 'redTeam',
    name: 'Red Team',
    description: 'Stress-test and improve the answer',
    icon: 'RT',
    isPro: true,
    featureId: FEATURES.MODE_RED_TEAM.id,
    policy: {
      mode: 'redTeam',
    },
  },
  {
    id: 'courtroom',
    name: 'Courtroom',
    description: 'Prosecution vs Defense, Judge decides',
    icon: 'CRT',
    isPro: true,
    featureId: FEATURES.MODE_COURTROOM.id,
    policy: {
      mode: 'courtroom',
    },
  },
  {
    id: 'tournament',
    name: 'Idea Tournament',
    description: 'Ideas compete; best wins',
    icon: 'TRN',
    isPro: true,
    featureId: FEATURES.MODE_TOURNAMENT.id,
    policy: {
      mode: 'tournament',
    },
  },
];

/**
 * Get a preset by ID
 */
export function getPresetById(id: string): OrchestrationPreset | undefined {
  return ORCHESTRATION_PRESETS.find(p => p.id === id);
}

/**
 * Check if a preset is available (free or user has Pro)
 */
export function isPresetAvailable(presetId: string): boolean {
  const preset = getPresetById(presetId);
  if (!preset) return false;
  return true;
}

/**
 * Apply a mode tile without clobbering the user's Standard knobs.
 */
export function applyPreset(presetId: string, currentPolicy: ChatPolicy): ChatPolicy {
  const preset = getPresetById(presetId);
  if (!preset) return currentPolicy;

  return {
    ...DEFAULT_POLICY,
    ...currentPolicy,
    ...preset.policy,
  } as ChatPolicy;
}

/**
 * Detect the active mode tile for UI display.
 */
export function detectCurrentPreset(policy: ChatPolicy): string {
  if (policy.mode === 'council') return 'council';
  if (policy.mode === 'divergeConverge') return 'divergeConverge';
  if (policy.mode === 'redTeam') return 'redTeam';
  if (policy.mode === 'courtroom') return 'courtroom';
  if (policy.mode === 'tournament') return 'tournament';
  return 'standard';
}
