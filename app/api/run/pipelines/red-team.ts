// Red Team pipeline

import prisma from '@/lib/prisma';
import type { AgentConfig } from '@/lib/types';
import {
  buildRedTeamBuilderPrompt,
  buildRedTeamCritiquePrompt,
  buildRedTeamRevisionPrompt,
  buildRedTeamJudgePrompt,
} from '@/lib/pipeline-prompts';
import { sendSSE, formatAgentError } from '../sse';
import { runDebugLog } from '../debug';
import { callOpenRouter, getFullModelId, type OpenRouterResponse } from '../openrouter';
import type { PipelineContext } from './types';

export async function runRedTeamPipeline(ctx: PipelineContext): Promise<void> {
  const {
    controller,
    chatId,
    policy,
    apiKey,
    enabledAgents,
    currentRound,
    userMessage,
    agentMap,
    buildRetryNotifier,
    applyResponseLength,
    finalizePipeline,
  } = ctx;

  runDebugLog(`[Red Team] Starting pipeline with ${enabledAgents.length} agents`);
  if (policy.agentOrder !== 'sequential') {
    runDebugLog(`[Red Team] agentOrder="${policy.agentOrder}" is ignored — red team always runs a fixed sequential flow`);
  }
  const settings = policy.redTeamSettings;
  const originalQuery = userMessage || '(Continue the discussion)';

  const builder =
    (settings?.builderModelId
      ? enabledAgents.find(a => a.modelId === settings.builderModelId)
      : null) || enabledAgents[0];
  const redTeam =
    (settings?.redTeamModelId
      ? enabledAgents.find(a => a.modelId === settings.redTeamModelId)
      : null) || enabledAgents.find(a => a.modelId !== builder.modelId) || builder;
  const judge =
    (settings?.judgeModelId ? enabledAgents.find(a => a.modelId === settings.judgeModelId) : null) || null;
  const intensity = Math.max(1, Math.min(5, settings?.intensity ?? 3));

  if (builder.modelId === redTeam.modelId) {
    runDebugLog(`[Red Team] WARNING: Builder and Red Team are the same agent (${builder.displayName}). Adversarial dynamic may be limited. Consider enabling at least 2 different agents.`);
    sendSSE(controller, 'pipeline_warning', {
      message: `Builder and Red Team are the same agent (${builder.displayName}). For a true adversarial dynamic, enable at least 2 different agents.`,
    });
  }

  const saveStage = async (
    agentConfig: AgentConfig,
    stage: string,
    content: string,
    usage?: OpenRouterResponse['usage'],
    reasoning?: string | null,
    eventType: 'agent_message' | 'agent_error' = 'agent_message'
  ) => {
    const agentInfo = agentMap.get(agentConfig.modelId);
    if (!agentInfo) return null;

    const fullContent = `**[${stage}]**\n\n${content}`;
    const agentMsg = await prisma.message.create({
      data: {
        chatId,
        speakerType: 'agent',
        agentId: agentInfo.id,
        content: fullContent,
        roundIndex: currentRound,
        hidden: false,
        promptTokens: usage?.promptTokens,
        completionTokens: usage?.completionTokens,
        totalTokens: usage?.totalTokens,
        estimatedCost: usage?.estimatedCost,
        reasoning: reasoning ?? null,
      },
    });

    sendSSE(controller, eventType, {
      id: agentMsg.id,
      speakerType: 'agent',
      content: fullContent,
      agentId: agentInfo.id,
      roundIndex: currentRound,
      hidden: false,
      agent: agentInfo,
      usage,
      reasoning: reasoning ?? null,
    });

    return agentMsg;
  };

  let builderSolution = '';
  let critique = '';
  let revised = '';

  try {
    const builderInfo = agentMap.get(builder.modelId);
    if (!builderInfo) {
      sendSSE(controller, 'error', { error: 'Builder agent not found' });
      await finalizePipeline();
      return;
    }

    sendSSE(controller, 'agent_start', {
      agentId: builderInfo.id,
      displayName: `${builderInfo.displayName} (Builder)`,
      color: builderInfo.color,
    });

    const prompt = applyResponseLength(
      buildRedTeamBuilderPrompt(builder.displayName, originalQuery),
      builder
    );

    const response = await callOpenRouter(
      getFullModelId(builder),
      prompt,
      [],
      policy,
      apiKey,
      builder.pricing,
      buildRetryNotifier(builder)
    );

    builderSolution = response.content;
    await saveStage(builder, 'Builder', builderSolution, response.usage, response.reasoning);
  } catch (error) {
    const errorContent = formatAgentError(error);
    await saveStage(builder, 'Builder Error', errorContent, undefined, undefined, 'agent_error');
    sendSSE(controller, 'error', { error: errorContent });
    await finalizePipeline();
    return;
  }

  try {
    const redTeamInfo = agentMap.get(redTeam.modelId);
    if (!redTeamInfo) {
      sendSSE(controller, 'error', { error: 'Red Team agent not found' });
      await finalizePipeline();
      return;
    }

    sendSSE(controller, 'agent_start', {
      agentId: redTeamInfo.id,
      displayName: `${redTeamInfo.displayName} (Red Team)`,
      color: redTeamInfo.color,
    });

    const prompt = applyResponseLength(
      buildRedTeamCritiquePrompt({
        redTeamName: redTeam.displayName,
        intensity,
        originalQuery,
        builderSolution,
      }),
      redTeam
    );

    const response = await callOpenRouter(
      getFullModelId(redTeam),
      prompt,
      [],
      policy,
      apiKey,
      redTeam.pricing,
      buildRetryNotifier(redTeam)
    );

    critique = response.content;
    await saveStage(redTeam, 'Red Team Critique', critique, response.usage, response.reasoning);
  } catch (error) {
    const errorContent = formatAgentError(error);
    await saveStage(redTeam, 'Red Team Error', errorContent, undefined, undefined, 'agent_error');
  }

  // Only run revision if we got a meaningful critique
  if (critique.trim().length > 0) {
    try {
      const builderInfo = agentMap.get(builder.modelId);
      if (!builderInfo) {
        sendSSE(controller, 'error', { error: 'Builder agent not found' });
        await finalizePipeline();
        return;
      }

      sendSSE(controller, 'agent_start', {
        agentId: builderInfo.id,
        displayName: `${builderInfo.displayName} (Revised)`,
        color: builderInfo.color,
      });

      const prompt = applyResponseLength(
        buildRedTeamRevisionPrompt({
          builderName: builder.displayName,
          originalQuery,
          builderSolution,
          critique,
        }),
        builder
      );

      const response = await callOpenRouter(
        getFullModelId(builder),
        prompt,
        [],
        policy,
        apiKey,
        builder.pricing,
        buildRetryNotifier(builder)
      );

      revised = response.content;
      await saveStage(builder, 'Revised Solution', revised, response.usage, response.reasoning);
    } catch (error) {
      const errorContent = formatAgentError(error);
      await saveStage(builder, 'Revision Error', errorContent, undefined, undefined, 'agent_error');
    }
  } else {
    runDebugLog('[Red Team] Skipping revision stage — no critique was produced');
  }

  if (judge) {
    try {
      const judgeInfo = agentMap.get(judge.modelId);
      if (!judgeInfo) {
        sendSSE(controller, 'error', { error: 'Judge agent not found' });
        await finalizePipeline();
        return;
      }

      sendSSE(controller, 'agent_start', {
        agentId: judgeInfo.id,
        displayName: `${judgeInfo.displayName} (Judge)`,
        color: judgeInfo.color,
      });

      const prompt = applyResponseLength(
        buildRedTeamJudgePrompt({
          judgeName: judge.displayName,
          originalQuery,
          revisedSolution: revised || builderSolution,
        }),
        judge
      );

      const response = await callOpenRouter(
        getFullModelId(judge),
        prompt,
        [],
        policy,
        apiKey,
        judge.pricing,
        buildRetryNotifier(judge)
      );

      await saveStage(judge, 'Judge Verdict', response.content, response.usage, response.reasoning);
    } catch (error) {
      const errorContent = formatAgentError(error);
      await saveStage(judge, 'Judge Error', errorContent, undefined, undefined, 'agent_error');
    }
  }
  await finalizePipeline();
}
