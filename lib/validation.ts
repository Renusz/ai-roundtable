/**
 * API Validation Schemas
 * 
 * Zod schemas for validating API request bodies
 */

import { z } from 'zod';

// =============================================================================
// AGENT CONFIG
// =============================================================================

export const AgentConfigSchema = z.object({
  id: z.string().optional(),
  modelId: z.string().min(1, 'Model ID is required'),
  displayName: z.string().min(1, 'Display name is required').max(100),
  systemPrompt: z.string().max(10000, 'System prompt too long'),
  enabled: z.boolean(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid color format'),
  variant: z.string().nullable().optional(),
  pricing: z.object({
    prompt: z.string(),
    completion: z.string(),
  }).optional(),
  talkativeness: z.number().int().min(0).max(100).optional(),
  muted: z.boolean().optional(),
  responseLength: z.number().int().min(1).max(5).optional(),
});

// =============================================================================
// CHAT POLICY
// =============================================================================

export const ChatPolicySchema = z.object({
  mode: z.enum([
    'nRoundsThenPause',
    'userRequiredEveryRound',
    'council',
    'divergeConverge',
    'redTeam',
    'courtroom',
    'tournament',
  ]),
  roundLimit: z.number().int().min(1).max(100),
  messagesPerAgentPerRound: z.number().int().min(1).max(10),
  agentOrder: z.enum(['sequential', 'parallel', 'natural', 'pooled']),
  maxTokensPerAgent: z.number().int().min(1).max(128000),
  autoMaxTokens: z.boolean(),
  temperature: z.number().min(0).max(2),
  responseLength: z.number().int().min(1).max(5),
  responseLengthMode: z.enum(['global', 'perAgent']).optional(),
  councilSettings: z
    .object({
      enabled: z.boolean(),
      chairmanModelId: z.string().nullable(),
    })
    .optional(),
  divergeConvergeSettings: z
    .object({
      synthesizerModelId: z.string().nullable(),
      showDivergePhase: z.boolean(),
    })
    .optional(),
  redTeamSettings: z
    .object({
      builderModelId: z.string().nullable(),
      redTeamModelId: z.string().nullable(),
      judgeModelId: z.string().nullable(),
      intensity: z.number().int().min(1).max(5),
    })
    .optional(),
  courtroomSettings: z
    .object({
      witnessModelId: z.string().nullable(),
      defenseModelId: z.string().nullable(),
      prosecutorModelId: z.string().nullable(),
      judgeModelId: z.string().nullable(),
      strictness: z.number().int().min(1).max(5),
    })
    .optional(),
  tournamentSettings: z
    .object({
      judgeModelId: z.string().nullable(),
      ideasPerAgent: z.number().int().min(1).max(3),
      topK: z.number().int().min(1).max(3),
    })
    .optional(),
  contextMode: z.enum(['swap', 'append']).optional(),
  autoContinue: z
    .object({
      enabled: z.boolean(),
      delaySeconds: z.number().int().min(1).max(300),
      maxRounds: z.number().int().min(1).max(500).nullable(),
      endless: z.boolean(),
    })
    .optional(),
});

// =============================================================================
// RUN REQUEST
// =============================================================================

export const RunRequestSchema = z.object({
  chatId: z.string().uuid('Invalid chat ID'),
  userMessage: z.string().max(50000, 'Message too long').nullable().optional(),
  selectedAgents: z.array(AgentConfigSchema).min(1, 'At least one agent required'),
  policy: ChatPolicySchema,
});

// =============================================================================
// CHAT CREATE/UPDATE
// =============================================================================

export const CreateChatSchema = z.object({
  title: z.string().min(1).max(200).optional(),
});

export const UpdateChatSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  agents: z.array(AgentConfigSchema).optional(),
});

// =============================================================================
// VALIDATION HELPER
// =============================================================================

export interface ValidationResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export function validateRequest<T>(
  schema: z.ZodSchema<T>,
  data: unknown
): ValidationResult<T> {
  const result = schema.safeParse(data);
  
  if (result.success) {
    return { success: true, data: result.data };
  }
  // Format error message using Zod's built-in formatting
  const errorMessages = result.error.issues.map(issue => 
    `${issue.path.length > 0 ? issue.path.join('.') + ': ' : ''}${issue.message}`
  );
  return { success: false, error: errorMessages.join(', ') };
}
