import { describe, it, expect } from 'vitest';
import { AgentConfigSchema, ChatPolicySchema, RunRequestSchema, validateRequest } from '../validation';

describe('AgentConfigSchema', () => {
  const validAgent = {
    modelId: 'openai/gpt-4',
    displayName: 'GPT-4',
    systemPrompt: 'You are a helpful assistant.',
    enabled: true,
    color: '#dc2626',
  };

  it('accepts a valid agent config', () => {
    const result = AgentConfigSchema.safeParse(validAgent);
    expect(result.success).toBe(true);
  });

  it('accepts a valid agent with optional fields', () => {
    const result = AgentConfigSchema.safeParse({
      ...validAgent,
      id: 'agent-1',
      variant: 'free',
      talkativeness: 75,
      muted: false,
      responseLength: 4,
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing modelId', () => {
    const { modelId: _, ...noModelId } = validAgent;
    const result = AgentConfigSchema.safeParse(noModelId);
    expect(result.success).toBe(false);
  });

  it('rejects empty modelId', () => {
    const result = AgentConfigSchema.safeParse({ ...validAgent, modelId: '' });
    expect(result.success).toBe(false);
  });

  it('rejects invalid color format', () => {
    const result = AgentConfigSchema.safeParse({ ...validAgent, color: 'red' });
    expect(result.success).toBe(false);
  });

  it('rejects color with wrong length', () => {
    const result = AgentConfigSchema.safeParse({ ...validAgent, color: '#fff' });
    expect(result.success).toBe(false);
  });

  it('rejects system prompt too long', () => {
    const result = AgentConfigSchema.safeParse({
      ...validAgent,
      systemPrompt: 'x'.repeat(10001),
    });
    expect(result.success).toBe(false);
  });

  it('rejects displayName exceeding max length', () => {
    const result = AgentConfigSchema.safeParse({
      ...validAgent,
      displayName: 'a'.repeat(101),
    });
    expect(result.success).toBe(false);
  });
});

describe('ChatPolicySchema', () => {
  const validPolicy = {
    mode: 'nRoundsThenPause' as const,
    roundLimit: 1,
    messagesPerAgentPerRound: 1,
    agentOrder: 'sequential' as const,
    maxTokensPerAgent: 2048,
    autoMaxTokens: true,
    temperature: 0.7,
    responseLength: 3,
  };

  it('accepts a valid chat policy', () => {
    const result = ChatPolicySchema.safeParse(validPolicy);
    expect(result.success).toBe(true);
  });

  it('rejects invalid mode', () => {
    const result = ChatPolicySchema.safeParse({ ...validPolicy, mode: 'invalid' });
    expect(result.success).toBe(false);
  });

  it('rejects temperature below 0', () => {
    const result = ChatPolicySchema.safeParse({ ...validPolicy, temperature: -0.1 });
    expect(result.success).toBe(false);
  });

  it('rejects temperature above 2', () => {
    const result = ChatPolicySchema.safeParse({ ...validPolicy, temperature: 2.1 });
    expect(result.success).toBe(false);
  });

  it('accepts temperature at boundaries', () => {
    expect(ChatPolicySchema.safeParse({ ...validPolicy, temperature: 0 }).success).toBe(true);
    expect(ChatPolicySchema.safeParse({ ...validPolicy, temperature: 2 }).success).toBe(true);
  });

  it('rejects roundLimit of 0', () => {
    const result = ChatPolicySchema.safeParse({ ...validPolicy, roundLimit: 0 });
    expect(result.success).toBe(false);
  });

  it('accepts all valid modes', () => {
    const modes = ['nRoundsThenPause', 'userRequiredEveryRound', 'council', 'divergeConverge', 'redTeam', 'courtroom', 'tournament'];
    for (const mode of modes) {
      const result = ChatPolicySchema.safeParse({ ...validPolicy, mode });
      expect(result.success).toBe(true);
    }
  });
});

describe('RunRequestSchema', () => {
  const validRequest = {
    chatId: '550e8400-e29b-41d4-a716-446655440000',
    selectedAgents: [
      {
        modelId: 'openai/gpt-4',
        displayName: 'GPT-4',
        systemPrompt: 'Helper',
        enabled: true,
        color: '#dc2626',
      },
    ],
    policy: {
      mode: 'nRoundsThenPause' as const,
      roundLimit: 1,
      messagesPerAgentPerRound: 1,
      agentOrder: 'sequential' as const,
      maxTokensPerAgent: 2048,
      autoMaxTokens: true,
      temperature: 0.7,
      responseLength: 3,
    },
  };

  it('accepts a valid run request', () => {
    const result = RunRequestSchema.safeParse(validRequest);
    expect(result.success).toBe(true);
  });

  it('rejects missing chatId', () => {
    const { chatId: _, ...noChatId } = validRequest;
    const result = RunRequestSchema.safeParse(noChatId);
    expect(result.success).toBe(false);
  });

  it('rejects non-UUID chatId', () => {
    const result = RunRequestSchema.safeParse({ ...validRequest, chatId: 'not-a-uuid' });
    expect(result.success).toBe(false);
  });

  it('rejects empty agents array', () => {
    const result = RunRequestSchema.safeParse({ ...validRequest, selectedAgents: [] });
    expect(result.success).toBe(false);
  });

  it('accepts null userMessage', () => {
    const result = RunRequestSchema.safeParse({ ...validRequest, userMessage: null });
    expect(result.success).toBe(true);
  });
});

describe('validateRequest', () => {
  it('returns success with valid data', () => {
    const result = validateRequest(AgentConfigSchema, {
      modelId: 'test/model',
      displayName: 'Test',
      systemPrompt: '',
      enabled: true,
      color: '#000000',
    });
    expect(result.success).toBe(true);
    expect(result.data).toBeDefined();
  });

  it('returns error string for invalid data', () => {
    const result = validateRequest(AgentConfigSchema, { modelId: '' });
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(typeof result.error).toBe('string');
  });
});
