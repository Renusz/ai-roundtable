import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { parseStoredChatPolicy, serializeChatPolicy } from '@/lib/chat-policy';

// GET /api/chats - List all chats
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search");

    const where = search
      ? {
        OR: [
          {
            title: {
              contains: search,
            },
          },
          {
            messages: {
              some: {
                content: {
                  contains: search,
                },
              },
            },
          },
        ],
      }
      : {};

    const chats = await prisma.chat.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      include: {
        agents: true,
        _count: {
          select: { messages: true },
        },
      },
    });

    const chatsWithPolicy = chats.map((chat: typeof chats[number]) => ({
      ...chat,
      policy: parseStoredChatPolicy(chat.policy),
    }));

    return NextResponse.json({ chats: chatsWithPolicy });
  } catch (error) {
    console.error('Error fetching chats:', error);
    return NextResponse.json(
      { error: 'Failed to fetch chats' },
      { status: 500 }
    );
  }
}

// POST /api/chats - Create a new chat
export async function POST(request: NextRequest) {
  try {
    // Defensive: handle empty or invalid JSON body
    let body: Record<string, unknown> = {};
    try {
      const text = await request.text();
      if (text && text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      // Empty body is fine - use defaults
    }
    const title = typeof body.title === 'string' ? body.title : 'New Chat';
    const agents = Array.isArray(body.agents) ? body.agents : [];
    const incomingPolicy = body.policy;
    const serializedPolicy =
      incomingPolicy === undefined
        ? undefined
        : incomingPolicy === null
          ? null
          : serializeChatPolicy(incomingPolicy as Record<string, unknown>);

    if (incomingPolicy !== undefined && incomingPolicy !== null && serializedPolicy === null) {
      return NextResponse.json(
        { error: 'Invalid policy payload' },
        { status: 400 }
      );
    }

    const chat = await prisma.chat.create({
      data: {
        title,
        ...(serializedPolicy !== undefined ? { policy: serializedPolicy } : {}),
        agents: {
          create: agents.map((agent: { modelId: string; displayName: string; systemPrompt?: string; color?: string }) => ({
            modelId: agent.modelId,
            displayName: agent.displayName,
            systemPrompt: agent.systemPrompt || 'You are a helpful assistant.',
            color: agent.color || '#dc2626',
            enabled: true,
          })),
        },
      },
      include: {
        agents: true,
        messages: true,
      },
    });

    return NextResponse.json(
      {
        chat: {
          ...chat,
          policy: parseStoredChatPolicy(chat.policy),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Error creating chat:', error);
    return NextResponse.json(
      { error: 'Failed to create chat' },
      { status: 500 }
    );
  }
}

// DELETE /api/chats - Delete all chats (Clear Data)
export async function DELETE() {
  try {
    await prisma.chat.deleteMany();
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting all chats:', error);
    return NextResponse.json(
      { error: 'Failed to delete chats' },
      { status: 500 }
    );
  }
}
