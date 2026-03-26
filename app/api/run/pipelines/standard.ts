// Standard mode pipeline - rounds-based execution

import prisma from '@/lib/prisma';
import type { AgentConfig } from '@/lib/types';
import { sendSSE, closeSSE, formatAgentError, sleep } from '../sse';
import { runDebugLog } from '../debug';
import { callOpenRouter, getFullModelId, isFreeAgent } from '../openrouter';
import { buildSystemPrompt, formatTranscript, getLatestSummaryFromMessages } from '../prompt-builder';
import { selectAgentsNatural, selectAgentPooled } from '../agent-selection';
import type { PipelineContext } from './types';

export async function runStandardPipeline(ctx: PipelineContext): Promise<void> {
  const {
    controller,
    chatId,
    policy,
    apiKey,
    enabledAgents,
    allAgents,
    currentRound,
    userMessage,
    agentMap,
    chatRecord: chat,
    body,
    buildRetryNotifier,
  } = ctx;

  const forceAgentModelId = body.forceAgentModelId;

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
      const forcedAgent = allAgents.find(a => a.modelId === forceAgentModelId);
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
}
