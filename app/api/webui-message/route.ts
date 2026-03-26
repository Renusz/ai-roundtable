/**
 * Web UI Message API
 * POST /api/webui-message - Save a Web UI message to the database
 */

import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { 
      chatId, 
      speakerType, 
      content, 
      roundIndex = 0,
      // For agent messages from Web UI
      webUIProvider,
      webUIDisplayName,
      webUIColor,
      // For user messages with attachments
      attachment,
    } = body;

    if (!chatId || !speakerType || !content) {
      return NextResponse.json(
        { error: 'chatId, speakerType, and content are required' },
        { status: 400 }
      );
    }

    // First, ensure the chat is marked as Web UI chat
    await prisma.chat.update({
      where: { id: chatId },
      data: { isWebUIChat: true },
    });

    // Create the message - no agentId FK for Web UI messages
    const message = await prisma.message.create({
      data: {
        chatId,
        speakerType,
        agentId: null, // Web UI messages don't have Agent FK
        content,
        roundIndex,
        hidden: false,
        // Store Web UI provider info
        webUIProvider: webUIProvider || null,
        webUIDisplayName: webUIDisplayName || null,
        webUIColor: webUIColor || null,
        // Store attachment as JSON string
        attachment: attachment ? JSON.stringify(attachment) : null,
      },
    });

    console.log('[webui-message] Saved message:', message.id, speakerType, webUIProvider || 'user');

    return NextResponse.json({ message }, { status: 201 });
  } catch (error) {
    console.error('Error saving Web UI message:', error);
    return NextResponse.json(
      { error: 'Failed to save message' },
      { status: 500 }
    );
  }
}
