"use client";

import { useState, useRef, type CSSProperties, type ComponentPropsWithoutRef, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";
import Image from "next/image";
import type { ChatMessage } from "@/lib/types";
import { getAiLogoPath } from "@/lib/logo-resolver";
import { IconRefresh, IconBlockquote, IconStar, IconStarFilled, IconFlag } from "@tabler/icons-react";

export function ChatMessageItem({
  message,
  onRegenerate,
  onQuote,
}: {
  message: ChatMessage;
  onRegenerate?: (messageId: string, agentModelId: string) => void;
  onQuote?: (message: ChatMessage, selectedText?: string) => void;
}) {
  const isUser = message.speakerType === "user";
  const isError = message.content.startsWith("[Error:");
  const reasoningText = (message.reasoning || "").trim();
  const hasReasoning = reasoningText.length > 0;
  const hasContent = message.content.trim().length > 0;
  const logoPath = message.agent?.modelId
    ? getAiLogoPath(message.agent.modelId)
    : null;

  const [showActions, setShowActions] = useState(false);
  const messageBodyRef = useRef<HTMLDivElement>(null);

  const handleQuoteClick = () => {
    if (!onQuote) return;
    let selectedText: string | undefined;
    const selection = window.getSelection?.();
    const isInside = (node: Node | null) =>
      !!node && !!messageBodyRef.current?.contains(node);

    if (selection && selection.rangeCount > 0) {
      const anchorOk = isInside(selection.anchorNode);
      const focusOk = isInside(selection.focusNode);
      if (anchorOk && focusOk) {
        const text = selection.toString().trim();
        if (text.length > 0) selectedText = text;
      }
    }

    onQuote(message, selectedText);

    if (selection && selectedText) {
      selection.removeAllRanges();
    }
  };

  return (
    <div
      className={`flex w-full ${isUser ? "justify-end" : "justify-start"
        } animate-fade-in`}
    >
      <div
        className={`
        max-w-[85%] rounded-2xl p-4 shadow-sm relative group
        ${isUser
            ? "bg-[#374151] dark:bg-[#3b82f6] text-white ml-12 rounded-br-sm"
            : isError
              ? "bg-red-500/10 border-2 border-red-500/50 mr-12 rounded-bl-sm"
              : "bg-[var(--card)] border border-[var(--border)] mr-12 rounded-bl-sm"
          }
      `}
      >
        {!isUser && (message.agent || message.webUIDisplayName) && (
          <div className="flex flex-col gap-1 mb-2 pb-2 border-b border-[var(--border)]">
              <div className="flex flex-wrap items-center gap-2">
                {logoPath ? (
                  <Image
                    src={logoPath}
                    alt={message.agent?.displayName || message.webUIDisplayName || "Agent"}
                    width={24}
                    height={24}
                    unoptimized
                    className="w-6 h-6 rounded-full object-cover shadow-sm"
                  />
                ) : (
                <div
                  className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white shadow-sm"
                  style={{ backgroundColor: message.agent?.color || message.webUIColor || "#6b7280" }}
                >
                  {(message.agent?.displayName || message.webUIDisplayName || "A")[0]}
                </div>
              )}
              <span className="font-semibold text-sm">
                {message.agent?.displayName || message.webUIDisplayName || "Agent"}
              </span>
              {isError && (
                <span className="text-xs text-red-500 font-medium ml-2">Error</span>
              )}

              <div className="flex items-center gap-1 ml-auto">
                {message.agent && onRegenerate && (
                  <button
                    onClick={() => onRegenerate(message.id, message.agent!.modelId)}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity hover:bg-[var(--muted)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    title="Regenerate this response"
                  >
                    <IconRefresh className="w-4 h-4" stroke={2} />
                  </button>
                )}

                {onQuote && (
                  <button
                    onClick={handleQuoteClick}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity hover:bg-[var(--muted)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    title="Quote selection"
                  >
                    <IconBlockquote className="w-4 h-4" stroke={2} />
                  </button>
                )}

                <div className="relative">
                  <button
                    onClick={() => setShowActions(!showActions)}
                    className={`p-1 rounded transition-all ${message.isHighlighted
                      ? "text-yellow-500 bg-yellow-500/10"
                      : "opacity-0 group-hover:opacity-100 text-[var(--muted-foreground)] hover:text-yellow-500 hover:bg-[var(--muted)]"
                      }`}
                    title={message.isHighlighted ? `Highlighted: ${message.highlightLabel || "Marked"}` : "Highlight for export"}
                  >
                    {message.isHighlighted
                      ? <IconStarFilled className="w-4 h-4" />
                      : <IconStar className="w-4 h-4" stroke={2} />
                    }
                  </button>
                  {showActions && (
                    <div className="absolute right-0 top-full mt-1 w-36 bg-[var(--card)] border border-[var(--border)] rounded-lg shadow-xl z-50 py-1">
                      {["Best", "Clash", "Funny", "Insight", "Clear"].map((label) => (
                        <button
                          key={label}
                          onClick={async () => {
                            const isClear = label === "Clear";
                            try {
                              await fetch("/api/highlights", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  messageId: message.id,
                                  isHighlighted: !isClear,
                                  highlightLabel: isClear ? null : label,
                                }),
                              });
                              window.location.reload();
                            } catch (e) {
                              console.error("Failed to toggle highlight:", e);
                            }
                            setShowActions(false);
                          }}
                          className="w-full text-left px-3 py-1.5 text-sm hover:bg-[var(--muted)]/50 transition-colors"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  onClick={() => {
                    const subject = `Content Report: ${message.agent?.modelId}`;
                    const body = `I would like to report AI-generated content.

Model: ${message.agent?.modelId}

Content preview:
${message.content.substring(0, 300)}...

---
Please describe the issue:
`;
                    window.location.href = `mailto:support@openrouter.ai?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
                  }}
                  className="p-1 rounded hover:bg-[var(--muted)]/50 text-[var(--muted-foreground)] hover:text-[var(--destructive)] transition-colors"
                  title="Report this response"
                >
                  <IconFlag className="w-3.5 h-3.5" stroke={2} />
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs text-[var(--muted-foreground)] bg-[var(--muted)]/30 px-2 py-0.5 rounded-full w-fit">
                {(message.agent?.modelId || message.webUIProvider || "unknown").split("/").pop()}
              </span>
              {message.usage && (
                <span
                  className="text-[10px] font-mono text-[var(--muted-foreground)] bg-[var(--muted)]/30 px-2 py-0.5 rounded-full"
                  title="Tokens: input / output"
                >
                  in {message.usage.promptTokens} / out {message.usage.completionTokens}
                  <span className={`ml-1 ${message.usage.estimatedCost > 0 ? "text-yellow-500" : "text-green-500"}`}>
                    ${message.usage.estimatedCost.toFixed(5)}
                  </span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Display attachment if present */}
        {message.attachment && (() => {
          // Parse attachment if it's a string (from database)
          const att = typeof message.attachment === 'string'
            ? JSON.parse(message.attachment)
            : message.attachment;

          // Ensure we have required properties
          if (!att || !att.type || !att.name) return null;

          return (
            <div className="mb-3 flex items-center gap-2">
              {att.type.startsWith('image/') && att.dataUrl ? (
                <Image
                  src={att.dataUrl}
                  alt={att.name}
                  width={200}
                  height={150}
                  unoptimized
                  className="max-w-[200px] max-h-[150px] object-cover rounded-lg border border-[var(--border)] shadow-sm"
                />
              ) : att.type === 'application/pdf' ? (
                <div className="flex items-center gap-2 bg-red-500/10 px-3 py-2 rounded-lg border border-red-500/30">
                  <div className="w-8 h-8 bg-red-500/20 rounded flex items-center justify-center text-red-500 text-xs font-bold">
                    PDF
                  </div>
                  <span className="text-sm">{att.name}</span>
                </div>
              ) : (
                <div className="flex items-center gap-2 bg-[var(--muted)]/50 px-3 py-2 rounded-lg">
                  <span className="text-sm">📎 {att.name}</span>
                </div>
              )}
            </div>
          );
        })()}

        <div
          ref={messageBodyRef}
          className={`prose prose-sm dark:prose-invert max-w-none break-words ${isError ? "text-red-400" : ""
            }`}
        >
          {isError ? (
            <div className="font-mono text-sm">{message.content}</div>
          ) : (
            <>
              {!hasContent && hasReasoning && (
                <div className="text-xs text-[var(--muted-foreground)] italic mb-2">
                  No final answer generated. See reasoning below.
                </div>
              )}
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  table({
                    children,
                    ...props
                  }: ComponentPropsWithoutRef<'table'> & { children?: ReactNode }) {
                    return (
                      <div className="overflow-x-auto -mx-1 my-2">
                        <table className="w-full border-collapse" {...props}>
                          {children}
                        </table>
                      </div>
                    );
                  },
                  th({
                    children,
                    ...props
                  }: ComponentPropsWithoutRef<'th'> & { children?: ReactNode }) {
                    return (
                      <th className="border border-[var(--border)] px-2 py-1 text-left align-top" {...props}>
                        {children}
                      </th>
                    );
                  },
                  td({
                    children,
                    ...props
                  }: ComponentPropsWithoutRef<'td'> & { children?: ReactNode }) {
                    return (
                      <td className="border border-[var(--border)] px-2 py-1 align-top whitespace-normal" {...props}>
                        {children}
                      </td>
                    );
                  },
                  code({
                    inline,
                    className,
                    children,
                    ...props
                  }: {
                    inline?: boolean;
                    className?: string;
                    children?: ReactNode;
                  } & ComponentPropsWithoutRef<'code'>) {
                    const match = /language-(\w+)/.exec(className || "");
                    return !inline && match ? (
                      <SyntaxHighlighter
                        style={vscDarkPlus as unknown as { [key: string]: CSSProperties }}
                        language={match[1]}
                        PreTag="div"
                      >
                        {String(children).replace(/\n$/, "")}
                      </SyntaxHighlighter>
                    ) : (
                      <code className={className} {...props}>
                        {children}
                      </code>
                    );
                  },
                }}
              >
                {message.content}
              </ReactMarkdown>
            </>
          )}
        </div>

        {hasReasoning && !isError && (
          <details className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-[var(--muted-foreground)]">
              Reasoning
            </summary>
            <div className="mt-2 text-xs whitespace-pre-wrap text-[var(--foreground)]">
              {reasoningText}
            </div>
          </details>
        )}

        <div
          className={`text-[10px] mt-2 text-right opacity-60 ${isUser ? "text-white" : "text-[var(--muted-foreground)]"
            }`}
        >
          {new Date(message.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </div>
      </div>
    </div>
  );
}
