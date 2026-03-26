/**
 * Export utilities for video creators
 * Phase 1: Core export functions (Markdown, JSON, Clean Script, Timestamped)
 */

export interface ExportMessage {
  id: string;
  speakerType: "user" | "agent" | "system";
  content: string;
  createdAt: string | Date;
  agent?: {
    displayName: string;
    color?: string;
  } | null;
  // Web UI mode fields
  webUIDisplayName?: string | null;
  webUIColor?: string | null;
  webUIProvider?: string | null;
  // Phase 2: Timing data
  startTime?: string | Date | null;
  endTime?: string | Date | null;
  durationMs?: number | null;
  // Phase 3: Highlight data
  isHighlighted?: boolean;
  highlightLabel?: string | null;
}

export interface ExportOptions {
  includeTimestamps?: boolean;
  includeSystemMessages?: boolean;
  includeMetadata?: boolean;
  chatTitle?: string;
  chatId?: string;
  hideControls?: boolean;
  autoplayEnabled?: boolean;
}

// ============================================================================
// FORMAT AS MARKDOWN
// ============================================================================

export function formatAsMarkdown(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  const {
    includeTimestamps = true,
    includeSystemMessages = false,
    chatTitle = "AI Roundtable",
  } = options;

  const lines: string[] = [];

  // Header
  lines.push(`# ${chatTitle}`);
  lines.push("");
  lines.push(`*Exported on ${new Date().toLocaleString()}*`);
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const msg of messages) {
    if (msg.speakerType === "system" && !includeSystemMessages) continue;

    const speaker = getSpeakerName(msg);
    const timestamp = includeTimestamps ? formatTimestamp(msg.createdAt) : "";
    const highlightPrefix = msg.isHighlighted
      ? `⭐ **[${msg.highlightLabel || "HIGHLIGHT"}]** `
      : "";

    if (includeTimestamps) {
      lines.push(`### ${speaker} *${timestamp}*`);
    } else {
      lines.push(`### ${speaker}`);
    }
    lines.push("");
    lines.push(`${highlightPrefix}${msg.content}`);
    lines.push("");
  }

  return lines.join("\n");
}

// ============================================================================
// FORMAT AS JSON
// ============================================================================

export function formatAsJSON(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  const {
    includeSystemMessages = false,
    chatTitle = "AI Roundtable",
    chatId,
  } = options;

  const filteredMessages = includeSystemMessages
    ? messages
    : messages.filter((m) => m.speakerType !== "system");

  const exportData = {
    meta: {
      title: chatTitle,
      chatId: chatId,
      exportedAt: new Date().toISOString(),
      messageCount: filteredMessages.length,
      version: "1.0",
    },
    messages: filteredMessages.map((msg) => ({
      id: msg.id,
      speaker: getSpeakerName(msg),
      speakerType: msg.speakerType,
      content: msg.content,
      timestamp: new Date(msg.createdAt).toISOString(),
      color: msg.agent?.color,
      isHighlighted: msg.isHighlighted || false,
      highlightLabel: msg.highlightLabel || null,
      timing: msg.startTime
        ? {
            startTime: new Date(msg.startTime).toISOString(),
            endTime: msg.endTime ? new Date(msg.endTime).toISOString() : null,
            durationMs: msg.durationMs,
          }
        : null,
    })),
  };

  return JSON.stringify(exportData, null, 2);
}

// ============================================================================
// FORMAT AS CLEAN SCRIPT (No timestamps, just speaker: content)
// ============================================================================

export function formatAsCleanScript(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  const { includeSystemMessages = false } = options;

  const lines: string[] = [];

  for (const msg of messages) {
    if (msg.speakerType === "system" && !includeSystemMessages) continue;

    const speaker = getSpeakerName(msg);
    const highlightPrefix = msg.isHighlighted
      ? `[${msg.highlightLabel || "HIGHLIGHT"}] `
      : "";

    lines.push(`${speaker}: ${highlightPrefix}${msg.content}`);
    lines.push("");
  }

  return lines.join("\n");
}

