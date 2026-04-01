// Council mode pipeline - 3-stage deliberation process

import prisma from '@/lib/prisma';
import type { AgentConfig } from '@/lib/types';
import {
  buildCouncilReviewPrompt,
  buildCouncilChairmanPrompt,
} from '@/lib/pipeline-prompts';
import { sendSSE, closeSSE, formatAgentError, sleep } from '../sse';
import { runDebugLog } from '../debug';
import {
  callOpenRouter,
  getFullModelId,
  isFreeAgent,
  generateAnonymizedLabels,
  parseRankingsFromResponse,
} from '../openrouter';
import type { PipelineContext, AgentInfo } from './types';

export async function runCouncilPipeline(ctx: PipelineContext): Promise<void> {
  const {
    controller,
    chatId,
    policy,
    apiKey,
    enabledAgents,
    currentRound,
    userMessage,
    agentMap,
    body,
    buildRetryNotifier,
    applyResponseLength,
  } = ctx;

  const councilSettings = policy.councilSettings || body.councilSettings;

  runDebugLog(`[Council] Starting Council mode with ${enabledAgents.length} agents`);

  const originalQuery = userMessage || '(Continue the discussion)';
  const anonymizedLabels = generateAnonymizedLabels(enabledAgents.length);

  // Create mapping: agentModelId -> anonymizedLabel
  const agentToLabel = new Map<string, string>();
  const labelToAgent = new Map<string, { modelId: string; displayName: string }>();
  enabledAgents.forEach((agent, index) => {
    agentToLabel.set(agent.modelId, anonymizedLabels[index]);
    labelToAgent.set(anonymizedLabels[index], {
      modelId: agent.modelId,
      displayName: agent.displayName,
    });
  });

  // ========== STAGE 1: First Opinions (Parallel) ==========
  runDebugLog(`[Council] Stage 1: First Opinions - querying ${enabledAgents.length} agents in parallel`);
  sendSSE(controller, 'council_stage', { stage: 'first_opinions', total: 3, current: 1 });

  // Send start for all agents
  for (const agentConfig of enabledAgents) {
    const agentInfo = agentMap.get(agentConfig.modelId);
    if (agentInfo) {
      sendSSE(controller, 'agent_start', {
        agentId: agentInfo.id,
        displayName: agentInfo.displayName,
        color: agentInfo.color,
        councilStage: 'first_opinions',
      });
    }
  }

  // Collect first opinions in parallel
  const firstOpinions: Array<{
    agentConfig: AgentConfig;
    agentInfo: AgentInfo;
    content: string;
    anonymizedId: string;
  }> = [];

  const shouldThrottleCouncil = enabledAgents.some(isFreeAgent);
  const councilBatchSize = shouldThrottleCouncil ? 2 : enabledAgents.length;
  const councilDelayMs = shouldThrottleCouncil ? 400 : 0;

  const runOpinion = async (agentConfig: AgentConfig) => {
    const agentInfo = agentMap.get(agentConfig.modelId);
    if (!agentInfo) return null;

    const systemPrompt = applyResponseLength(
      agentConfig.systemPrompt +
        `\n\nYou are "${agentConfig.displayName}". Provide your best, most thoughtful response to the user's query.`,
      agentConfig
    );
    const fullModelId = getFullModelId(agentConfig);

    try {
      const response = await callOpenRouter(
        fullModelId,
        systemPrompt,
        [{ role: 'user', content: originalQuery }],
        policy,
        apiKey,
        agentConfig.pricing,
        buildRetryNotifier(agentConfig),
        {
          onToken: (token, fullContent) => {
            sendSSE(controller, 'agent_token', {
              agentId: agentInfo.id,
              token,
              fullContent,
              councilStage: 'first_opinions',
            });
          },
        }
      );

      // Save to database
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

      // Send SSE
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
        councilStage: 'first_opinions',
        anonymizedAgentId: agentToLabel.get(agentConfig.modelId),
      });

      return {
        agentConfig,
        agentInfo,
        content: response.content,
        anonymizedId: agentToLabel.get(agentConfig.modelId) || 'Unknown',
      };
    } catch (error) {
      const errorContent = formatAgentError(error);
      console.error(`[Council] Error from ${agentConfig.displayName}:`, errorContent);

      sendSSE(controller, 'agent_error', {
        speakerType: 'agent',
        content: errorContent,
        agentId: agentInfo.id,
        agent: agentInfo,
        councilStage: 'first_opinions',
      });

      return null;
    }
  };

  const opinionResults: Array<{
    agentConfig: AgentConfig;
    agentInfo: AgentInfo;
    content: string;
    anonymizedId: string;
  } | null> = [];

  for (let i = 0; i < enabledAgents.length; i += councilBatchSize) {
    const batch = enabledAgents.slice(i, i + councilBatchSize);
    const batchResults = await Promise.all(batch.map(runOpinion));
    opinionResults.push(...batchResults);
    if (councilDelayMs && i + councilBatchSize < enabledAgents.length) {
      await sleep(councilDelayMs);
    }
  }
  opinionResults.forEach(result => {
    if (result) firstOpinions.push(result);
  });

  if (firstOpinions.length < 2) {
    sendSSE(controller, 'error', { error: 'Not enough successful responses for Council deliberation' });
    closeSSE(controller);
    return;
  }

  sendSSE(controller, 'council_stage_complete', {
    stage: 'first_opinions',
    count: firstOpinions.length,
  });

  // ========== STAGE 2: Review & Rank ==========
  runDebugLog(`[Council] Stage 2: Review - each agent reviews ${firstOpinions.length - 1} other responses`);
  sendSSE(controller, 'council_stage', { stage: 'review', total: 3, current: 2 });

  const reviewResults: Array<{
    reviewerAgentId: string;
    reviewerDisplayName: string;
    reviewContent: string;
    rankings: Array<{ anonymizedId: string; rank: number; reasoning: string }>;
  }> = [];

  // Each agent reviews others (excluding their own response)
  for (const reviewer of firstOpinions) {
    const agentInfo = reviewer.agentInfo;

    sendSSE(controller, 'agent_start', {
      agentId: agentInfo.id,
      displayName: agentInfo.displayName,
      color: agentInfo.color,
      councilStage: 'review',
    });

    // Build responses to review (exclude reviewer's own)
    const responsesToReview = firstOpinions
      .filter(o => o.agentConfig.modelId !== reviewer.agentConfig.modelId)
      .map(o => ({
        anonymizedId: o.anonymizedId,
        content: o.content,
      }));

    const reviewPrompt = applyResponseLength(
      buildCouncilReviewPrompt({
        reviewerName: reviewer.agentConfig.displayName,
        originalQuery,
        candidateResponses: responsesToReview.map((response) => ({
          label: response.anonymizedId,
          content: response.content,
        })),
      }),
      reviewer.agentConfig
    );

    const fullModelId = getFullModelId(reviewer.agentConfig);

    try {
      const response = await callOpenRouter(
        fullModelId,
        reviewPrompt,
        [],
        policy,
        apiKey,
        reviewer.agentConfig.pricing,
        buildRetryNotifier(reviewer.agentConfig),
        {
          onToken: (token, fullContent) => {
            sendSSE(controller, 'agent_token', {
              agentId: agentInfo.id,
              token,
              fullContent,
              councilStage: 'review',
            });
          },
        }
      );

      const candidateIds = responsesToReview.map(r => r.anonymizedId);
      const rankings = parseRankingsFromResponse(response.content, candidateIds);

      reviewResults.push({
        reviewerAgentId: agentInfo.id,
        reviewerDisplayName: agentInfo.displayName,
        reviewContent: response.content,
        rankings,
      });

      // Save review as a message
      const reviewMsg = await prisma.message.create({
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

      sendSSE(controller, 'council_review', {
        id: reviewMsg.id,
        reviewerAgentId: agentInfo.id,
        reviewerDisplayName: agentInfo.displayName,
        content: response.content,
        rankings,
        usage: response.usage,
        reasoning: response.reasoning ?? null,
        councilStage: 'review',
      });
    } catch (error) {
      const errorContent = formatAgentError(error);
      const reviewContent = errorContent.replace('[Error:', '[Review Error:');
      console.error(`[Council] Review error from ${reviewer.agentConfig.displayName}:`, reviewContent);
      sendSSE(controller, 'agent_error', {
        content: reviewContent,
        agentId: agentInfo.id,
        agent: agentInfo,
        councilStage: 'review',
      });
    }
  }

  sendSSE(controller, 'council_stage_complete', {
    stage: 'review',
    count: reviewResults.length,
  });

  // ========== STAGE 3: Chairman Final Response ==========
  runDebugLog(`[Council] Stage 3: Final Response - Chairman synthesizing`);
  sendSSE(controller, 'council_stage', { stage: 'final_response', total: 3, current: 3 });

  // Find chairman agent
  const chairmanModelId = councilSettings?.chairmanModelId || enabledAgents[0].modelId;
  const chairmanConfig = enabledAgents.find(a => a.modelId === chairmanModelId) || enabledAgents[0];
  const chairmanInfo = agentMap.get(chairmanConfig.modelId);

  if (!chairmanInfo) {
    sendSSE(controller, 'error', { error: 'Chairman agent not found' });
    closeSSE(controller);
    return;
  }

  sendSSE(controller, 'agent_start', {
    agentId: chairmanInfo.id,
    displayName: chairmanInfo.displayName,
    color: chairmanInfo.color,
    councilStage: 'final_response',
    isChairman: true,
  });

  const responsesForChairman = firstOpinions.map(o => ({
    displayName: o.agentInfo.displayName,
    content: o.content,
  }));

  const rankingsForChairman = reviewResults
    .map((review) => `### ${review.reviewerDisplayName}'s Review:\n${review.reviewContent}`)
    .join('\n\n---\n\n');

  const chairmanPrompt = applyResponseLength(
    buildCouncilChairmanPrompt({
      chairmanName: chairmanConfig.displayName,
      originalQuery,
      memberResponses: responsesForChairman.map((response) => ({
        label: response.displayName,
        content: response.content,
      })),
      rankingsText: rankingsForChairman,
    }),
    chairmanConfig
  );

  const chairmanFullModelId = getFullModelId(chairmanConfig);

  try {
    const finalResponse = await callOpenRouter(
      chairmanFullModelId,
      chairmanPrompt,
      [],
      policy,
      apiKey,
      chairmanConfig.pricing,
      buildRetryNotifier(chairmanConfig),
      {
        onToken: (token, fullContent) => {
          sendSSE(controller, 'agent_token', {
            agentId: chairmanInfo.id,
            token,
            fullContent,
            councilStage: 'final_response',
          });
        },
      }
    );

    // Save final response
    const finalMsg = await prisma.message.create({
      data: {
        chatId,
        speakerType: 'agent',
        agentId: chairmanInfo.id,
        content: finalResponse.content,
        roundIndex: currentRound,
        hidden: false,
        promptTokens: finalResponse.usage?.promptTokens,
        completionTokens: finalResponse.usage?.completionTokens,
        totalTokens: finalResponse.usage?.totalTokens,
        estimatedCost: finalResponse.usage?.estimatedCost,
        reasoning: finalResponse.reasoning ?? null,
      },
    });

    sendSSE(controller, 'council_final', {
      id: finalMsg.id,
      content: finalResponse.content,
      chairmanAgentId: chairmanInfo.id,
      chairmanDisplayName: chairmanInfo.displayName,
      agent: chairmanInfo,
      usage: finalResponse.usage,
      reasoning: finalResponse.reasoning ?? null,
      councilStage: 'final_response',
    });
  } catch (error) {
    const errorContent = formatAgentError(error);
    const chairmanContent = errorContent.replace('[Error:', '[Chairman Error:');
    console.error(`[Council] Chairman error:`, chairmanContent);
    sendSSE(controller, 'agent_error', {
      content: chairmanContent,
      agentId: chairmanInfo.id,
      agent: chairmanInfo,
      councilStage: 'final_response',
    });
  }

  // Complete Council
  await prisma.run.create({
    data: {
      chatId,
      trigger: userMessage ? 'user' : 'continue',
      roundCount: 1,
    },
  });

  await prisma.chat.update({
    where: { id: chatId },
    data: { updatedAt: new Date() },
  });

  sendSSE(controller, 'council_complete', {
    stages: 3,
    opinions: firstOpinions.length,
    reviews: reviewResults.length,
  });
  sendSSE(controller, 'done', { showContinue: false, roundsCompleted: 1, isCouncil: true });

  closeSSE(controller);
}
