import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { DEFAULT_SUMMARIZATION_SETTINGS } from '@/lib/types';

// Default summarization prompt (SillyTavern-inspired)
const DEFAULT_SUMMARY_PROMPT = `Summarize the most important facts and events in the conversation so far. If a summary already exists, use that as a base and expand with new facts. Limit the summary to {{words}} words or less. Your response should include nothing but the summary.`;

const SUMMARIZE_ENABLED = process.env.SUMMARIZE_SERVER_KEY_ENABLED === 'true';
const SUMMARIZE_ALLOW_DEV = process.env.SUMMARIZE_ALLOW_DEV === 'true';
const SUMMARIZE_AUTH_TOKEN = process.env.SUMMARIZE_AUTH_TOKEN || '';
const RATE_LIMIT_WINDOW_MS = Number(process.env.SUMMARIZE_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000);
const RATE_LIMIT_MAX = Number(process.env.SUMMARIZE_RATE_LIMIT_MAX || 30);

type RateLimitEntry = { count: number; resetAt: number };
const rateLimitStore = new Map<string, RateLimitEntry>();

function getClientId(request: NextRequest): string {
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (forwardedFor) {
    return forwardedFor.split(',')[0]?.trim() || 'unknown';
  }
  return request.headers.get('x-real-ip') || 'unknown';
}

function getAuthToken(request: NextRequest): string | null {
  const headerToken = request.headers.get('x-summarize-token');
  if (headerToken) return headerToken;
  const authHeader = request.headers.get('authorization');
  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function applyRateLimit(request: NextRequest): { allowed: boolean; remaining: number; resetAt: number } {
  const key = getClientId(request);
  const now = Date.now();
  const entry = rateLimitStore.get(key);
  if (!entry || entry.resetAt <= now) {
    const resetAt = now + RATE_LIMIT_WINDOW_MS;
    rateLimitStore.set(key, { count: 1, resetAt });
    return { allowed: true, remaining: Math.max(0, RATE_LIMIT_MAX - 1), resetAt };
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return { allowed: false, remaining: 0, resetAt: entry.resetAt };
  }
  entry.count += 1;
  rateLimitStore.set(key, entry);
  return { allowed: true, remaining: Math.max(0, RATE_LIMIT_MAX - entry.count), resetAt: entry.resetAt };
}

function guardSummarize(request: NextRequest): NextResponse | null {
  const isProd = process.env.NODE_ENV === 'production';
  if (!SUMMARIZE_ENABLED || (!isProd && !SUMMARIZE_ALLOW_DEV)) {
    return NextResponse.json(
      { error: 'Summarization server key is disabled for this environment' },
      { status: 403 }
    );
  }

  if (!SUMMARIZE_AUTH_TOKEN) {
    return NextResponse.json(
      { error: 'Summarization auth token not configured' },
      { status: 500 }
    );
  }

  const token = getAuthToken(request);
  if (!token || token !== SUMMARIZE_AUTH_TOKEN) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  const rateLimit = applyRateLimit(request);
  if (!rateLimit.allowed) {
    const retryAfter = Math.ceil((rateLimit.resetAt - Date.now()) / 1000);
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please try again later.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.max(1, retryAfter)),
          'X-RateLimit-Remaining': '0',
        },
      }
    );
  }

  return null;
}

interface MessageForSummary {
  speakerType: string;
  content: string;
  agent?: { displayName: string } | null;
  webUIDisplayName?: string | null;
}

// Format messages for summarization
function formatMessagesForSummary(messages: MessageForSummary[]): string {
  return messages
    .map((m) => {
      const speaker =
        m.speakerType === 'user'
          ? 'User'
          : m.agent?.displayName || m.webUIDisplayName || 'Agent';
      return `${speaker}: ${m.content}`;
    })
    .join('\n\n');
}

