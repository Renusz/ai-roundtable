// Shared types for pipeline modules

import type { AgentConfig, ChatPolicy, RunRequest } from '@/lib/types';
import type { FetchRetryInfo } from '@/lib/api-utils';
import type { ChatRecord, OpenRouterResponse } from '../openrouter';

export type AgentInfo = {
  id: string;
  modelId: string;
  displayName: string;
  color: string;
};

export interface PipelineContext {
  controller: ReadableStreamDefaultController;
  chatId: string;
  policy: ChatPolicy;
  apiKey: string;
  enabledAgents: AgentConfig[];
  allAgents: AgentConfig[];  // selectedAgents from the request
  currentRound: number;
  chatRecord: ChatRecord;
  userMessage: string | null;
  agentMap: Map<string, AgentInfo>;
  body: RunRequest;  // Full request body for access to councilSettings, forceAgentModelId etc.
  buildRetryNotifier: (agentConfig: AgentConfig) => (info: FetchRetryInfo) => void;
  applyResponseLength: (prompt: string, agentConfig: AgentConfig) => string;
  finalizePipeline: (extra?: Record<string, unknown>) => Promise<void>;
}
