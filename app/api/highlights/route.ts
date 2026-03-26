import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

// POST /api/highlights - Toggle highlight on a message
export async function POST(request: NextRequest) {
  try {
    const { messageId, isHighlighted, highlightLabel } = await request.json();
    
    if (!messageId) {
      return NextResponse.json({ error: 'messageId is required' }, { status: 400 });
    }
    
    const message = await prisma.message.update({
      where: { id: messageId },
      data: {
        isHighlighted: isHighlighted ?? true,
        highlightLabel: highlightLabel || null,
      },
    });
    
    return NextResponse.json({ success: true, message });
  } catch (error) {
    console.error('Error toggling highlight:', error);
    return NextResponse.json({ error: 'Failed to toggle highlight' }, { status: 500 });
  }
}

// GET /api/highlights?chatId=xxx - Get all highlights for a chat
export async function GET(request: NextRequest) {
  try {
    const chatId = request.nextUrl.searchParams.get('chatId');
    
    if (!chatId) {
      return NextResponse.json({ error: 'chatId is required' }, { status: 400 });
    }
    
    const highlights = await prisma.message.findMany({
      where: {
        chatId,
        isHighlighted: true,
      },
      include: {
        agent: {
          select: { displayName: true, color: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    
    return NextResponse.json({ highlights });
  } catch (error) {
    console.error('Error fetching highlights:', error);
    return NextResponse.json({ error: 'Failed to fetch highlights' }, { status: 500 });
  }
}