// Call OpenRouter to generate summary
async function generateSummaryWithAI(
  previousSummary: string | null,
  newMessages: MessageForSummary[],
  targetWords: number,
  apiKey: string
): Promise<string> {
  const prompt = DEFAULT_SUMMARY_PROMPT.replace('{{words}}', String(targetWords));

  let userContent = '';
  if (previousSummary) {
    userContent = `Previous summary:\n${previousSummary}\n\nNew conversation to incorporate:\n${formatMessagesForSummary(newMessages)}`;
  } else {
    userContent = `Conversation to summarize:\n${formatMessagesForSummary(newMessages)}`;
  }

  // Use a fast, cheap model for summarization
  const summarizeModel = 'google/gemini-2.0-flash-001';

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/Renusz/ai-roundtable',
      'X-Title': 'AI Roundtable',
    },
    body: JSON.stringify({
      model: summarizeModel,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: userContent },
      ],
      max_tokens: 500,
      temperature: 0.3, // Lower temperature for consistent summaries
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error('Summarization API error:', errorText);
    throw new Error(`Summarization failed: ${response.status}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content?.trim() || '';
}

// Get the latest summary from chat messages
function getLatestSummary(
  messages: Array<{ summary?: string | null }>
): string | null {
  // Find the most recent message with a summary
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].summary) {
      return messages[i].summary!;
    }
  }
  return null;
}

// Get index of the latest summary
function getLatestSummaryIndex(
  messages: Array<{ summary?: string | null }>
): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].summary) {
      return i;
    }
  }
  return -1;
}

// Count words in messages
function countWords(messages: MessageForSummary[]): number {
  return messages.reduce((total, m) => {
    return total + m.content.split(/\s+/).length;
  }, 0);
}

// Check if summarization should be triggered
export function shouldSummarize(
  messages: Array<{ summary?: string | null; content: string; speakerType: string }>,
  settings: {
    enabled: boolean;
    promptInterval: number;
    promptForceWords: number;
    paused: boolean;
  }
): boolean {
  if (!settings.enabled || settings.paused) {
    return false;
  }

  const lastSummaryIndex = getLatestSummaryIndex(messages);
  const messagesSinceLastSummary = messages.length - 1 - lastSummaryIndex;

  // Check message interval
  if (settings.promptInterval > 0 && messagesSinceLastSummary >= settings.promptInterval) {
    return true;
  }

  // Check word count (if enabled)
  if (settings.promptForceWords > 0) {
    const newMessages = messages.slice(lastSummaryIndex + 1);
    const wordCount = countWords(newMessages as MessageForSummary[]);
    if (wordCount >= settings.promptForceWords) {
      return true;
    }
  }

  return false;
}

// POST /api/summarize - Trigger summarization for a chat
export async function POST(request: NextRequest) {
  try {
    const guard = guardSummarize(request);
    if (guard) return guard;

    const { chatId, force = false } = await request.json();

    if (!chatId) {
      return NextResponse.json({ error: 'chatId is required' }, { status: 400 });
    }

    // Get API key from environment
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'OpenRouter API key not configured' },
        { status: 500 }
      );
    }

    // Get chat with messages
    const chat = await prisma.chat.findUnique({
      where: { id: chatId },
      include: {
        messages: {
          where: { hidden: false },
          orderBy: { createdAt: 'asc' },
          include: { agent: { select: { displayName: true } } },
        },
      },
    });

    if (!chat) {
      return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
    }

    // Get settings (use chat overrides or defaults)
    const settings = {
      enabled: chat.summaryEnabled ?? DEFAULT_SUMMARIZATION_SETTINGS.enabled,
      promptInterval: chat.summaryInterval ?? DEFAULT_SUMMARIZATION_SETTINGS.promptInterval,
      promptForceWords: DEFAULT_SUMMARIZATION_SETTINGS.promptForceWords,
      promptWords: chat.summaryWordLimit ?? DEFAULT_SUMMARIZATION_SETTINGS.promptWords,
      paused: chat.summaryPaused ?? DEFAULT_SUMMARIZATION_SETTINGS.paused,
    };

    // Check if we should summarize (unless forced)
    if (!force && !shouldSummarize(chat.messages, settings)) {
      return NextResponse.json({
        success: true,
        skipped: true,
        reason: 'Summarization threshold not reached',
      });
    }

    // Get previous summary and new messages
    const latestSummary = getLatestSummary(chat.messages);
    const lastSummaryIndex = getLatestSummaryIndex(chat.messages);
    const newMessages = chat.messages.slice(lastSummaryIndex + 1);

    if (newMessages.length === 0) {
      return NextResponse.json({
        success: true,
        skipped: true,
        reason: 'No new messages to summarize',
      });
    }

    // Generate summary
    const summary = await generateSummaryWithAI(
      latestSummary,
      newMessages,
      settings.promptWords,
      apiKey
    );

    if (!summary) {
      return NextResponse.json({ error: 'Empty summary generated' }, { status: 500 });
    }

    // Store summary on the latest message
    const latestMessage = chat.messages[chat.messages.length - 1];
    await prisma.message.update({
      where: { id: latestMessage.id },
      data: { summary },
    });

    return NextResponse.json({
      success: true,
      summary,
      messageId: latestMessage.id,
      messagesSummarized: newMessages.length,
    });
  } catch (error) {
    console.error('Summarization error:', error);
    return NextResponse.json(
      { error: 'Failed to generate summary' },
      { status: 500 }
    );
  }
}

// GET /api/summarize?chatId=xxx - Get current summary for a chat
export async function GET(request: NextRequest) {
  try {
    const guard = guardSummarize(request);
    if (guard) return guard;

    const chatId = request.nextUrl.searchParams.get('chatId');

    if (!chatId) {
      return NextResponse.json({ error: 'chatId is required' }, { status: 400 });
    }

    // Get messages with summaries
    const messages = await prisma.message.findMany({
      where: { chatId, hidden: false },
      orderBy: { createdAt: 'asc' },
      select: { id: true, summary: true, createdAt: true },
    });

    const latestSummary = getLatestSummary(messages);
    const lastSummaryIndex = getLatestSummaryIndex(messages);
    const messagesSinceLastSummary = messages.length - 1 - lastSummaryIndex;

    return NextResponse.json({
      summary: latestSummary,
      lastSummaryMessageId: lastSummaryIndex >= 0 ? messages[lastSummaryIndex].id : null,
      messagesSinceLastSummary,
      totalMessages: messages.length,
    });
  } catch (error) {
    console.error('Get summary error:', error);
    return NextResponse.json({ error: 'Failed to get summary' }, { status: 500 });
  }
}

// PATCH /api/summarize - Update summarization settings for a chat
export async function PATCH(request: NextRequest) {
  try {
    const guard = guardSummarize(request);
    if (guard) return guard;

    const { chatId, enabled, interval, wordLimit, paused } = await request.json();

    if (!chatId) {
      return NextResponse.json({ error: 'chatId is required' }, { status: 400 });
    }

    const updateData: Record<string, unknown> = {};

    if (typeof enabled === 'boolean') {
      updateData.summaryEnabled = enabled;
    }
    if (typeof interval === 'number') {
      updateData.summaryInterval = interval;
    }
    if (typeof wordLimit === 'number') {
      updateData.summaryWordLimit = wordLimit;
    }
    if (typeof paused === 'boolean') {
      updateData.summaryPaused = paused;
    }

    const chat = await prisma.chat.update({
      where: { id: chatId },
      data: updateData,
      select: {
        id: true,
        summaryEnabled: true,
        summaryInterval: true,
        summaryWordLimit: true,
        summaryPaused: true,
      },
    });

    return NextResponse.json({ success: true, settings: chat });
  } catch (error) {
    console.error('Update settings error:', error);
    return NextResponse.json(
      { error: 'Failed to update settings' },
      { status: 500 }
    );
  }
}

// Auto-adjust calculation (SillyTavern-inspired)
export async function autoAdjustInterval(chatId: string): Promise<number> {
  const messages: Array<{ content: string }> = await prisma.message.findMany({
    where: { chatId, hidden: false, speakerType: { not: 'system' } },
    select: { content: true },
  });

  if (messages.length < 5) {
    return DEFAULT_SUMMARIZATION_SETTINGS.promptInterval;
  }

  // Calculate average words per message
  const totalWords = messages.reduce(
    (sum, m) => sum + m.content.split(/\s+/).length,
    0
  );
  const avgWordsPerMessage = totalWords / messages.length;

  // Estimate tokens (rough: 1 token ≈ 0.75 words, so ~1.33 tokens per word)
  const tokensPerWord = 1.33;
  const contextLimit = 8000; // Conservative estimate

  // How many messages fit in context?
  const avgTokensPerMessage = avgWordsPerMessage * tokensPerWord;
  const messagesPerContext = Math.floor(contextLimit / avgTokensPerMessage);

  // Summarize at 75% of capacity, rounded to nearest 5
  const interval = Math.max(5, Math.floor((messagesPerContext * 0.75) / 5) * 5);

  return Math.min(interval, 50); // Cap at 50
}
