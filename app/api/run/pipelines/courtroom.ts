// Courtroom pipeline

import prisma from '@/lib/prisma';
import type { AgentConfig } from '@/lib/types';
import {
  buildCourtroomWitnessPrompt,
  buildCourtroomDefensePrompt,
  buildCourtroomProsecutionPrompt,
  buildCourtroomDefenseRebuttalPrompt,
  buildCourtroomProsecutionRebuttalPrompt,
  buildCourtroomJudgePrompt,
} from '@/lib/pipeline-prompts';
import { sendSSE, formatAgentError } from '../sse';
import { runDebugLog } from '../debug';
import { callOpenRouter, getFullModelId } from '../openrouter';
import type { PipelineContext } from './types';

export async function runCourtroomPipeline(ctx: PipelineContext): Promise<void> {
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

  runDebugLog(`[Courtroom] Starting pipeline with ${enabledAgents.length} agents`);
  if (policy.agentOrder !== 'sequential') {
    runDebugLog(`[Courtroom] agentOrder="${policy.agentOrder}" is ignored — courtroom always runs a fixed sequential flow`);
  }
  const settings = policy.courtroomSettings;
  const originalQuery = userMessage || '(Continue the discussion)';

  const pick = (modelId: string | null | undefined, fallbackIndex: number) =>
    (modelId ? enabledAgents.find(a => a.modelId === modelId) : null) ||
    enabledAgents[fallbackIndex] ||
    enabledAgents[0];

  const witness = pick(settings?.witnessModelId, 0);
  const defense = pick(settings?.defenseModelId, 1);
  const prosecutor = pick(settings?.prosecutorModelId, 2);
  const judge = pick(settings?.judgeModelId, 3);
  const strictness = Math.max(1, Math.min(5, settings?.strictness ?? 3));

  const step = async (agentConfig: AgentConfig, label: string, prompt: string) => {
    const agentInfo = agentMap.get(agentConfig.modelId);
    if (!agentInfo) {
      throw new Error('Agent not found');
    }

    sendSSE(controller, 'agent_start', {
      agentId: agentInfo.id,
      displayName: `${agentInfo.displayName} (${label})`,
      color: agentInfo.color,
    });

    const fullModelId = getFullModelId(agentConfig);

    try {
      const response = await callOpenRouter(
        fullModelId,
        prompt,
        [],
        policy,
        apiKey,
        agentConfig.pricing,
        buildRetryNotifier(agentConfig)
      );

      const content = `**[${label}]**\n\n${response.content}`;
      const agentMsg = await prisma.message.create({
        data: {
          chatId,
          speakerType: 'agent',
          agentId: agentInfo.id,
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
        agentId: agentInfo.id,
        roundIndex: currentRound,
        hidden: false,
        agent: agentInfo,
        usage: response.usage,
        reasoning: response.reasoning ?? null,
      });

      return response.content;
    } catch (error) {
      const errorContent = formatAgentError(error);
      const content = `**[${label} Error]**\n\n${errorContent}`;
      const errorMsg = await prisma.message.create({
        data: {
          chatId,
          speakerType: 'agent',
          agentId: agentInfo.id,
          content,
          roundIndex: currentRound,
          hidden: false,
        },
      });

      sendSSE(controller, 'agent_error', {
        id: errorMsg.id,
        speakerType: 'agent',
        content,
        agentId: agentInfo.id,
        roundIndex: currentRound,
        hidden: false,
        agent: agentInfo,
      });

      throw error;
    }
  };

  try {
    const facts = await step(
      witness,
      'Witness',
      applyResponseLength(buildCourtroomWitnessPrompt(witness.displayName, originalQuery), witness)
    );

    const defenseArg = await step(
      defense,
      'Defense',
      applyResponseLength(buildCourtroomDefensePrompt(defense.displayName, facts), defense)
    );

    const prosecutionArg = await step(
      prosecutor,
      'Prosecution',
      applyResponseLength(
        buildCourtroomProsecutionPrompt(prosecutor.displayName, facts, defenseArg),
        prosecutor
      )
    );

    const defenseRebuttal = await step(
      defense,
      'Defense Rebuttal',
      applyResponseLength(
        buildCourtroomDefenseRebuttalPrompt(defense.displayName, prosecutionArg),
        defense
      )
    );

    const prosecutionRebuttal = await step(
      prosecutor,
      'Prosecution Rebuttal',
      applyResponseLength(
        buildCourtroomProsecutionRebuttalPrompt(prosecutor.displayName, defenseRebuttal),
        prosecutor
      )
    );

    await step(
      judge,
      'Judge',
      applyResponseLength(
        buildCourtroomJudgePrompt({
          judgeName: judge.displayName,
          strictness,
          facts,
          defenseArgument: defenseArg,
          prosecutionArgument: prosecutionArg,
          defenseRebuttal,
          prosecutionRebuttal,
        }),
        judge
      )
    );
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Courtroom pipeline failed';
    sendSSE(controller, 'error', { error: errorMessage });
  }
  await finalizePipeline();
}
