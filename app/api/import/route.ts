import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

interface ImportedMessage {
  speaker: string;
  speakerType: 'user' | 'agent' | 'system';
  content: string;
  timestamp?: string;
  color?: string;
  isHighlighted?: boolean;
  highlightLabel?: string;
}

interface ImportedChat {
  meta?: {
    title?: string;
    chatId?: string;
    exportedAt?: string;
  };
  messages: ImportedMessage[];
}

// POST /api/import - Import a chat from JSON or Markdown
export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const format = formData.get('format') as string || 'auto';
    
    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    
    const content = await file.text();
    const filename = file.name.toLowerCase();
    
    // Auto-detect format
    let detectedFormat = format;
    if (format === 'auto') {
      if (filename.endsWith('.json')) {
        detectedFormat = 'json';
      } else if (filename.endsWith('.md') || filename.endsWith('.markdown')) {
        detectedFormat = 'markdown';
      } else if (filename.endsWith('.txt')) {
        detectedFormat = 'text';
      } else {
        // Try to parse as JSON first
        try {
          JSON.parse(content);
          detectedFormat = 'json';
        } catch {
          detectedFormat = 'markdown';
        }
      }
    }
    
    let importedChat: ImportedChat;
    
    if (detectedFormat === 'json') {
      importedChat = parseJSON(content);
    } else {
      importedChat = parseMarkdownOrText(content);
    }
    
    if (importedChat.messages.length === 0) {
      return NextResponse.json({ error: 'No messages found in file' }, { status: 400 });
    }
    
    // Create the chat
    const title = importedChat.meta?.title || `Imported Chat (${new Date().toLocaleDateString()})`;
    
    const chat = await prisma.chat.create({
      data: {
        title,
        isWebUIChat: false,
      },
    });
    
    // Create messages
    const messages = await Promise.all(
      importedChat.messages.map(async (msg, index) => {
        // For agent messages, create an agent record
        let agentId: string | null = null;
        
        if (msg.speakerType === 'agent') {
          const agent = await prisma.agent.create({
            data: {
              chatId: chat.id,
              modelId: 'imported/agent',
              displayName: msg.speaker,
              color: msg.color || '#dc2626',
              enabled: true,
            },
          });
          agentId = agent.id;
        }
        
        return prisma.message.create({
          data: {
            chatId: chat.id,
            speakerType: msg.speakerType,
            agentId,
            content: msg.content,
            roundIndex: Math.floor(index / 2) + 1,
            hidden: false,
            isHighlighted: msg.isHighlighted || false,
            highlightLabel: msg.highlightLabel || null,
          },
        });
      })
    );
    
    return NextResponse.json({
      success: true,
      chatId: chat.id,
      title: chat.title,
      messageCount: messages.length,
    });
  } catch (error) {
    console.error('Import error:', error);
    return NextResponse.json({ error: 'Failed to import chat' }, { status: 500 });
  }
}

// Parse JSON export format
function parseJSON(content: string): ImportedChat {
  const data = JSON.parse(content);
  
  // Handle our own export format
  if (data.meta && Array.isArray(data.messages)) {
    return {
      meta: data.meta,
      messages: data.messages.map((m: Record<string, unknown>) => ({
        speaker: m.speaker as string || 'Unknown',
        speakerType: (m.speakerType as string) || (m.speaker === 'User' ? 'user' : 'agent'),
        content: m.content as string || '',
        timestamp: m.timestamp as string,
        color: m.color as string,
        isHighlighted: m.isHighlighted as boolean || false,
        highlightLabel: m.highlightLabel as string,
      })),
    };
  }
  
  // Handle simple array of messages
  if (Array.isArray(data)) {
    return {
      messages: data.map((m: Record<string, unknown>) => ({
        speaker: (m.speaker as string) || (m.role as string) || 'Unknown',
        speakerType: ((m.speakerType as string) || (m.role === 'user' ? 'user' : 'agent')) as 'user' | 'agent' | 'system',
        content: (m.content as string) || (m.text as string) || '',
      })),
    };
  }
  
  throw new Error('Unrecognized JSON format');
}

// Parse Markdown or plain text format
function parseMarkdownOrText(content: string): ImportedChat {
  const messages: ImportedMessage[] = [];
  const lines = content.split('\n');
  
  let currentSpeaker = '';
  let currentContent: string[] = [];
  let title = '';
  
  // Patterns to match
  const headerPattern = /^###?\s+(.+?)(\s+\*.*\*)?$/;  // ### Speaker or ## Speaker
  const speakerColonPattern = /^(.+?):\s*(.*)$/;  // Speaker: content
  const timestampPattern = /^\[(\d{2}:\d{2}:\d{2})\]\s+(.+?):\s*(.*)$/;  // [HH:MM:SS] Speaker: content
  
  const flushCurrentMessage = () => {
    if (currentSpeaker && currentContent.length > 0) {
      const speakerLower = currentSpeaker.toLowerCase();
      messages.push({
        speaker: currentSpeaker,
        speakerType: speakerLower === 'user' || speakerLower === 'you' ? 'user' : 'agent',
        content: currentContent.join('\n').trim(),
      });
    }
    currentContent = [];
  };
  
  for (const line of lines) {
    // Check for title
    if (line.startsWith('# ') && !title) {
      title = line.substring(2).trim();
      continue;
    }
    
    // Skip metadata lines
    if (line.startsWith('*Exported') || line === '---' || line.trim() === '') {
      continue;
    }
    
    // Check for header pattern (### Speaker)
    const headerMatch = line.match(headerPattern);
    if (headerMatch) {
      flushCurrentMessage();
      currentSpeaker = headerMatch[1].trim();
      continue;
    }
    
    // Check for timestamped pattern
    const timestampMatch = line.match(timestampPattern);
    if (timestampMatch) {
      flushCurrentMessage();
      currentSpeaker = timestampMatch[2].trim();
      if (timestampMatch[3]) {
        currentContent.push(timestampMatch[3]);
      }
      continue;
    }
    
    // Check for speaker:content pattern (only at start of new message)
    if (!currentSpeaker) {
      const colonMatch = line.match(speakerColonPattern);
      if (colonMatch && colonMatch[1].length < 30) { // Reasonable speaker name length
        currentSpeaker = colonMatch[1].trim();
        if (colonMatch[2]) {
          currentContent.push(colonMatch[2]);
        }
        continue;
      }
    }
    
    // Regular content line
    if (currentSpeaker) {
      currentContent.push(line);
    }
  }
  
  // Flush last message
  flushCurrentMessage();
  
  return {
    meta: title ? { title } : undefined,
    messages,
  };
}
