import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

// PATCH /api/chats/organize - Bulk organize chats (pin, folder, delete)
export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      chatIds?: unknown;
      action?: unknown;
      value?: unknown;
    };
    const chatIds = Array.isArray(body.chatIds)
      ? body.chatIds.filter((chatId): chatId is string => typeof chatId === 'string' && chatId.length > 0)
      : [];
    const action = typeof body.action === 'string' ? body.action : '';
    const value = typeof body.value === 'string' ? body.value : null;
    
    if (!Array.isArray(chatIds) || chatIds.length === 0) {
      return NextResponse.json({ error: 'chatIds array is required' }, { status: 400 });
    }
    
    if (!action) {
      return NextResponse.json({ error: 'action is required' }, { status: 400 });
    }
    
    let result;
    
    switch (action) {
      case 'pin':
        result = await prisma.chat.updateMany({
          where: { id: { in: chatIds } },
          data: { isPinned: true },
        });
        break;
        
      case 'unpin':
        result = await prisma.chat.updateMany({
          where: { id: { in: chatIds } },
          data: { isPinned: false },
        });
        break;
        
      case 'togglePin':
        // Have to do individually for toggle
        const chats: Array<{ id: string; isPinned: boolean }> = await prisma.chat.findMany({
          where: { id: { in: chatIds } },
          select: { id: true, isPinned: true },
        });
        await Promise.all(
          chats.map((chat) =>
            prisma.chat.update({
              where: { id: chat.id },
              data: { isPinned: !chat.isPinned },
            })
          )
        );
        result = { count: chats.length };
        break;
        
      case 'setFolder':
        result = await prisma.chat.updateMany({
          where: { id: { in: chatIds } },
          data: { folder: value || null },
        });
        break;
        
      case 'removeFromFolder':
        result = await prisma.chat.updateMany({
          where: { id: { in: chatIds } },
          data: { folder: null },
        });
        break;
        
      case 'delete':
        result = await prisma.chat.deleteMany({
          where: { id: { in: chatIds } },
        });
        break;
        
      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }
    
    return NextResponse.json({
      success: true,
      action,
      affected: result.count,
    });
  } catch (error) {
    console.error('Organize error:', error);
    return NextResponse.json({ error: 'Failed to organize chats' }, { status: 500 });
  }
}

// GET /api/chats/organize - Get all folders
export async function GET() {
  try {
    const folders: Array<{ folder: string | null }> = await prisma.chat.findMany({
      where: { folder: { not: null } },
      select: { folder: true },
      distinct: ['folder'],
    });
    
    const pinnedCount = await prisma.chat.count({
      where: { isPinned: true },
    });
    
    return NextResponse.json({
      folders: folders
        .map((folderEntry) => folderEntry.folder)
        .filter((folderName): folderName is string => Boolean(folderName)),
      pinnedCount,
    });
  } catch (error) {
    console.error('Get folders error:', error);
    return NextResponse.json({ error: 'Failed to get folders' }, { status: 500 });
  }
}