// ============================================================================
// FORMAT AS TIMESTAMPED SCRIPT
// ============================================================================

export function formatAsTimestampedScript(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  const { includeSystemMessages = false } = options;

  const lines: string[] = [];

  for (const msg of messages) {
    if (msg.speakerType === "system" && !includeSystemMessages) continue;

    const speaker = getSpeakerName(msg);
    const timestamp = formatTimestamp(msg.createdAt);
    const highlightPrefix = msg.isHighlighted
      ? `[${msg.highlightLabel || "HIGHLIGHT"}] `
      : "";

    lines.push(`[${timestamp}] ${speaker}: ${highlightPrefix}${msg.content}`);
    lines.push("");
  }

  return lines.join("\n");
}

// ============================================================================
// PHASE 2: SRT SUBTITLE FORMAT
// ============================================================================

export function formatAsSRT(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  const { includeSystemMessages = false } = options;

  const lines: string[] = [];
  let subtitleIndex = 1;

  // Calculate cumulative time if no timing data
  let cumulativeMs = 0;
  const DEFAULT_DURATION_MS = 3000; // 3 seconds per message if no timing
  const GAP_MS = 100; // 100ms gap between subtitles

  for (const msg of messages) {
    if (msg.speakerType === "system" && !includeSystemMessages) continue;

    const speaker = getSpeakerName(msg);

    // Use actual timing if available, otherwise calculate
    let startMs: number;
    let endMs: number;

    if (msg.startTime && msg.endTime) {
      startMs = new Date(msg.startTime).getTime();
      endMs = new Date(msg.endTime).getTime();
    } else if (msg.durationMs) {
      startMs = cumulativeMs;
      endMs = startMs + msg.durationMs;
      cumulativeMs = endMs + GAP_MS;
    } else {
      // Estimate based on content length (roughly 150 words per minute)
      const words = msg.content.split(/\s+/).length;
      const estimatedDuration = Math.max(DEFAULT_DURATION_MS, words * 400); // ~400ms per word
      startMs = cumulativeMs;
      endMs = startMs + estimatedDuration;
      cumulativeMs = endMs + GAP_MS;
    }

    // Format time as HH:MM:SS,mmm
    const startTime = formatSRTTime(startMs);
    const endTime = formatSRTTime(endMs);

    // SRT format
    lines.push(String(subtitleIndex));
    lines.push(`${startTime} --> ${endTime}`);
    lines.push(`[${speaker}]`);
    lines.push(msg.content);
    lines.push("");

    subtitleIndex++;
  }

  return lines.join("\n");
}

// ============================================================================
// VTT FORMAT (WebVTT for web players)
// ============================================================================

export function formatAsVTT(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  const srt = formatAsSRT(messages, options);

  // Convert SRT to VTT
  // VTT uses . instead of , for milliseconds
  const vtt = srt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");

  return `WEBVTT\n\n${vtt}`;
}

// ============================================================================
// PHASE 3: HIGHLIGHTS ONLY EXPORT
// ============================================================================

export function formatHighlightsOnly(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  void options;
  const highlightedMessages = messages.filter((m) => m.isHighlighted);

  if (highlightedMessages.length === 0) {
    return "# No highlights found\n\nMark moments with the highlight button to create a highlight reel.";
  }

  const lines: string[] = [];
  lines.push("# Highlight Reel");
  lines.push("");
  lines.push(`*${highlightedMessages.length} highlighted moments*`);
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const msg of highlightedMessages) {
    const speaker = getSpeakerName(msg);
    const timestamp = formatTimestamp(msg.createdAt);
    const label = msg.highlightLabel || "Highlight";

    lines.push(`## ${label}`);
    lines.push(`**${speaker}** *${timestamp}*`);
    lines.push("");
    lines.push(`> ${msg.content}`);
    lines.push("");
  }

  return lines.join("\n");
}

