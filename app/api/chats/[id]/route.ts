import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { parseStoredChatPolicy, serializeChatPolicy } from '@/lib/chat-policy';

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/chats/[id] - Get single chat with messages and agents
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;

    const chat = await prisma.chat.findUnique({
      where: { id },
      include: {
        agents: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            agent: {
              select: {
                id: true,
                displayName: true,
                color: true,
                modelId: true,
              },
            },
          },
        },
      },
    });

    if (!chat) {
      return NextResponse.json(
        { error: 'Chat not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      chat: {
        ...chat,
        policy: parseStoredChatPolicy(chat.policy),
      },
    });
  } catch (error) {
    console.error('Error fetching chat:', error);
    return NextResponse.json(
      { error: 'Failed to fetch chat' },
      { status: 500 }
    );
  }
}

// DELETE /api/chats/[id] - Delete a chat
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;

    await prisma.chat.delete({
      where: { id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting chat:', error);
    return NextResponse.json(
      { error: 'Failed to delete chat' },
      { status: 500 }
    );
  }
}

// PATCH /api/chats/[id] - Update chat (title, pin, folder, agents)
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;

    // Defensive: handle empty or invalid JSON body
    let body: Record<string, unknown> = {};
    try {
      const text = await request.text();
      if (text && text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      // Empty body - nothing to update
      return NextResponse.json({ error: 'No data provided' }, { status: 400 });
    }

    const { title, agents, isPinned, folder, policy } = body;

    const updateData: { title?: string; isPinned?: boolean; folder?: string | null; policy?: string | null } = {};
    if (typeof title === 'string' && title.trim().length > 0) {
      updateData.title = title;
    }
    if (typeof isPinned === 'boolean') {
      updateData.isPinned = isPinned;
    }
    if (typeof folder === 'string') {
      const trimmed = folder.trim();
      updateData.folder = trimmed.length > 0 ? trimmed : null;
    } else if (folder === null) {
      updateData.folder = null;
    }
    if (policy !== undefined) {
      if (policy === null) {
        updateData.policy = null;
      } else {
        const serializedPolicy = serializeChatPolicy(policy as Record<string, unknown>);
        if (!serializedPolicy) {
          return NextResponse.json({ error: 'Invalid policy payload' }, { status: 400 });
        }
        updateData.policy = serializedPolicy;
      }
    }

    // Update chat
    const chat = await prisma.chat.update({
      where: { id },
      data: updateData,
      include: {
        agents: true,
        messages: true,
      },
    });

    // If agents provided, update them
    if (agents && Array.isArray(agents)) {
      // Delete existing agents and recreate
      await prisma.agent.deleteMany({ where: { chatId: id } });

      for (const agent of agents) {
        await prisma.agent.create({
          data: {
            chatId: id,
            modelId: agent.modelId,
            displayName: agent.displayName,
            systemPrompt: agent.systemPrompt || 'You are a helpful assistant.',
            color: agent.color || '#dc2626',
            enabled: agent.enabled ?? true,
          },
        });
      }

      // Refetch with updated agents
      const updatedChat = await prisma.chat.findUnique({
        where: { id },
        include: {
          agents: true,
          messages: true,
        },
      });

      return NextResponse.json({
        chat: updatedChat
          ? {
              ...updatedChat,
              policy: parseStoredChatPolicy(updatedChat.policy),
            }
          : null,
      });
    }

    return NextResponse.json({
      chat: {
        ...chat,
        policy: parseStoredChatPolicy(chat.policy),
      },
    });
  } catch (error) {
    console.error('Error updating chat:', error);
    return NextResponse.json(
      { error: 'Failed to update chat' },
      { status: 500 }
    );
  }
}
