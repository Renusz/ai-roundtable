import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

interface RouteParams {
  params: Promise<{ id: string; messageId: string }>;
}

// DELETE /api/chats/[id]/messages/[messageId] - Delete a specific message
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    const { id: chatId, messageId } = await params;

    // Verify the message belongs to this chat
    const message = await prisma.message.findFirst({
      where: { id: messageId, chatId },
    });

    if (!message) {
      return NextResponse.json(
        { error: 'Message not found' },
        { status: 404 }
      );
    }

    // Delete the message
    await prisma.message.delete({
      where: { id: messageId },
    });

    return NextResponse.json({ success: true, deletedMessageId: messageId });
  } catch (error) {
    console.error('Error deleting message:', error);
    return NextResponse.json(
      { error: 'Failed to delete message' },
      { status: 500 }
    );
  }
}