// ============================================================================
// DOWNLOAD HELPER
// ============================================================================

export function downloadAsFile(
  content: string,
  filename: string,
  mimeType: string = "text/plain",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();

  // Cleanup
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function getSpeakerName(msg: ExportMessage): string {
  if (msg.speakerType === "user") return "User";
  if (msg.speakerType === "system") return "System";
  // Check agent displayName first, then webUIDisplayName for Web UI chats
  return msg.agent?.displayName || msg.webUIDisplayName || "Agent";
}

function formatTimestamp(date: string | Date): string {
  const d = new Date(date);
  return d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatSRTTime(ms: number): string {
  // Convert to relative time from start (for recordings)
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const milliseconds = ms % 1000;

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(milliseconds).padStart(3, "0")}`;
}
// ============================================================================
// EXPORT TYPES
// ============================================================================

export type ExportFormat =
  | "markdown"
  | "json"
  | "clean"
  | "timestamped"
  | "srt"
  | "vtt"
  | "highlights"
  | "animated";

export function exportChat(
  messages: ExportMessage[],
  format: ExportFormat,
  options: ExportOptions = {},
): { content: string; filename: string; mimeType: string } {
  const baseFilename = (options.chatTitle || "chat")
    .replace(/[^a-z0-9]/gi, "_")
    .toLowerCase();
  const timestamp = new Date().toISOString().slice(0, 10);

  switch (format) {
    case "markdown":
      return {
        content: formatAsMarkdown(messages, options),
        filename: `${baseFilename}_${timestamp}.md`,
        mimeType: "text/markdown",
      };
    case "json":
      return {
        content: formatAsJSON(messages, options),
        filename: `${baseFilename}_${timestamp}.json`,
        mimeType: "application/json",
      };
    case "clean":
      return {
        content: formatAsCleanScript(messages, options),
        filename: `${baseFilename}_clean_${timestamp}.txt`,
        mimeType: "text/plain",
      };
    case "timestamped":
      return {
        content: formatAsTimestampedScript(messages, options),
        filename: `${baseFilename}_timestamped_${timestamp}.txt`,
        mimeType: "text/plain",
      };
    case "srt":
      return {
        content: formatAsSRT(messages, options),
        filename: `${baseFilename}_${timestamp}.srt`,
        mimeType: "text/plain",
      };
    case "vtt":
      return {
        content: formatAsVTT(messages, options),
        filename: `${baseFilename}_${timestamp}.vtt`,
        mimeType: "text/vtt",
      };
    case "highlights":
      return {
        content: formatHighlightsOnly(messages, options),
        filename: `${baseFilename}_highlights_${timestamp}.md`,
        mimeType: "text/markdown",
      };
    case "animated":
      return {
        content: formatAsAnimatedHTML(messages, options),
        filename: `${baseFilename}_animated_${timestamp}.html`,
        mimeType: "text/html",
      };
    default:
      throw new Error(`Unknown export format: ${format}`);
  }
}

// ============================================================================
// FORMAT AS ANIMATED HTML REPLAY
// ============================================================================

export function formatAsAnimatedHTML(
  messages: ExportMessage[],
  options: ExportOptions = {},
): string {
  const { 
    chatTitle = "AI Roundtable", 
    includeSystemMessages = false,
    hideControls = true,
    autoplayEnabled = true 
  } = options;
  
  const filteredMessages = includeSystemMessages
    ? messages
    : messages.filter((m) => m.speakerType !== "system");

  // Generate message data as JSON for the animation
  const messageData = filteredMessages.map((msg) => ({
    speaker: getSpeakerName(msg),
    speakerType: msg.speakerType,
    content: msg.content,
    color: msg.agent?.color || msg.webUIColor || (msg.speakerType === "user" ? "#3b82f6" : "#6b7280"),
    provider: msg.webUIProvider || msg.agent?.displayName || "",
  }));

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(chatTitle)} - Animated Replay</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #0f0f0f 0%, #1a1a2e 50%, #16213e 100%);
      min-height: 100vh;
      color: #f0f0f0;
      display: flex;
      flex-direction: column;
    }
    
    .header {
      padding: 20px 24px;
      border-bottom: 1px solid rgba(255,255,255,0.1);
      background: rgba(0,0,0,0.3);
      backdrop-filter: blur(10px);
    }
    
    .header h1 {
      font-size: 1.25rem;
      font-weight: 600;
      color: #fff;
    }
    
    .header .subtitle {
      font-size: 0.8rem;
      color: rgba(255,255,255,0.5);
      margin-top: 4px;
    }
    
    .chat-container {
      flex: 1;
      padding: 24px;
      max-width: 1000px;
      margin: 0 auto;
      width: 100%;
      overflow-y: auto;
      scroll-behavior: smooth;
    }
    
    .message {
      display: flex;
      gap: 12px;
      margin-bottom: 16px;
      opacity: 0;
      transform: translateY(20px);
      animation: fadeInUp 0.4s ease forwards;
    }
    
    .message.user {
      flex-direction: row-reverse;
    }
    
    .avatar {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 600;
      font-size: 0.9rem;
      color: white;
      flex-shrink: 0;
      overflow: hidden;
    }
    
    .avatar-img {
      width: 28px;
      height: 28px;
      object-fit: contain;
    }
    
    .bubble {
      max-width: 90%;
      padding: 12px 16px;
      border-radius: 18px;
      line-height: 1.5;
      font-size: 0.95rem;
      word-wrap: break-word;
      overflow: visible;
    }
    
    /* Markdown styles */
    .bubble pre {
      background: rgba(0,0,0,0.3);
      padding: 12px;
      border-radius: 8px;
      overflow-x: auto;
      margin: 8px 0;
      font-family: 'Monaco', 'Consolas', monospace;
      font-size: 0.85rem;
    }
    
    .bubble code {
      background: rgba(0,0,0,0.2);
      padding: 2px 6px;
      border-radius: 4px;
      font-family: 'Monaco', 'Consolas', monospace;
      font-size: 0.85rem;
    }
    
    .bubble pre code {
      background: none;
      padding: 0;
    }
    
    .bubble ul, .bubble ol {
      margin: 8px 0;
      padding-left: 24px;
    }
    
    .bubble li {
      margin: 4px 0;
    }
    
    .table-wrapper {
      margin: 12px 0;
      border-radius: 6px;
      overflow: visible;
    }
    
    .bubble table {
      border-collapse: collapse;
      width: 100%;
      font-size: 0.85rem;
    }
    
    .bubble th, .bubble td {
      border: 1px solid rgba(255,255,255,0.2);
      padding: 8px 12px;
      text-align: left;
      word-wrap: break-word;
    }
    
    .bubble th {
      background: rgba(0,0,0,0.3);
      font-weight: 600;
    }
    
    .bubble tr:nth-child(even) td {
      background: rgba(0,0,0,0.1);
    }
    
    .bubble h2 {
      font-size: 1.2rem;
      font-weight: 600;
      margin: 12px 0 8px 0;
    }
    
    .bubble h3 {
      font-size: 1.1rem;
      font-weight: 600;
      margin: 10px 0 6px 0;
    }
    
    .bubble h4 {
      font-size: 1rem;
      font-weight: 600;
      margin: 8px 0 4px 0;
    }
    
    .bubble strong {
      font-weight: 600;
    }
    
    .bubble em {
      font-style: italic;
    }
    
    .message.user .bubble {
      background: #3b82f6;
      color: white;
      border-bottom-right-radius: 4px;
    }
    
    .message.agent .bubble {
      background: rgba(255,255,255,0.1);
      border: 1px solid rgba(255,255,255,0.15);
      border-bottom-left-radius: 4px;
    }
    
    .speaker-name {
      font-size: 0.75rem;
      font-weight: 500;
      margin-bottom: 4px;
      opacity: 0.7;
    }
    
    .typing-indicator {
      display: flex;
      gap: 4px;
      padding: 12px 16px;
      background: rgba(255,255,255,0.1);
      border-radius: 18px;
      width: fit-content;
    }
    
    .message.agent .typing-indicator {
      border-bottom-left-radius: 4px;
    }
    
    .typing-bubble {
      background: #3b82f6;
      border-radius: 18px;
      border-bottom-right-radius: 4px;
      padding: 12px 16px;
    }
    
    .typing-bubble .typing-indicator {
      background: transparent;
      padding: 0;
    }
    
    .typing-bubble .typing-indicator span {
      background: rgba(255,255,255,0.7);
    }
    
    .typing-indicator span {
      width: 8px;
      height: 8px;
      background: rgba(255,255,255,0.5);
      border-radius: 50%;
      animation: typingBounce 1.4s ease-in-out infinite;
    }
    
    .typing-indicator span:nth-child(2) { animation-delay: 0.2s; }
    .typing-indicator span:nth-child(3) { animation-delay: 0.4s; }
    
    @keyframes typingBounce {
      0%, 100% { transform: translateY(0); opacity: 0.4; }
      50% { transform: translateY(-4px); opacity: 1; }
    }
    
    @keyframes fadeInUp {
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }
    
    .controls {
      position: fixed;
      bottom: 20px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      gap: 12px;
      padding: 12px 20px;
      background: rgba(0,0,0,0.8);
      backdrop-filter: blur(10px);
      border-radius: 999px;
      border: 1px solid rgba(255,255,255,0.1);
    }
    
    .controls button {
      background: rgba(255,255,255,0.1);
      border: none;
      color: white;
      padding: 10px 20px;
      border-radius: 999px;
      cursor: pointer;
      font-size: 0.9rem;
      font-weight: 500;
      transition: all 0.2s;
    }
    
    .controls button:hover {
      background: rgba(255,255,255,0.2);
    }
    
    .controls button.primary {
      background: #3b82f6;
    }
    
    .controls button.primary:hover {
      background: #2563eb;
    }
    
    .progress {
      font-size: 0.8rem;
      color: rgba(255,255,255,0.6);
      display: flex;
      align-items: center;
    }
    
    .hidden { display: none !important; }
    
    .toggle-btn {
      position: fixed;
      bottom: 80px;
      right: 20px;
      background: rgba(0,0,0,0.8);
      border: 1px solid rgba(255,255,255,0.2);
      color: white;
      padding: 8px 16px;
      border-radius: 999px;
      cursor: pointer;
      font-size: 0.85rem;
      backdrop-filter: blur(10px);
      z-index: 100;
    }
    
    .toggle-btn:hover {
      background: rgba(255,255,255,0.1);
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(chatTitle)}</h1>
    <div class="subtitle">Animated Replay • Press Play to start</div>
  </div>
  
  <div class="chat-container" id="chat"></div>
  
  <!-- Toggle button always visible -->
  <button id="toggleBtn" class="toggle-btn">👁 Toggle Controls</button>
  
  <div class="controls" id="controls">
    <button id="playBtn" class="primary">▶ Play</button>
    <button id="pauseBtn" class="hidden">⏸ Pause</button>
    <button id="restartBtn">↺ Restart</button>
    <div class="progress">
      <span id="progressText">0 / ${filteredMessages.length}</span>
    </div>
  </div>

  <script>
    // Built-in options (set during export)
    const autoplay = ${autoplayEnabled};
    const hideControls = ${hideControls};
    
    const messages = ${JSON.stringify(messageData)};
    let currentIndex = 0;
    let isPlaying = false;
    let timeoutId = null;
    
    const chat = document.getElementById('chat');
    const controls = document.getElementById('controls');
    const playBtn = document.getElementById('playBtn');
    const pauseBtn = document.getElementById('pauseBtn');
    const restartBtn = document.getElementById('restartBtn');
    const progressText = document.getElementById('progressText');
    const toggleBtn = document.getElementById('toggleBtn');
    
    // Toggle controls visibility
    toggleBtn.addEventListener('click', function() {
      if (controls.style.display === 'none') {
        controls.style.display = 'flex';
        toggleBtn.textContent = '👁 Hide Controls';
      } else {
        controls.style.display = 'none';
        toggleBtn.textContent = '👁 Show Controls';
      }
    });
    
    function getInitials(name) {
      return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
    }
    
    function escapeHtml(text) {
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    }
    
    function parseMarkdown(text) {
      // Escape HTML first
      var html = escapeHtml(text);
      // Bold **text**
      html = html.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
      // Italic *text*
      html = html.replace(/\\*([^*]+)\\*/g, '<em>$1</em>');
      // Headers
      html = html.replace(/^### (.+)$/gm, '<h4>$1</h4>');
      html = html.replace(/^## (.+)$/gm, '<h3>$1</h3>');
      html = html.replace(/^# (.+)$/gm, '<h2>$1</h2>');
      // Tables - detect lines starting with | 
      html = html.replace(/(^\\|.+\\|$\\n?)+/gm, function(tableBlock) {
        var rows = tableBlock.trim().split('\\n');
        var tableHtml = '<div class="table-wrapper"><table>';
        rows.forEach(function(row, i) {
          // Skip separator row (|---|---|)
          if (/^\\|[\\s\\-:]+\\|$/.test(row.trim())) return;
          var tag = (i === 0) ? 'th' : 'td';
          var cells = row.split('|').filter(function(c) { return c.trim() !== ''; });
          tableHtml += '<tr>';
          cells.forEach(function(cell) {
            tableHtml += '<' + tag + '>' + cell.trim() + '</' + tag + '>';
          });
          tableHtml += '</tr>';
        });
        tableHtml += '</table></div>';
        return tableHtml;
      });
      // Numbered lists - wrap each group immediately
      html = html.replace(/(^\\d+\\. .+$\\n?)+/gm, function(m) {
        var items = m.trim().split('\\n').map(function(line) {
          return '<li>' + line.replace(/^\\d+\\. /, '') + '</li>';
        }).join('');
        return '<ol>' + items + '</ol>';
      });
      // Bullet lists - wrap each group immediately
      html = html.replace(/(^[\\-\\*] .+$\\n?)+/gm, function(m) {
        var items = m.trim().split('\\n').map(function(line) {
          return '<li>' + line.replace(/^[\\-\\*] /, '') + '</li>';
        }).join('');
        return '<ul>' + items + '</ul>';
      });
      // Convert newlines to br
      html = html.replace(/\\n/g, '<br>');
      return html;
    }

    // Base64 embedded AI icons
    var ICONS = {
      chatgpt: 'data:image/png;base64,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',
      claude: 'data:image/png;base64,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',
      gemini: 'data:image/png;base64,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',
      deepseek: 'data:image/png;base64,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',
      grok: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAACXBIWXMAAAsTAAALEwEAmpwYAAAD00lEQVR4nO2bW4hNURjHf3PuZsy4hCRy6YGkKCIPHpQHuRQluZQkIeVFUpJLkRLlATePetEIKSQhz6QkJPFEiGIMxvDgnzZr7d17n2vvs9f+Pr2Y2d+3vt9Ze6+11reCcCJOgP+c74H5wEzgP6d/AfgcqNCmKcA5oFaLSIWkBFgB9GkDqUQBB4E6LSQVRB+wPpwn4eo6cAA8C7TCfwB8YS+wMR6nYIXCJUKZAp7Tf8ISK0C0KKAhkJ/Y+nxsC/Aa/TqRFIaFQNz9FHAA2IXPKCCt8OMl9v0q4BrgOT2hH9yf4MR8IBt4TN+6cQh9lIL+nQYCsfp8BFgDFAGH+BjD3bLLuB244u6GngeOBfh6H2ArcMYtEvb3sB44kMjIlhFfgo0tMtMZWrVJfI/ZVtJVhPOTPYC/pI3EUdIM/DkJA+F+IOBz4zHAXuXqPAUY2RW1Zc9Jd9G/VJDwDYFlQMYnzE0oLqKR8Q/j3e4Z5wH7gI6S8X2SgNYDfTTZBpwGzgFdGSKRBjxhIXBegiUJ5Y8Da9IMvwJMBuqBvBTrNAGt/OxFQz5pINSShmJ5wHwNIk7tMcU6dbqBvLYBV4ATQFGCNdcDVcATIJCl3kS3awdQZLzxgE3Anz5E7dM6teBVQEcSJcYT3wZcADqOa2S6x0f1gAuAu8BN4DHQxO9u4gBF+DzwJxFWQEm6CZn4b0YAL0M74IzVTugILEynJQO/B5wXYMmQjgaWaYB/TnAW8FijZ4BKqfguOzlQQwfQVDOCECv8AJk2eB+QpdXLxbfZIWAiUB7YUMBtoJsGFNEjBNj6Y9g6+gPY4HPTt7TWApcBDdM6R8M6e7T9lHe2wLxAJJsb1YEHqvAMqNZWTBn4g4Y8ySrD+50EF2e4hxhI7MR0kZPAbvgPkNDhAUWQv7g0jGVLVYJAD9CaDQPiSIcH1BXhxCFKdAPnACdBqQ2DSRZ/5h0F2AJc8C7gF0QBT0F39gZ4EviXx6X4Fb0L0N+u6AZpnqNBJWv7vQH+gTiAIJDg5/9ORqILDgC1VOMHGhB5MbBBJ/6Aer6hBx8BnoHj6C88kPRB3xMDJDLy9u/hYwGbiNZp8f2CHyDOYGHSVRKY+GzgZcfEBksBdQHt4l+BE4DjdPT3gNf1hgOeBTmgJhGn8c92fHMBqN81LgOOxZP7gO9WYDpYFHDKRoAXuCmB+78PCIJ+2wF+QRAoOhfzSJAWm+HWIIj8SANkVXzfS9ISHChR4N9pGMFZWl16s8FMwHe0LvoX0wGCfwDffHlybS7FxwAAAABJRU5ErkJggg==',
      kimi: 'data:image/png;base64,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'
    };

    function getModelIcon(speaker, provider) {
      // Check both speaker name and provider for icon matching
      var combined = (speaker + ' ' + (provider || '')).toLowerCase();
      if (combined.includes('gpt') || combined.includes('openai') || combined.includes('chatgpt')) return ICONS.chatgpt;
      if (combined.includes('claude') || combined.includes('anthropic')) return ICONS.claude;
      if (combined.includes('gemini') || combined.includes('google')) return ICONS.gemini;
      if (combined.includes('deepseek')) return ICONS.deepseek;
      if (combined.includes('grok')) return ICONS.grok;
      if (combined.includes('kimi')) return ICONS.kimi;
      return null;
    }
    
    function showTyping(speaker, color, speakerType, provider) {
      const typingEl = document.createElement('div');
      typingEl.className = 'message ' + speakerType;
      typingEl.id = 'typing';
      
      const iconUrl = speakerType === 'user' ? null : getModelIcon(speaker, provider);
      const label = speakerType === 'user' ? 'You are typing...' : speaker + ' is typing...';
      
      if (speakerType === 'user') {
        // User typing - just show blue bubble with dots, no avatar
        typingEl.innerHTML = \`
          <div class="typing-bubble">
            <div class="typing-indicator">
              <span></span><span></span><span></span>
            </div>
          </div>
        \`;
      } else {
        // AI typing - show avatar with icon
        const avatarHtml = iconUrl 
          ? \`<img src="\${iconUrl}" class="avatar-img" onerror="this.parentElement.innerHTML='\${getInitials(speaker)}'"/>\`
          : getInitials(speaker);
        const avatarBg = iconUrl ? '#fff' : color;
        typingEl.innerHTML = \`
          <div class="avatar" style="background: \${avatarBg}">\${avatarHtml}</div>
          <div>
            <div class="speaker-name">\${label}</div>
            <div class="typing-indicator">
              <span></span><span></span><span></span>
            </div>
          </div>
        \`;
      }
      typingEl.style.animation = 'fadeInUp 0.3s ease forwards';
      chat.appendChild(typingEl);
      chat.scrollTop = chat.scrollHeight;
    }
    
    function removeTyping() {
      const typing = document.getElementById('typing');
      if (typing) typing.remove();
    }
    
    function showMessage(msg) {
      removeTyping();
      const msgEl = document.createElement('div');
      msgEl.className = 'message ' + msg.speakerType;
      const contentHtml = parseMarkdown(msg.content);
      
      if (msg.speakerType === 'user') {
        // User messages - just bubble, no avatar
        msgEl.innerHTML = \`
          <div class="bubble">\${contentHtml}</div>
        \`;
      } else {
        // AI messages - avatar with icon
        const iconUrl = getModelIcon(msg.speaker, msg.provider);
        const avatarHtml = iconUrl 
          ? \`<img src="\${iconUrl}" class="avatar-img" onerror="this.parentElement.innerHTML='\${getInitials(msg.speaker)}'"/>\`
          : getInitials(msg.speaker);
        const avatarBg = iconUrl ? '#fff' : msg.color;
        msgEl.innerHTML = \`
          <div class="avatar" style="background: \${avatarBg}">\${avatarHtml}</div>
          <div>
            <div class="speaker-name">\${msg.speaker}</div>
            <div class="bubble">\${contentHtml}</div>
          </div>
        \`;
      }
      
      chat.appendChild(msgEl);
      progressText.textContent = (currentIndex + 1) + ' / ' + messages.length;
      
      // Smooth scroll the new message into view
      msgEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
      
      // Return the element
      return msgEl;
    }
    
    function playNext() {
      if (!isPlaying || currentIndex >= messages.length) {
        isPlaying = false;
        playBtn.classList.remove('hidden');
        pauseBtn.classList.add('hidden');
        if (currentIndex >= messages.length) {
          progressText.textContent = 'Complete!';
        }
        return;
      }
      
      const msg = messages[currentIndex];
      // Dynamic timing based on content length
      const wordCount = msg.content.split(' ').length;
      const hasTable = msg.content.includes('|');
      const baseTime = hasTable ? 5000 : 2500;
      const readTime = Math.min(10000, Math.max(baseTime, wordCount * 120));
      const typeTime = msg.speakerType === 'user' ? 600 : 1000;
      
      // Show typing indicator
      showTyping(msg.speaker, msg.color, msg.speakerType, msg.provider);
      
      timeoutId = setTimeout(function() {
        showMessage(msg);
        currentIndex++;
        // Wait for read time then continue
        timeoutId = setTimeout(playNext, readTime);
      }, typeTime);
    }
    
    playBtn.addEventListener('click', () => {
      isPlaying = true;
      playBtn.classList.add('hidden');
      pauseBtn.classList.remove('hidden');
      playNext();
    });
    
    pauseBtn.addEventListener('click', () => {
      isPlaying = false;
      clearTimeout(timeoutId);
      playBtn.classList.remove('hidden');
      pauseBtn.classList.add('hidden');
    });
    
    restartBtn.addEventListener('click', () => {
      isPlaying = false;
      clearTimeout(timeoutId);
      currentIndex = 0;
      chat.innerHTML = '';
      progressText.textContent = '0 / ' + messages.length;
      playBtn.classList.remove('hidden');
      pauseBtn.classList.add('hidden');
      removeTyping();
    });
    
    // Auto-play on load if requested via URL param
    if (autoplay) {
      setTimeout(() => {
        isPlaying = true;
        playBtn.classList.add('hidden');
        pauseBtn.classList.remove('hidden');
        playNext();
      }, 500);
    }
  </script>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
