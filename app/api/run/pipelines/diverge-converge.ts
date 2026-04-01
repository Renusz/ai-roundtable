// Diverge-Converge pipeline

import prisma from '@/lib/prisma';
import type { AgentConfig } from '@/lib/types';
import { buildConvergeSynthesisPrompt } from '@/lib/pipeline-prompts';
import { sendSSE, formatAgentError, sleep } from '../sse';
import { runDebugLog } from '../debug';
import { callOpenRouter, getFullModelId, isFreeAgent } from '../openrouter';
import { buildSystemPrompt, formatTranscript, getLatestSummaryFromMessages } from '../prompt-builder';
import type { PipelineContext, AgentInfo } from './types';

export async function runDivergeConvergePipeline(ctx: PipelineContext): Promise<void> {
  const {
    controller,
    chatId,
    policy,
    apiKey,
    enabledAgents,
    currentRound,
    userMessage,
    agentMap,
    chatRecord: chat,
    buildRetryNotifier,
    applyResponseLength,
    finalizePipeline,
  } = ctx;

  runDebugLog(`[Diverge->Converge] Starting with ${enabledAgents.length} agents`);
  if (policy.agentOrder !== 'parallel' && policy.agentOrder !== 'sequential') {
    runDebugLog(`[Diverge->Converge] agentOrder="${policy.agentOrder}" is not applicable — diverge phase always runs in parallel`);
  }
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
    agentInfo: AgentInfo;
    content: string;
  }> = [];

  const runDiverge = async (agentConfig: AgentConfig) => {
    const agentInfo = agentMap.get(agentConfig.modelId);
    if (!agentInfo) {
      runDebugLog(`[Diverge->Converge] Skipping ${agentConfig.displayName} — agent not found in agentMap`);
      sendSSE(controller, 'agent_error', {
        speakerType: 'agent',
        content: `Agent "${agentConfig.displayName}" not found — skipped`,
        agentId: agentConfig.modelId,
      });
      return null;
    }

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

  // Separate free and paid agents so free-tier throttling doesn't slow down paid agents
  const freeAgents = enabledAgents.filter(isFreeAgent);
  const paidAgents = enabledAgents.filter(a => !isFreeAgent(a));

  // Run paid agents all at once (no throttle needed)
  if (paidAgents.length > 0) {
    const paidResults = await Promise.all(paidAgents.map(runDiverge));
    paidResults.forEach(result => {
      if (result) divergeResults.push(result);
    });
  }

  // Run free agents in small batches with delay
  const freeBatchSize = 2;
  const freeDelayMs = 400;
  for (let i = 0; i < freeAgents.length; i += freeBatchSize) {
    const batch = freeAgents.slice(i, i + freeBatchSize);
    const batchResults = await Promise.all(batch.map(runDiverge));
    batchResults.forEach(result => {
      if (result) divergeResults.push(result);
    });
    if (i + freeBatchSize < freeAgents.length) {
      await sleep(freeDelayMs);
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
}
