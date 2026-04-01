import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import type { RunRequest } from '@/lib/types';
import type { FetchRetryInfo } from '@/lib/api-utils';
import { sendSSE, closeSSE } from './sse';
import { appendResponseLengthInstruction } from './prompt-builder';
import type { ChatRecord } from './openrouter';
import {
  runCouncilPipeline,
  runDivergeConvergePipeline,
  runRedTeamPipeline,
  runCourtroomPipeline,
  runTournamentPipeline,
  runStandardPipeline,
  type PipelineContext,
} from './pipelines';

// POST /api/run - Streaming orchestrator endpoint
export async function POST(request: NextRequest) {
  // Parse and validate request body
  let body: RunRequest;
  try {
    const rawBody = await request.json();

    // Basic validation
    if (!rawBody.chatId || typeof rawBody.chatId !== 'string') {
      return new Response(JSON.stringify({ error: 'Invalid chatId' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (!Array.isArray(rawBody.selectedAgents) || rawBody.selectedAgents.length === 0) {
      return new Response(JSON.stringify({ error: 'At least one agent is required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (rawBody.userMessage && typeof rawBody.userMessage === 'string' && rawBody.userMessage.length > 50000) {
      return new Response(JSON.stringify({ error: 'Message too long (max 50000 chars)' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    body = rawBody as RunRequest;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const { chatId, userMessage, selectedAgents, policy } = body;

  // Get API key from header (user-provided) - no fallback to env var for security
  const userApiKey = request.headers.get('X-OpenRouter-Key');
  const apiKey = userApiKey || '';

  if (!apiKey) {
    return new Response(JSON.stringify({ error: 'No API key provided. Please add your OpenRouter API key.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const stream = new ReadableStream({
    async start(controller) {
      try {
        // Validate chat exists
        const chat = (await prisma.chat.findUnique({
          where: { id: chatId },
          include: {
            messages: {
              orderBy: { createdAt: 'asc' },
              include: {
                agent: {
                  select: { displayName: true },
                },
              },
            },
            agents: true,
          },
        })) as ChatRecord | null;

        if (!chat) {
          sendSSE(controller, 'error', { error: 'Chat not found' });
          closeSSE(controller);
          return;
        }

        // Get current max round index
        const maxRound = chat.messages.length > 0
          ? Math.max(...chat.messages.map((m: { roundIndex: number }) => m.roundIndex))
          : 0;

        let currentRound = maxRound;

        // If user message provided, save and stream it
        if (userMessage) {
          currentRound++;
          const userMsg = await prisma.message.create({
            data: {
              chatId,
              speakerType: 'user',
              content: userMessage,
              roundIndex: currentRound,
              hidden: false,
            },
          });

          // Send user message confirmation immediately
          sendSSE(controller, 'user_confirmed', {
            id: userMsg.id,
            speakerType: 'user',
            content: userMessage,
            roundIndex: currentRound,
            hidden: false,
            agent: null,
          });
        } else {
          // "Continue" mode - add hidden system message
          currentRound++;
          await prisma.message.create({
            data: {
              chatId,
              speakerType: 'system',
              content: '(Continue the discussion. No new user input.)',
              roundIndex: currentRound,
              hidden: true,
            },
          });
        }

        // Update or create agents for this chat
        const agentMap = new Map<string, { id: string; modelId: string; displayName: string; color: string }>();

        for (const agentConfig of selectedAgents) {
          if (!agentConfig.enabled) continue;

          let agent = chat.agents.find((a: { modelId: string }) => a.modelId === agentConfig.modelId);

          if (!agent) {
            agent = await prisma.agent.create({
              data: {
                chatId,
                modelId: agentConfig.modelId,
                displayName: agentConfig.displayName,
                systemPrompt: agentConfig.systemPrompt,
                color: agentConfig.color,
                enabled: true,
              },
            });
          } else {
            agent = await prisma.agent.update({
              where: { id: agent.id },
              data: {
                displayName: agentConfig.displayName,
                systemPrompt: agentConfig.systemPrompt,
                color: agentConfig.color,
                enabled: agentConfig.enabled,
              },
            });
          }

          if (!agent) continue;

          agentMap.set(agentConfig.modelId, {
            id: agent.id,
            modelId: agent.modelId,
            displayName: agent.displayName,
            color: agent.color,
          });
        }

        // Get enabled agents
        const enabledAgents = selectedAgents.filter(a => a.enabled);
        const applyResponseLength = (prompt: string, agentConfig: typeof enabledAgents[number]) =>
          appendResponseLengthInstruction(prompt, agentConfig, policy);

        const buildRetryNotifier = (agentConfig: typeof enabledAgents[number]) => (info: FetchRetryInfo) => {
          const agentInfo = agentMap.get(agentConfig.modelId);
          sendSSE(controller, 'retry', {
            agentId: agentInfo?.id ?? agentConfig.modelId,
            displayName: agentConfig.displayName,
            attempt: info.attempt,
            maxRetries: info.maxRetries,
            delayMs: info.delayMs,
            status: info.status,
            reason: info.reason,
          });
        };

        const finalizePipeline = async (extra?: Record<string, unknown>) => {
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

          sendSSE(controller, 'done', { showContinue: false, roundsCompleted: 1, ...extra });
          closeSSE(controller);
        };

        // Build pipeline context
        const ctx: PipelineContext = {
          controller,
          chatId,
          policy,
          apiKey,
          enabledAgents,
          allAgents: selectedAgents,
          currentRound,
          chatRecord: chat,
          userMessage: userMessage || null,
          agentMap,
          body,
          buildRetryNotifier,
          applyResponseLength,
          finalizePipeline,
        };

        // Dispatch to the appropriate pipeline based on policy.mode
        const councilSettings = policy.councilSettings || body.councilSettings;
        if (policy.mode === 'council') {
          if (!councilSettings?.enabled) {
            sendSSE(controller, 'error', { error: 'Council mode requires councilSettings.enabled to be true.' });
            closeSSE(controller);
            return;
          }
          if (enabledAgents.length < 2) {
            sendSSE(controller, 'error', { error: 'Council mode requires at least 2 enabled agents.' });
            closeSSE(controller);
            return;
          }
          await runCouncilPipeline(ctx);
          return;
        }

        if (policy.mode === 'divergeConverge') {
          await runDivergeConvergePipeline(ctx);
          return;
        }

        if (policy.mode === 'redTeam') {
          await runRedTeamPipeline(ctx);
          return;
        }

        if (policy.mode === 'courtroom') {
          await runCourtroomPipeline(ctx);
          return;
        }

        if (policy.mode === 'tournament') {
          await runTournamentPipeline(ctx);
          return;
        }

        // Default: standard rounds-based execution
        await runStandardPipeline(ctx);
      } catch (error) {
        console.error('Error in streaming run endpoint:', error);
        sendSSE(controller, 'error', { error: 'Failed to run chat' });
        closeSSE(controller);
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
