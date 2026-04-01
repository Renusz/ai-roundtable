// Tournament pipeline

import prisma from '@/lib/prisma';
import type { AgentConfig } from '@/lib/types';
import {
  buildTournamentIdeasPrompt,
  buildTournamentJudgePrompt,
  buildTournamentFollowUpPrompt,
} from '@/lib/pipeline-prompts';
import { sendSSE, formatAgentError } from '../sse';
import { runDebugLog } from '../debug';
import { callOpenRouter, getFullModelId } from '../openrouter';
import type { PipelineContext, AgentInfo } from './types';

export async function runTournamentPipeline(ctx: PipelineContext): Promise<void> {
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

  runDebugLog(`[Tournament] Starting pipeline with ${enabledAgents.length} agents`);
  const settings = policy.tournamentSettings;
  const originalQuery = userMessage || '(Continue the discussion)';
  const judge =
    (settings?.judgeModelId ? enabledAgents.find(a => a.modelId === settings.judgeModelId) : null) ||
    enabledAgents[0];
  const participants = enabledAgents.filter((agent) => agent.modelId !== judge.modelId);
  runDebugLog(
    `[Tournament] order=${policy.agentOrder}, judge=${judge.displayName}, participants=${participants.map((p) => p.displayName).join(', ')}`
  );
  if (participants.length === 0) {
    sendSSE(controller, 'error', { error: 'Tournament requires at least one non-judge agent.' });
    await finalizePipeline();
    return;
  }

  // Tournament stages can execute sequentially or in parallel (BYOK API mode only).
  const runParticipantsByOrder = async (
    stageLabel: string,
    runner: (agentConfig: AgentConfig) => Promise<void>
  ) => {
    if (policy.agentOrder === 'parallel') {
      runDebugLog(
        `[Tournament][${stageLabel}] Parallel start (${participants.length} participant(s))`
      );
      await Promise.all(participants.map(async (participant, index) => {
        runDebugLog(
          `[Tournament][${stageLabel}] -> (${index + 1}/${participants.length}) starting ${participant.displayName}`
        );
        await runner(participant);
        runDebugLog(
          `[Tournament][${stageLabel}] <- (${index + 1}/${participants.length}) finished ${participant.displayName}`
        );
      }));
      runDebugLog(`[Tournament][${stageLabel}] Parallel complete`);
      return;
    }
    if (policy.agentOrder !== 'sequential') {
      runDebugLog(
        `[Tournament] agentOrder="${policy.agentOrder}" is unsupported for tournament pipeline, falling back to sequential`
      );
    }
    runDebugLog(
      `[Tournament][${stageLabel}] Sequential start (${participants.length} participant(s))`
    );
    for (let i = 0; i < participants.length; i++) {
      const participant = participants[i];
      runDebugLog(
        `[Tournament][${stageLabel}] -> (${i + 1}/${participants.length}) running ${participant.displayName} (waiting for completion before next)`
      );
      await runner(participant);
      runDebugLog(
        `[Tournament][${stageLabel}] <- (${i + 1}/${participants.length}) finished ${participant.displayName}`
      );
    }
    runDebugLog(`[Tournament][${stageLabel}] Sequential complete`);
  };

  type TournamentSubmission = {
    agentConfig: AgentConfig;
    agentInfo: AgentInfo;
    content: string;
  };
  const firstRoundSubmissionsByModel = new Map<string, TournamentSubmission>();

  const propose = async (agentConfig: AgentConfig) => {
    const agentInfo = agentMap.get(agentConfig.modelId);
    if (!agentInfo) {
      runDebugLog(`[Tournament][Round 1] Skipping ${agentConfig.displayName} — agent not found in agentMap`);
      sendSSE(controller, 'agent_error', {
        speakerType: 'agent',
        content: `Agent "${agentConfig.displayName}" not found — skipped`,
        agentId: agentConfig.modelId,
      });
      return;
    }

    sendSSE(controller, 'agent_start', {
      agentId: agentInfo.id,
      displayName: `${agentInfo.displayName} (Round 1)`,
      color: agentInfo.color,
    });

    const prompt = applyResponseLength(
      buildTournamentIdeasPrompt({
        originalQuery,
        ideasPerAgent: settings?.ideasPerAgent,
      }),
      agentConfig
    );

    try {
      const response = await callOpenRouter(
        getFullModelId(agentConfig),
        prompt,
        [],
        policy,
        apiKey,
        agentConfig.pricing,
        buildRetryNotifier(agentConfig)
      );

      const content = `**[Tournament Round 1]**\n\n${response.content}`;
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

      if (response.content.trim().length > 0) {
        firstRoundSubmissionsByModel.set(agentConfig.modelId, {
          agentConfig,
          agentInfo,
          content: response.content.trim(),
        });
      }
      runDebugLog(
        `[Tournament][Round 1] ${agentConfig.displayName} succeeded (${response.content.trim().length} chars)`
      );
    } catch (error) {
      const errorContent = formatAgentError(error);
      runDebugLog(`[Tournament][Round 1] ${agentConfig.displayName} failed: ${errorContent}`);
      const content = `**[Tournament Round 1 Error]**\n\n${errorContent}`;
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
    }
  };

  await runParticipantsByOrder('Round 1 Ideas', propose);

  const firstRoundSubmissions = participants
    .map((participant) => firstRoundSubmissionsByModel.get(participant.modelId))
    .filter((submission): submission is TournamentSubmission => Boolean(submission));
  runDebugLog(
    `[Tournament][Round 1] Completed with ${firstRoundSubmissions.length}/${participants.length} valid submission(s)`
  );

  if (firstRoundSubmissions.length === 0) {
    sendSSE(controller, 'error', { error: 'No valid ideas were generated in Round 1.' });
    await finalizePipeline();
    return;
  }

  const judgeInfo = agentMap.get(judge.modelId);
  if (!judgeInfo) {
    sendSSE(controller, 'error', { error: 'Judge agent not found' });
    await finalizePipeline();
    return;
  }

  sendSSE(controller, 'agent_start', {
    agentId: judgeInfo.id,
    displayName: `${judgeInfo.displayName} (Judge Ranking)`,
    color: judgeInfo.color,
  });

  const judgePrompt = applyResponseLength(
    buildTournamentJudgePrompt({
      originalQuery,
      submissions: firstRoundSubmissions.map((submission) => ({
        label: submission.agentInfo.displayName,
        content: submission.content,
      })),
      topK: settings?.topK,
    }),
    judge
  );

  let judgeRankingText = '';
  try {
    runDebugLog(
      `[Tournament][Judge] Ranking ${firstRoundSubmissions.length} submission(s) with ${judge.displayName}`
    );
    const response = await callOpenRouter(
      getFullModelId(judge),
      judgePrompt,
      [],
      policy,
      apiKey,
      judge.pricing,
      buildRetryNotifier(judge)
    );

    judgeRankingText = response.content.trim();
    runDebugLog(
      `[Tournament][Judge] Ranking completed (${judgeRankingText.length} chars)`
    );
    const content = `**[Tournament Judge Ranking]**\n\n${response.content}`;
    const agentMsg = await prisma.message.create({
      data: {
        chatId,
        speakerType: 'agent',
        agentId: judgeInfo.id,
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
      agentId: judgeInfo.id,
      roundIndex: currentRound,
      hidden: false,
      agent: judgeInfo,
      usage: response.usage,
      reasoning: response.reasoning ?? null,
    });
  } catch (error) {
    const errorContent = formatAgentError(error);
    judgeRankingText = `[Judge error] ${errorContent}`;
    runDebugLog(`[Tournament][Judge] Ranking failed: ${errorContent}`);
    const content = `**[Tournament Judge Ranking Error]**\n\n${errorContent}`;
    const errorMsg = await prisma.message.create({
      data: {
        chatId,
        speakerType: 'agent',
        agentId: judgeInfo.id,
        content,
        roundIndex: currentRound,
        hidden: false,
      },
    });

    sendSSE(controller, 'agent_error', {
      id: errorMsg.id,
      speakerType: 'agent',
      content,
      agentId: judgeInfo.id,
      roundIndex: currentRound,
      hidden: false,
      agent: judgeInfo,
    });
  }

  const runFollowUp = async (agentConfig: AgentConfig) => {
    const agentInfo = agentMap.get(agentConfig.modelId);
    if (!agentInfo) {
      runDebugLog(`[Tournament][Follow-up] Skipping ${agentConfig.displayName} — agent not found in agentMap`);
      sendSSE(controller, 'agent_error', {
        speakerType: 'agent',
        content: `Agent "${agentConfig.displayName}" not found — skipped`,
        agentId: agentConfig.modelId,
      });
      return;
    }

    sendSSE(controller, 'agent_start', {
      agentId: agentInfo.id,
      displayName: `${agentInfo.displayName} (Follow-up)`,
      color: agentInfo.color,
    });

    const otherIdeas = firstRoundSubmissions
      .filter((submission) => submission.agentConfig.modelId !== agentConfig.modelId)
      .map((submission) => ({
        label: submission.agentInfo.displayName,
        content: submission.content,
      }));
    const ideasForPrompt = otherIdeas.length > 0
      ? otherIdeas
      : firstRoundSubmissions.map((submission) => ({
          label: submission.agentInfo.displayName,
          content: submission.content,
        }));

    const prompt = applyResponseLength(
      buildTournamentFollowUpPrompt({
        speakerName: agentConfig.displayName,
        originalQuery,
        firstRoundSubmissions: ideasForPrompt,
        judgeRanking: judgeRankingText || '[No ranking returned by judge]',
      }),
      agentConfig
    );

    try {
      const response = await callOpenRouter(
        getFullModelId(agentConfig),
        prompt,
        [],
        policy,
        apiKey,
        agentConfig.pricing,
        buildRetryNotifier(agentConfig)
      );

      const content = `**[Tournament Follow-up]**\n\n${response.content}`;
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
      runDebugLog(
        `[Tournament][Follow-up] ${agentConfig.displayName} succeeded (${response.content.trim().length} chars)`
      );
    } catch (error) {
      const errorContent = formatAgentError(error);
      runDebugLog(
        `[Tournament][Follow-up] ${agentConfig.displayName} failed: ${errorContent}`
      );
      const content = `**[Tournament Follow-up Error]**\n\n${errorContent}`;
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
    }
  };

  await runParticipantsByOrder('Follow-up', runFollowUp);
  runDebugLog('[Tournament] Pipeline complete');
  await finalizePipeline();
}
