'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useSearchParams } from 'next/navigation';

interface OBSMessage {
  id: string;
  speakerType: string;
  content: string;
  isHighlighted?: boolean;
  highlightLabel?: string | null;
  hidden?: boolean;
  agent?: {
    displayName: string;
    color: string;
  } | null;
  webUIDisplayName?: string | null;
  webUIColor?: string | null;
  webUIProvider?: string | null;
}

export default function OBSOverlayPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const chatId = params.chatId as string;
  
  // Configurable options from URL params
  const theme = searchParams.get('theme') || 'dark';
  const fontSize = parseInt(searchParams.get('fontSize') || '32', 10);
  const showCount = parseInt(searchParams.get('showCount') || '3', 10);
  const autoScroll = searchParams.get('autoScroll') !== 'false';
  
  const [messages, setMessages] = useState<OBSMessage[]>([]);
  const [isPaused, setIsPaused] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  
  // Fetch messages
  const fetchMessages = useCallback(async () => {
    try {
      const res = await fetch(`/api/chats/${chatId}`);
      if (res.ok) {
        const data = await res.json();
        // API returns { chat: { messages: [...] } }
        const messages = data.chat?.messages || data.messages || [];
        const visibleMessages = messages.filter((m: OBSMessage) => !m.hidden);
        setMessages(visibleMessages);
        if (autoScroll && !isPaused) {
          setCurrentIndex(Math.max(0, visibleMessages.length - showCount));
        }
      }
    } catch (error) {
      console.error('Failed to fetch messages:', error);
    }
  }, [chatId, autoScroll, isPaused, showCount]);
  
  // Poll for updates every 2 seconds
  useEffect(() => {
    const initialFetchTimer = window.setTimeout(() => {
      void fetchMessages();
    }, 0);
    const interval = window.setInterval(() => {
      void fetchMessages();
    }, 2000);
    return () => {
      window.clearTimeout(initialFetchTimer);
      window.clearInterval(interval);
    };
  }, [fetchMessages]);
  
  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case ' ': // Space - pause/resume
          e.preventDefault();
          setIsPaused(p => !p);
          break;
        case 'ArrowLeft': // Previous
          e.preventDefault();
          setCurrentIndex(i => Math.max(0, i - 1));
          setIsPaused(true);
          break;
        case 'ArrowRight': // Next
          e.preventDefault();
          setCurrentIndex(i => Math.min(messages.length - showCount, i + 1));
          setIsPaused(true);
          break;
        case 'h': // Toggle highlight (would need API call)
        case 'H':
          // Mark current message as highlighted
          break;
        case 'f': // Toggle fullscreen
        case 'F':
          if (document.fullscreenElement) {
            document.exitFullscreen();
          } else {
            document.documentElement.requestFullscreen();
          }
          break;
        case 'Escape':
          setIsPaused(false);
          setCurrentIndex(Math.max(0, messages.length - showCount));
          break;
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [messages.length, showCount]);
  
  // Get visible messages slice
  const visibleMessages = messages.slice(currentIndex, currentIndex + showCount);
  
  const bgColor = theme === 'dark' ? '#0a0a0a' : '#ffffff';
  const textColor = theme === 'dark' ? '#ffffff' : '#000000';
  const mutedColor = theme === 'dark' ? '#888888' : '#666666';
  
  return (
    <div
      className="min-h-screen w-full p-8 flex flex-col justify-end"
      style={{
        backgroundColor: bgColor,
        color: textColor,
        fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
      }}
      ref={containerRef}
    >
      {/* Hint bar */}
      <div 
        className="fixed top-4 left-4 right-4 flex justify-between items-center text-xs opacity-30 hover:opacity-100 transition-opacity"
        style={{ color: mutedColor }}
      >
        <span>
          {isPaused ? '⏸ PAUSED' : '▶ LIVE'} | {messages.length} messages
        </span>
        <span>
          [Space] Pause | [←/→] Navigate | [F] Fullscreen | [Esc] Reset
        </span>
      </div>
      
      {/* Messages */}
      <div className="flex flex-col gap-6">
        {visibleMessages.map((msg, idx) => {
          const isLatest = idx === visibleMessages.length - 1;
          const isUser = msg.speakerType === 'user';
          const speakerName = isUser ? 'You' : (msg.agent?.displayName || msg.webUIDisplayName || 'Agent');
          const speakerColor = isUser ? '#3b82f6' : (msg.agent?.color || msg.webUIColor || '#dc2626');
          
          return (
            <div
              key={msg.id}
              className="animate-fade-in"
              style={{
                opacity: isLatest ? 1 : 0.7,
                transform: isLatest ? 'scale(1)' : 'scale(0.98)',
                transition: 'all 0.3s ease',
              }}
            >
              {/* Speaker label */}
              <div 
                className="flex items-center gap-3 mb-2"
                style={{ fontSize: fontSize * 0.5 }}
              >
                <div
                  className="w-4 h-4 rounded-full"
                  style={{ 
                    backgroundColor: speakerColor,
                    width: fontSize * 0.4,
                    height: fontSize * 0.4,
                  }}
                />
                <span className="font-bold" style={{ color: speakerColor }}>
                  {speakerName}
                </span>
                {msg.isHighlighted && (
                  <span className="text-yellow-500">
                    ⭐ {msg.highlightLabel || 'Highlight'}
                  </span>
                )}
              </div>
              
              {/* Message content */}
              <div
                className="leading-relaxed"
                style={{
                  fontSize,
                  paddingLeft: fontSize * 0.6,
                  borderLeft: `3px solid ${speakerColor}`,
                }}
              >
                {msg.content}
              </div>
            </div>
          );
        })}
      </div>
      
      {/* Navigation indicator */}
      {messages.length > showCount && (
        <div 
          className="fixed bottom-4 right-4 text-xs opacity-50"
          style={{ color: mutedColor }}
        >
          {currentIndex + 1} - {Math.min(currentIndex + showCount, messages.length)} of {messages.length}
        </div>
      )}
      
      <style jsx global>{`
        @keyframes fade-in {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-in {
          animation: fade-in 0.3s ease;
        }
        body { margin: 0; overflow: hidden; }
      `}</style>
    </div>
  );
}
