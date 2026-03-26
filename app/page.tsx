"use client";

import { useState, useRef, useEffect, useCallback, useMemo, type CSSProperties, type ComponentPropsWithoutRef, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { AnimatePresence, motion } from "framer-motion";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";
import Image from "next/image";
import { IconMenu2, IconTrash, IconPlus, IconSearch, IconSettings, IconMicrophone, IconMicrophoneOff, IconChevronUp, IconFolder, IconPaperclip } from "@tabler/icons-react";
import { ChatList } from "@/components/ChatList";
import type {
  ChatWithDetails,
  ChatMessage,
  AgentConfig,
  ChatPolicy,
  OpenRouterModel,
  OpenRouterCredits,
} from "../lib/types";
import { DEFAULT_POLICY, AGENT_COLORS, DEFAULT_AUTO_CONTINUE, DEFAULT_COURTROOM_SETTINGS, DEFAULT_DIVERGE_CONVERGE_SETTINGS, DEFAULT_RED_TEAM_SETTINGS, DEFAULT_TOURNAMENT_SETTINGS } from "../lib/types";
import { getUserFriendlyError, requestRegistry } from "../lib/client-utils";
import { getStoredApiKey, clearApiKey, validateApiKey } from "../lib/api-key";
import ApiKeyModal from "./components/ApiKeyModal";
import { Sidebar, SidebarBody, SidebarLink } from "@/components/ui/sidebar";
import { Expandable, ExpandableCard, ExpandableCardContent, ExpandableCardHeader, ExpandableTrigger } from "@/components/ui/expandable";
import AnimatedList from "@/components/AnimatedList";
import ShinyText from "@/components/ShinyText";
import ElasticSlider from "@/components/ElasticSlider";
import { SettingsModal } from "@/components/SettingsModal";
import { LanguageProvider, useLanguage } from "@/lib/i18n/LanguageContext";
import { useDictation } from "@/lib/use-dictation";
import { ProviderModeToggle } from "@/components/ProviderModeToggle";
import { WebUIAgentPicker } from "@/components/WebUIAgentPicker";
import { ORCHESTRATION_PRESETS, detectCurrentPreset, applyPreset } from "@/lib/presets";
import { AppTour } from "@/components/AppTour";
import HyraxMascot from "@/components/HyraxMascot";
import {
  buildWebUIAgentMessage,
  buildWebUISelectionHistory,
  getNextRoundIndex,
  getWebUIConversationContext,
  saveWebUIMessage,
} from "@/lib/webui-chat-state";
import { buildWebUIRoundPrompt } from "@/lib/webui-prompt-builder";
import {
  ALL_WEBUI_PROVIDERS,
  buildWebUIRoleHeader,
  findMatchingAgentForProvider,
  findProviderForAgentModelId,
  getWebUIProviderColor,
  getWebUIProviderDisplayName,
  selectWebUIProviderPooled,
  selectWebUIProvidersNatural,
} from "@/lib/webui-orchestration";
import { buildWebUIMessageLengthHint, resolveResponseLengthLevel } from "@/lib/response-length";
import {
  buildConvergeSynthesisPrompt,
  buildCouncilChairmanPrompt,
  buildCouncilReviewPrompt,
  buildCourtroomDefensePrompt,
  buildCourtroomDefenseRebuttalPrompt,
  buildCourtroomJudgePrompt,
  buildCourtroomProsecutionPrompt,
  buildCourtroomProsecutionRebuttalPrompt,
  buildCourtroomWitnessPrompt,
  buildRedTeamBuilderPrompt,
  buildRedTeamCritiquePrompt,
  buildRedTeamJudgePrompt,
  buildRedTeamRevisionPrompt,
  buildTournamentFollowUpPrompt,
  buildTournamentIdeasPrompt,
  buildTournamentJudgePrompt,
} from "@/lib/pipeline-prompts";
import {
  getPuppeteerStatus,
  sendMessageWithPuppeteer,
  sendMessageWithPuppeteerAttachment,
} from "@/lib/tauri-bridge";
import type { ProviderMode, WebUIProvider } from "@/lib/types";
import { exportChat, downloadAsFile, type ExportMessage } from "@/lib/export-utils";
import { addDailySpend, getDailySpend, getDailySpendLimit } from "@/lib/spend-cap";
import { isCodingOnlyModel } from "@/lib/model-utils";
import { normalizeChatPolicy } from "@/lib/chat-policy";

const UI_DEBUG_LOGS = process.env.NEXT_PUBLIC_UI_DEBUG_LOGS === 'true';
const uiDebugLog = (...args: unknown[]) => {
  if (UI_DEBUG_LOGS) {
    console.log(...args);
  }
};

const DEFAULT_PUPPETEER_STATUS_POLL_MS =
  process.env.NODE_ENV === "development" ? 30000 : 3000;
const parsedPuppeteerStatusPollMs = Number(
  process.env.NEXT_PUBLIC_PUPPETEER_STATUS_POLL_MS
);
const PUPPETEER_STATUS_POLL_MS =
  Number.isFinite(parsedPuppeteerStatusPollMs) &&
  parsedPuppeteerStatusPollMs >= 1000
    ? parsedPuppeteerStatusPollMs
    : DEFAULT_PUPPETEER_STATUS_POLL_MS;

const MODEL_SELECTOR_EXCLUDED_MODELS = [
  "openai/gpt-4",
  "openai/gpt-4-0314",
  "openai/o1-pro",
  "openai/o1",
  "openai/o3-pro",
  "openai/o3-deep-research",
  "openai/gpt-4o-2024-05-13",
  "openai/gpt-4-turbo",
  "openai/gpt-4-turbo-preview",
  "openai/gpt-3.5-turbo-16k",
  "openai/gpt-3.5-turbo-instruct",
  "openai/gpt-3.5-turbo-0613",
];

const CHAT_UI_STATE_STORAGE_KEY = "llm_groupchat_chat_ui_state_v1";

type StoredChatUiState = {
  providerMode?: ProviderMode;
  selectedWebUIProviders?: WebUIProvider[];
};

function isProviderModeValue(value: unknown): value is ProviderMode {
  return value === "api" || value === "webui";
}

function normalizeStoredWebUIProviders(value: unknown): WebUIProvider[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (provider): provider is WebUIProvider =>
      typeof provider === "string" &&
      ALL_WEBUI_PROVIDERS.includes(provider as WebUIProvider)
  );
}

function readStoredChatUiStateMap(): Record<string, StoredChatUiState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CHAT_UI_STATE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredChatUiState>;
  } catch {
    return {};
  }
}

function readStoredChatUiState(chatId: string): StoredChatUiState | null {
  const map = readStoredChatUiStateMap();
  const state = map[chatId];
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return null;
  }
  return state;
}

function writeStoredChatUiState(chatId: string, state: StoredChatUiState) {
  if (typeof window === "undefined") return;
  try {
    const map = readStoredChatUiStateMap();
    map[chatId] = state;
    window.localStorage.setItem(CHAT_UI_STATE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Non-fatal (quota/privacy mode)
  }
}

// Toast Notification
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 3000);
    return () => clearTimeout(timer);
  }, [onClose]);

  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] animate-fade-in">
      <div className="bg-[var(--destructive)] text-white px-4 py-2 rounded-lg shadow-lg flex items-center gap-2 text-sm font-medium">
        <svg
          className="w-4 h-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
          />
        </svg>
        {message}
      </div>
    </div>
  );
}

// Credits Widget
function CreditsWidget({
  credits,
  isLoading,
  error,
  dailySpend,
  dailySpendLimit,
}: {
  credits: OpenRouterCredits | null;
  isLoading: boolean;
  error: string | null;
  dailySpend: number | null;
  dailySpendLimit: number | null;
}) {
  if (error) return <div className="text-red-500 text-xs">{error}</div>;
  if (isLoading)
    return (
      <div className="animate-pulse h-4 w-20 bg-[var(--muted)] rounded"></div>
    );
  if (!credits) return null;
  const spendValue = typeof dailySpend === "number" ? dailySpend : null;
  const capValue = typeof dailySpendLimit === "number" ? dailySpendLimit : null;

  const usageFormatted = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(credits.usage);
  const limitFormatted =
    credits.limit !== null
      ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      }).format(credits.limit)
      : "∞";

  return (
    <div className="flex flex-col text-[10px] text-[var(--muted-foreground)] font-medium gap-1 px-1">
      <div className="flex justify-between items-center w-full">
        <span>Usage</span>
        <span>{usageFormatted}</span>
      </div>
      <div className="flex justify-between items-center w-full">
        <span>Limit</span>
        <span>{limitFormatted}</span>
      </div>
      {spendValue !== null && (
        <div className="flex justify-between items-center w-full">
          <span>Spent today</span>
          <span>${spendValue.toFixed(3)}</span>
        </div>
      )}
      {capValue !== null && (
        <div className="flex justify-between items-center w-full">
          <span>Daily cap</span>
          <span>${capValue.toFixed(2)}</span>
        </div>
      )}

      {/* Visual Progress Bar - Split (Grey = Used, Green = Remaining) */}
      <div className="w-full h-1.5 bg-[var(--muted)]/30 rounded-full mt-1 overflow-hidden flex">
        {/* Used Part */}
        <div
          className="h-full bg-neutral-400 dark:bg-neutral-600 transition-all duration-500"
          style={{
            width: credits.limit === null || credits.limit === 0
              ? "0%"
              : `${(credits.usage / credits.limit) * 100}%`
          }}
        />
        {/* Remaining Part */}
        <div
          className="h-full bg-emerald-500 transition-all duration-500"
          style={{
            width: credits.limit === null || credits.limit === 0
              ? "100%"
              : `${((credits.limit - credits.usage) / credits.limit) * 100}%`
          }}
        />
      </div>
    </div>
  );
}


// Helper to get AI logo based on model ID
function getAiLogoPath(modelId: string): string | null {
  const id = modelId.toLowerCase();
  if (id.includes("openai") || id.includes("gpt"))
    return "/Ai Logos/chatgpt-icon.png";
  if (id.includes("anthropic") || id.includes("claude"))
    return "/Ai Logos/claude-ai-icon.png";
  if (id.includes("google") || id.includes("gemini"))
    return "/Ai Logos/google-gemini-icon.png";
  if (id.includes("deepseek")) return "/Ai Logos/deepseek-logo-icon.png";
  if (id.includes("x-ai") || id.includes("xai") || id.includes("grok"))
    return "/Ai Logos/grok-icon.png";
  if (id.includes("perplexity") || id.includes("pplx"))
    return "/Ai Logos/perplexity-ai-icon.webp";
  if (id.includes("moonshot") || id.includes("kimi"))
    return "/Ai Logos/kimi-ai-icon.png";
  if (id.includes("meta") || id.includes("llama"))
    return "/Ai Logos/MetaIcon.png";
  if (id.includes("qwen")) return "/Ai Logos/Qwen-Icon.png";
  if (id.includes("nvidia") || id.includes("nemotron"))
    return "/Ai Logos/Nvidia-Icon.png";
  if (id.includes("arcee")) return "/Ai Logos/Arcee-Icon.png";
  if (id.includes("tng")) return "/Ai Logos/TNGIcon.png";
  if (id.includes("z-ai") || id.includes("zai") || id.includes("glm"))
    return "/Ai Logos/ZAI-icon.png";
  return null;
}

// Message Bubble
function ChatMessageItem({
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
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                  </button>
                )}

                {onQuote && (
                  <button
                    onClick={handleQuoteClick}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity hover:bg-[var(--muted)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    title="Quote selection"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h4v4H7zM13 7h4v4h-4zM7 13h4v4H7zM13 13h4v4h-4z" />
                    </svg>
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
                    <svg className="w-4 h-4" fill={message.isHighlighted ? "currentColor" : "none"} stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                    </svg>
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
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2zm9-13.5V9"
                    />
                  </svg>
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

// Model Selector (Two-level: Providers -> Models)
function ModelSelector({
  models,
  selectedModels,
  onToggle,
  isLoading,
}: {
  models: OpenRouterModel[];
  selectedModels: Set<string>;
  onToggle: (modelId: string) => void;
  isLoading: boolean;
}) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const [freeOnly, setFreeOnly] = useState(true);

  // Sort options: 'cheapest' | 'expensive' | 'name' | 'context'
  const [sortBy, setSortBy] = useState<'cheapest' | 'expensive' | 'name' | 'context'>('cheapest');
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const sortDropdownRef = useRef<HTMLDivElement | null>(null);

  // Budget filter: null = all, or 'cheap' | 'balanced' | 'premium'
  // Thresholds (per 1M tokens avg): Cheap < $0.50, Balanced $0.50-$5, Premium > $5
  const [budgetFilter, setBudgetFilter] = useState<'cheap' | 'balanced' | 'premium' | null>(null);
  const sortOptions: Array<{
    value: 'cheapest' | 'expensive' | 'name' | 'context';
    label: string;
  }> = [
    { value: 'cheapest', label: 'Cheapest' },
    { value: 'expensive', label: 'Premium' },
    { value: 'name', label: 'Name' },
    { value: 'context', label: 'Context' },
  ];

  useEffect(() => {
    if (!sortDropdownOpen) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (!sortDropdownRef.current) return;
      if (!sortDropdownRef.current.contains(event.target as Node)) {
        setSortDropdownOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSortDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [sortDropdownOpen]);

  // Curated providers - only show major providers with logos
  const CURATED_PROVIDERS = [
    'openai',
    'anthropic',
    'google',
    'deepseek',
    'x-ai',
    'moonshotai',
    'tngtech',
    'z-ai',
    'meta-llama',
    'nvidia',
    'qwen',
    'arcee-ai',
  ];

  const providerPriority: Record<string, number> = {
    openai: 1,
    google: 2,
    anthropic: 3,
    "x-ai": 4,
    deepseek: 5,
    "meta-llama": 6,
    qwen: 7,
    "z-ai": 8,
    tngtech: 9,
    nvidia: 10,
    "arcee-ai": 11,
    moonshotai: 12,
  };

  const isFreeModel = (m: OpenRouterModel) => {
    if (m.id.includes(":free")) return true;
    if (m.variants?.includes("free")) return true;
    if (!m.pricing?.prompt || !m.pricing?.completion) return false;
    const prompt = Number.parseFloat(m.pricing.prompt);
    const completion = Number.parseFloat(m.pricing.completion);
    return Number.isFinite(prompt) && Number.isFinite(completion) && prompt === 0 && completion === 0;
  };

  // Get unique providers with model counts
  const providerData = (() => {
    const counts = new Map<string, number>();
    for (const m of models) {
      if (MODEL_SELECTOR_EXCLUDED_MODELS.includes(m.id)) continue;
      if (isCodingOnlyModel(m)) continue;
      const provider = m.provider || m.id.split("/")[0];
      if (!CURATED_PROVIDERS.includes(provider)) continue;
      counts.set(provider, (counts.get(provider) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => {
        const priorityA = providerPriority[a[0]] ?? 99;
        const priorityB = providerPriority[b[0]] ?? 99;
        if (priorityA !== priorityB) return priorityA - priorityB;
        return a[0].localeCompare(b[0]);
      })
      .map(([name, count]) => ({ name, count }));
  })();



  // Helper to get average price per 1M tokens
  const getAvgPrice = (m: OpenRouterModel) => {
    const inp = parseFloat(m.pricing.prompt) * 1000000;
    const out = parseFloat(m.pricing.completion) * 1000000;
    return (inp + out) / 2;
  };

  // Filter models by selected provider
  const filteredModels = useMemo(() => {
    if (!selectedProvider) return [];

    const result = models.filter((m) => {
      const provider = m.provider || m.id.split("/")[0];
      const matchesProvider = provider === selectedProvider;
      const matchesSearch =
        search === "" ||
        m.name.toLowerCase().includes(search.toLowerCase()) ||
        m.id.toLowerCase().includes(search.toLowerCase());

      const isExcluded = MODEL_SELECTOR_EXCLUDED_MODELS.some(excluded =>
        m.id === excluded || m.id.includes(excluded)
      );
      const isCoderOnly = isCodingOnlyModel(m);
      const matchesFree = !freeOnly || isFreeModel(m);

      // Budget filter
      let matchesBudget = true;
      if (budgetFilter) {
        const avgPrice = getAvgPrice(m);
        if (budgetFilter === 'cheap') matchesBudget = avgPrice < 0.5;
        else if (budgetFilter === 'balanced') matchesBudget = avgPrice >= 0.5 && avgPrice <= 5;
        else if (budgetFilter === 'premium') matchesBudget = avgPrice > 5;
      }

      return matchesProvider && matchesSearch && !isExcluded && !isCoderOnly && matchesBudget && matchesFree;
    });

    // Sort
    result.sort((a, b) => {
      switch (sortBy) {
        case 'cheapest':
          return getAvgPrice(a) - getAvgPrice(b);
        case 'expensive':
          return getAvgPrice(b) - getAvgPrice(a);
        case 'name':
          return a.name.localeCompare(b.name);
        case 'context':
          return (b.context_length || 0) - (a.context_length || 0);
        default:
          return 0;
      }
    });

    return result;
  }, [models, selectedProvider, search, sortBy, budgetFilter, freeOnly]);

  const getProviderLogoPath = (provider: string): string | null => {
    const logos: Record<string, string> = {
      openai: "/Ai Logos/chatgpt-icon.png",
      anthropic: "/Ai Logos/claude-ai-icon.png",
      google: "/Ai Logos/google-gemini-icon.png",
      deepseek: "/Ai Logos/deepseek-logo-icon.png",
      "x-ai": "/Ai Logos/grok-icon.png",
      perplexity: "/Ai Logos/perplexity-ai-icon.webp",
      kimi: "/Ai Logos/kimi-ai-icon.png",
      zai: "/Ai Logos/ZAI-icon.png",
      moonshotai: "/Ai Logos/kimi-ai-icon.png",
      "meta-llama": "/Ai Logos/MetaIcon.png",
      qwen: "/Ai Logos/Qwen-Icon.png",
      "z-ai": "/Ai Logos/ZAI-icon.png",
      tngtech: "/Ai Logos/TNGIcon.png",
      nvidia: "/Ai Logos/Nvidia-Icon.png",
      "arcee-ai": "/Ai Logos/Arcee-Icon.png",
    };
    return logos[provider] || null;
  };

  const getProviderDisplayName = (provider: string) => {
    const displayNames: Record<string, string> = {
      openai: "OpenAI",
      anthropic: "Anthropic",
      google: "Google",
      deepseek: "DeepSeek",
      "x-ai": "xAI",
      perplexity: "Perplexity",
      kimi: "Kimi",
      zai: "Z.AI",
      moonshotai: "Moonshot",
      "meta-llama": "Meta",
      qwen: "Qwen",
      "z-ai": "Z.AI",
      tngtech: "TNG",
      nvidia: "Nvidia",
      "arcee-ai": "Arcee",
    };
    return (
      displayNames[provider] ||
      provider.charAt(0).toUpperCase() + provider.slice(1)
    );
  };

  return (
    <div className="w-full">
      <Expandable
        onCollapseEnd={() => setSelectedProvider(null)}
        transitionDuration={0.4}
        easeType="easeInOut"
      >
        <ExpandableCard
          collapsedSize={{ width: undefined, height: 56 }}
          expandedSize={{ width: undefined, height: undefined }}
          className="w-full"
        >
          <ExpandableCardHeader className="p-0">
            <ExpandableTrigger className="flex items-center justify-between p-3 bg-[var(--muted)]/30 rounded-lg cursor-pointer hover:bg-[var(--muted)]/50 transition-colors w-full">
              <span className="font-medium text-sm">
                {t("addModelsToChat")} ({selectedModels.size})
              </span>
              <svg
                className="w-5 h-5 transition-transform duration-300"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </ExpandableTrigger>
          </ExpandableCardHeader>

          <ExpandableCardContent className="p-0 flex flex-col h-full overflow-hidden">
            <div className="p-2 h-full flex flex-col">
              {!selectedProvider ? (
                // Provider selection view
                <div className="space-y-1 overflow-y-auto">
                  {isLoading ? (
                    <div className="p-4 text-center text-[var(--muted)] text-sm">
                      {t("loadingModels")}
                    </div>
                  ) : (
                    providerData.map(({ name, count }) => (
                      <button
                        key={name}
                        onClick={() => setSelectedProvider(name)}
                        className="w-full flex items-center justify-between p-3 rounded-lg hover:bg-[var(--muted)]/50 transition-colors text-left"
                      >
                        <div className="flex items-center gap-2">
                          {getProviderLogoPath(name) ? (
                            <Image
                              src={getProviderLogoPath(name)!}
                              alt={name}
                              width={20}
                              height={20}
                              unoptimized
                              className="w-5 h-5 rounded object-cover"
                            />
                          ) : (
                            <div className="w-5 h-5 rounded bg-[var(--muted)] flex items-center justify-center text-xs font-bold">
                              {name[0].toUpperCase()}
                            </div>
                          )}
                          <span className="font-medium">
                            {getProviderDisplayName(name)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[var(--muted-foreground)]">
                            {count} models
                          </span>
                          <svg
                            className="w-4 h-4 text-[var(--muted-foreground)]"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M9 5l7 7-7 7"
                            />
                          </svg>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              ) : (
                // Model selection view
                <>
                  <div className="p-2 border-b border-[var(--border)] bg-[var(--muted)]/20">
                    <div className="flex items-center gap-2 mb-2">
                      <button
                        onClick={() => {
                          setSelectedProvider(null);
                          setSearch("");
                        }}
                        className="p-1 hover:bg-[var(--muted)] rounded transition-colors"
                        title={t("backToProviders")}
                      >
                        <svg
                          className="w-5 h-5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M15 19l-7-7 7-7"
                          />
                        </svg>
                      </button>
                      <span className="font-medium text-sm">
                        {getProviderDisplayName(selectedProvider)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        className="input h-10 min-w-0 flex-1 text-sm"
                        placeholder={t("searchModels")}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                      {/* Sort dropdown */}
                      <div ref={sortDropdownRef} className="relative w-[132px] shrink-0">
                        <button
                          type="button"
                          onClick={() => setSortDropdownOpen((prev) => !prev)}
                          className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--muted)]/35 pl-3 pr-10 text-left text-sm font-medium text-[var(--foreground)] cursor-pointer transition-colors hover:bg-[var(--muted)]/55 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20"
                          title="Sort models"
                          aria-haspopup="listbox"
                          aria-expanded={sortDropdownOpen}
                        >
                          {sortOptions.find((option) => option.value === sortBy)?.label || "Cheapest"}
                        </button>
                        <svg
                          className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--muted-foreground)] transition-transform duration-150 ${sortDropdownOpen ? 'rotate-180' : ''}`}
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                        <AnimatePresence>
                          {sortDropdownOpen && (
                            <motion.div
                              initial={{ opacity: 0, y: -4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.14 }}
                              className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)] shadow-lg"
                              role="listbox"
                            >
                              {sortOptions.map((option) => {
                                const isActive = sortBy === option.value;
                                return (
                                  <button
                                    key={option.value}
                                    type="button"
                                    onClick={() => {
                                      setSortBy(option.value);
                                      setSortDropdownOpen(false);
                                    }}
                                    className={`w-full px-3 py-2 text-left text-sm transition-colors ${
                                      isActive
                                        ? "bg-neutral-300 text-neutral-900 dark:bg-neutral-700 dark:text-neutral-100"
                                        : "text-[var(--foreground)] hover:bg-neutral-800 hover:text-white dark:hover:bg-neutral-600 dark:hover:text-white"
                                    }`}
                                    role="option"
                                    aria-selected={isActive}
                                  >
                                    {option.label}
                                  </button>
                                );
                              })}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                    {/* Budget + free filter chips */}
                    <div className="flex gap-1.5 mt-2 flex-wrap">
                      <button
                        onClick={() => setFreeOnly((prev) => !prev)}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${freeOnly
                            ? "bg-emerald-500/20 border-emerald-500 text-emerald-600 dark:text-emerald-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="Show only free models"
                      >
                        Free only
                      </button>
                      <button
                        onClick={() => setBudgetFilter(budgetFilter === 'cheap' ? null : 'cheap')}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${budgetFilter === 'cheap'
                            ? "bg-green-500/20 border-green-500 text-green-600 dark:text-green-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="< $0.50 / 1M tokens (avg)"
                      >
                        Cheap
                      </button>
                      <button
                        onClick={() => setBudgetFilter(budgetFilter === 'balanced' ? null : 'balanced')}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${budgetFilter === 'balanced'
                            ? "bg-yellow-500/20 border-yellow-500 text-yellow-600 dark:text-yellow-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="$0.50 - $5 / 1M tokens (avg)"
                      >
                        Balanced
                      </button>
                      <button
                        onClick={() => setBudgetFilter(budgetFilter === 'premium' ? null : 'premium')}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${budgetFilter === 'premium'
                            ? "bg-purple-500/20 border-purple-500 text-purple-600 dark:text-purple-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="> $5 / 1M tokens (avg)"
                      >
                        Premium
                      </button>
                      {budgetFilter && (
                        <button
                          onClick={() => setBudgetFilter(null)}
                          className="px-2 py-1 rounded-md text-[10px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 overflow-hidden">
                    {filteredModels.length === 0 ? (
                      <div className="p-4 text-center text-[var(--muted)] text-sm">
                        {t("noModelsFound")}
                      </div>
                    ) : (
                      <AnimatedList
                        items={filteredModels}
                        displayScrollbar={false}
                        showGradients={false}
                        className="w-full h-auto"
                        itemClassName="!bg-transparent !p-0 !mb-2"
                        renderItem={(model) => (
                          <label
                            className={`flex items-center gap-3 p-2 rounded-md hover:bg-[var(--muted)]/50 cursor-pointer transition-colors w-full border border-[var(--border)] mb-0.5 ${selectedModels.has(model.id)
                                ? "bg-[var(--primary)]/5 border-[var(--primary)]/30"
                                : "bg-[var(--card)]"
                              }`}
                            onClick={(e) => {
                              e.preventDefault();
                              onToggle(model.id);
                            }}
                          >
                            <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${selectedModels.has(model.id) ? "border-green-500 bg-green-500/10" : "border-[var(--border)]"}`}>
                              {selectedModels.has(model.id) && (
                                <svg className="w-3 h-3 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                              )}
                            </div>
                            <div className="flex-1 min-w-0 text-left">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium truncate text-[var(--foreground)]">
                                  {model.name}
                                </span>
                                {isFreeModel(model) && (
                                  <span className="text-[10px] bg-green-500 text-white px-1.5 py-0.5 rounded font-bold shrink-0">
                                    FREE AVAILABLE
                                  </span>
                                )}
                              </div>
                              <div className="flex justify-between items-center text-xs text-[var(--muted-foreground)] mt-0.5">
                                <span
                                  className="font-mono truncate"
                                  title="Input / Output per 1M tokens"
                                >
                                  in $
                                  {(
                                    parseFloat(model.pricing.prompt) * 1000000
                                  ).toFixed(3)}{" "}
                                  / out $
                                  {(
                                    parseFloat(model.pricing.completion) * 1000000
                                  ).toFixed(3)}
                                  /M
                                </span>
                                {model.variants && model.variants.length > 0 && (
                                  <span className="truncate opacity-75 ml-2">
                                    {model.variants.filter((v: string) => v !== 'free').join(', ')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </label>
                        )}
                      />
                    )}
                  </div>
                </>
              )}
            </div>
          </ExpandableCardContent>
        </ExpandableCard>
      </Expandable>
    </div>
  );
}

// Agent Panel (Robust)
function AgentPanel({
  agents,
  models,
  onUpdate,
  onRemove,
  onForceSpeak,
  responseLengthMode,
}: {
  agents: AgentConfig[];
  models: OpenRouterModel[];
  onUpdate: (index: number, updates: Partial<AgentConfig>) => void;
  onRemove: (index: number) => void;
  onForceSpeak?: (modelId: string) => void; // Force-trigger a muted agent
  responseLengthMode?: 'global' | 'perAgent';
}) {
  const { t } = useLanguage();
  const responseLengthLabels = [
    t("responseLengthVeryShort"),
    t("responseLengthShort"),
    t("responseLengthMedium"),
    t("responseLengthLong"),
    t("responseLengthVeryLong"),
  ];
  if (agents.length === 0) {
    return (
      <div className="text-center text-[var(--muted-foreground)] py-4 text-sm">
        {t("selectModelsDesc")}
      </div>
    );
  }

  const getModelVariants = (modelId: string): string[] => {
    const model = models.find((m) => m.id === modelId);
    return model?.variants || [];
  };

  const getModelPricing = (
    modelId: string
  ): { prompt: string; completion: string } | null => {
    const model = models.find((m) => m.id === modelId);
    return model?.pricing || null;
  };

  return (
    <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2">
      {agents.map((agent, index) => {
        const variants = getModelVariants(agent.modelId);
        const hasOnlyFreeVariant = variants.length === 1 && variants[0] === "free";
        const pricing = getModelPricing(agent.modelId);

        return (
          <div
            key={`${agent.modelId}-${index}`}
            className="p-3 bg-[var(--muted)]/20 border border-[var(--border)] rounded-lg animate-fade-in"
          >
            <div className="flex items-center gap-2 mb-3">
              <input
                type="color"
                value={agent.color}
                onChange={(e) => onUpdate(index, { color: e.target.value })}
                className="w-6 h-6 rounded cursor-pointer border-0 p-0"
              />
              <input
                type="text"
                value={agent.displayName}
                onChange={(e) =>
                  onUpdate(index, { displayName: e.target.value })
                }
                className="bg-transparent border-none font-medium text-sm focus:ring-0 p-0 flex-1 min-w-0"
                placeholder="Display name"
              />
              <label className="toggle text-xs">
                <input
                  type="checkbox"
                  checked={agent.enabled}
                  onChange={(e) =>
                    onUpdate(index, { enabled: e.target.checked })
                  }
                />
                <span className="slider round"></span>
              </label>
              <button
                className="p-1 hover:bg-[var(--destructive)]/10 text-[var(--destructive)] rounded transition-colors"
                onClick={() => onRemove(index)}
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium text-[var(--muted-foreground)]">
                    Model
                  </span>
                  <div className="flex items-center gap-2">
                    {pricing && (
                      <span
                        className="font-mono text-[10px] text-green-500"
                        title="Input / Output per 1M tokens"
                      >
                        in ${(parseFloat(pricing.prompt) * 1000000).toFixed(2)}{" "}
                        / out $
                        {(parseFloat(pricing.completion) * 1000000).toFixed(2)}
                        /M
                      </span>
                    )}
                    {agent.variant && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--primary)]/10 text-[var(--primary)]">
                        {agent.variant}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-xs bg-[var(--background)] px-2 py-1.5 rounded border border-[var(--border)] truncate opacity-80">
                  {agent.modelId}
                </div>
              </div>

              {variants.length > 0 && (
                <div>
                  <label className="text-xs font-medium text-[var(--muted-foreground)] block mb-1">
                    Variant
                  </label>
                  <select
                    value={agent.variant || ""}
                    onChange={(e) =>
                      onUpdate(index, { variant: e.target.value || null })
                    }
                    disabled={
                      agent.modelId.includes("gemini-2.0-flash") ||
                      agent.modelId.includes("kimi-k2") ||
                      models.find(m => m.id === agent.modelId)?.name.includes("Kimi K2") ||
                      hasOnlyFreeVariant
                    }
                    className="input w-full text-xs py-1 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="">Standard</option>
                    {variants.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs font-medium text-[var(--muted-foreground)] block mb-1">
                  {t("systemPrompt")}
                </label>
                <textarea
                  value={agent.systemPrompt}
                  onChange={(e) =>
                    onUpdate(index, { systemPrompt: e.target.value })
                  }
                  className="input w-full text-xs h-16 resize-none"
                  placeholder={t("agentInstructions")}
                />
              </div>

              {responseLengthMode === 'perAgent' && (
                <div>
                  <label className="text-xs font-medium text-[var(--muted-foreground)] block mb-1">
                    {t("responseLength")}: {responseLengthLabels[(agent.responseLength ?? 3) - 1] || responseLengthLabels[2]}
                  </label>
                  <input
                    type="range"
                    min="1"
                    max="5"
                    value={agent.responseLength ?? 3}
                    onChange={(e) => onUpdate(index, { responseLength: parseInt(e.target.value, 10) })}
                    className="w-full h-1 accent-[var(--primary)]"
                  />
                  <div className="flex justify-between text-[10px] text-[var(--muted-foreground)]">
                    <span>S</span>
                    <span>L</span>
                  </div>
                </div>
              )}

              {/* SillyTavern-inspired: Talkativeness & Mute */}
              <div className="flex items-center gap-3 pt-2 border-t border-[var(--border)]">
                {/* Mute toggle */}
                <button
                  onClick={() => onUpdate(index, { muted: !agent.muted })}
                  className={`p-1.5 rounded transition-colors ${agent.muted
                      ? "bg-red-500/20 text-red-500"
                      : "text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
                    }`}
                  title={agent.muted ? "Unmute agent" : "Mute agent (won't auto-reply)"}
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    {agent.muted ? (
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                    ) : (
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                    )}
                  </svg>
                </button>

                {/* Force Speak button - only for muted agents */}
                {agent.muted && onForceSpeak && (
                  <button
                    onClick={() => onForceSpeak(agent.modelId)}
                    className="p-1.5 rounded transition-colors bg-green-500/20 text-green-600 dark:text-green-400 hover:bg-green-500/30"
                    title="Force this agent to speak once (bypasses mute)"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </button>
                )}

                {/* Talkativeness slider */}
                <div className="flex-1 flex items-center gap-2">
                  <span className="text-[10px] text-[var(--muted-foreground)] whitespace-nowrap" title="How likely to speak when not mentioned (Natural order mode)">
                    Talkativeness
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={agent.talkativeness ?? 50}
                    onChange={(e) => onUpdate(index, { talkativeness: parseInt(e.target.value) })}
                    className="flex-1 h-1 accent-[var(--primary)]"
                    title={`${agent.talkativeness ?? 50}% - ${(agent.talkativeness ?? 50) < 30 ? 'Shy' : (agent.talkativeness ?? 50) > 70 ? 'Chatty' : 'Balanced'}`}
                  />
                  <span className="text-[10px] text-[var(--muted-foreground)] w-8 text-right">
                    {agent.talkativeness ?? 50}%
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Collapsible Agents Section
function AgentsCollapsible({
  agents,
  models,
  onUpdate,
  onRemove,
  onForceSpeak,
  responseLengthMode,
}: {
  agents: AgentConfig[];
  models: OpenRouterModel[];
  onUpdate: (index: number, updates: Partial<AgentConfig>) => void;
  onRemove: (index: number) => void;
  onForceSpeak?: (modelId: string) => void;
  responseLengthMode?: 'global' | 'perAgent';
}) {
  const { t } = useLanguage();

  return (
    <div className="w-full">
      <Expandable
        transitionDuration={0.4}
        easeType="easeInOut"
      >
        <ExpandableCard
          collapsedSize={{ width: undefined, height: 44 }}
          expandedSize={{ width: undefined, height: undefined }}
          className="w-full"
        >
          <ExpandableCardHeader className="p-0">
            <ExpandableTrigger className="flex items-center justify-between p-2 bg-[var(--muted)]/30 rounded-lg cursor-pointer hover:bg-[var(--muted)]/50 transition-colors w-full">
              <span className="font-medium text-sm">{t("agents")} ({agents.length})</span>
              <svg
                className="w-5 h-5 transition-transform duration-300"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </ExpandableTrigger>
          </ExpandableCardHeader>

          <ExpandableCardContent className="p-0 flex flex-col overflow-hidden">
            <div className="pt-2">
              <AgentPanel
                agents={agents}
                models={models}
                onUpdate={onUpdate}
                onRemove={onRemove}
                onForceSpeak={onForceSpeak}
                responseLengthMode={responseLengthMode}
              />
            </div>
          </ExpandableCardContent>
        </ExpandableCard>
      </Expandable>
    </div>
  );
}

// Chat Settings (Robust)
function ChatSettings({
  policy,
  onUpdate,
  agents,
  providerMode = 'api',
  webUIProviders = ALL_WEBUI_PROVIDERS,
}: {
  policy: ChatPolicy;
  onUpdate: (updates: Partial<ChatPolicy>) => void;
  agents: AgentConfig[];
  providerMode?: ProviderMode;
  webUIProviders?: WebUIProvider[];
}) {
  const { t } = useLanguage();
  const isCouncilMode = policy.mode === 'council';
  const isStandardMode = policy.mode === 'nRoundsThenPause' || policy.mode === 'userRequiredEveryRound';
  const isTournamentApiMode = providerMode === 'api' && policy.mode === 'tournament';
  const isPipelineMode = !isStandardMode && !isCouncilMode;
  const enabledAgents = agents.filter(a => a.enabled);
  const isWebUIMode = providerMode === 'webui';
  const webUIProviderOptions = webUIProviders.length > 0 ? webUIProviders : ALL_WEBUI_PROVIDERS;
  const isWebUIStageMode = isWebUIMode && (isCouncilMode || isPipelineMode);

  // Enforce Standard-mode UI constraints:
  // - Parallel is single-round Q&A (roundLimit forced to 1)
  useEffect(() => {
    if (!isStandardMode) return;
    if (policy.mode !== 'nRoundsThenPause') return;
    if (policy.agentOrder !== 'parallel') return;
    if (policy.roundLimit === 1) return;
    onUpdate({ roundLimit: 1 });
  }, [isStandardMode, policy.mode, policy.agentOrder, policy.roundLimit, onUpdate]);

  useEffect(() => {
    if (!isTournamentApiMode) return;
    if (policy.agentOrder === 'sequential' || policy.agentOrder === 'parallel') return;
    onUpdate({ agentOrder: 'sequential' });
  }, [isTournamentApiMode, policy.agentOrder, onUpdate]);

  const presetTranslations: Record<string, { name: string; description: string }> = {
    standard: {
      name: t("modeStandardName"),
      description: t("modeStandardDesc"),
    },
    council: {
      name: t("modeCouncilName"),
      description: t("modeCouncilDesc"),
    },
    divergeConverge: {
      name: t("modeDivergeConvergeName"),
      description: t("modeDivergeConvergeDesc"),
    },
    redTeam: {
      name: t("modeRedTeamName"),
      description: t("modeRedTeamDesc"),
    },
    courtroom: {
      name: t("modeCourtroomName"),
      description: t("modeCourtroomDesc"),
    },
    tournament: {
      name: t("modeTournamentName"),
      description: t("modeTournamentDesc"),
    },
  };

  const behaviorLabel = (() => {
    if (isTournamentApiMode) {
      return policy.agentOrder === 'parallel'
        ? 'Tournament stages run in parallel'
        : 'Tournament stages run sequentially';
    }
    const R = policy.mode === 'nRoundsThenPause' ? policy.roundLimit : 1;
    switch (policy.agentOrder) {
      case 'sequential':
        return R === 1 ? t("presetRoundRobinName") : t("presetFreeDiscussionName");
      case 'parallel':
        return R === 1 ? t("presetPanelQAName") : t("behaviorMultiShotQA");
      case 'natural':
        return R === 1 ? t("behaviorNaturalSingle") : t("presetNaturalFlowName");
      case 'pooled':
        return R === 1 ? t("behaviorPooledSingle") : t("presetPooledName");
      default:
        return t("presetRoundRobinName");
    }
  })();

  const responseLengthMode = policy.responseLengthMode ?? 'global';
  const responseLengthValue = Math.min(5, Math.max(1, Math.round(policy.responseLength ?? 3)));
  const webUIResponseLengthValue = Math.min(4, Math.max(1, Math.round(policy.responseLength ?? 3)));
  const responseLengthLabels = [
    t("responseLengthVeryShort"),
    t("responseLengthShort"),
    t("responseLengthMedium"),
    t("responseLengthLong"),
    t("responseLengthVeryLong"),
  ];
  const responseLengthLabel = responseLengthLabels[responseLengthValue - 1] ?? responseLengthLabels[2];

  return (
    <div className="space-y-4">
      <div id="tour-conversation-mode">
        <label className="block text-sm font-medium mb-2">
          {t("conversationMode")}
        </label>
        {/* Preset Card Grid */}
        <div className="grid grid-cols-2 gap-2">
          {ORCHESTRATION_PRESETS
            .map(preset => {
              const isActive = detectCurrentPreset(policy) === preset.id;
              const presetCopy = presetTranslations[preset.id];
              const presetName = presetCopy?.name || preset.name;
              const presetDescription = presetCopy?.description || preset.description;
              return (
                <button
                  key={preset.id}
                  id={`tour-preset-${preset.id}`}
                  onClick={() => {
                    const newPolicy = applyPreset(preset.id, policy);
                    // Set chairman defaults for council mode
                    if (preset.id === 'council' && enabledAgents.length > 0 && !isWebUIMode) {
                      newPolicy.councilSettings = {
                        enabled: true,
                        chairmanModelId:
                          policy.councilSettings?.chairmanModelId ||
                          enabledAgents[0]?.modelId ||
                          null,
                      };
                    }
                    if (preset.id === 'council' && isWebUIMode) {
                      newPolicy.councilSettings = {
                        enabled: true,
                        chairmanModelId:
                          policy.councilSettings?.chairmanModelId ||
                          webUIProviderOptions[0] ||
                          null,
                      };
                    }
                    onUpdate(newPolicy);
                  }}
                  className={`p-2 rounded-lg border text-left transition-all relative ${isActive
                      ? "border-[var(--primary)] bg-[var(--primary)]/10"
                      : "border-[var(--border)] hover:border-[var(--primary)]/50 hover:bg-[var(--muted)]/30"
                    }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-medium ${isActive ? "text-[var(--primary)]" : ""}`}>
                      {presetName}
                    </span>
                    {isWebUIMode && (
                      <span className="text-[9px] uppercase tracking-wide text-[var(--muted-foreground)]">
                        Simulated (Web UI)
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-[var(--muted-foreground)] leading-tight mt-0.5">
                    {presetDescription}
                  </p>
                </button>
              );
            })}
        </div>
        {isWebUIMode && (
          <p className="text-[10px] text-[var(--muted-foreground)] mt-2">
            Web UI modes are simulated with prompt injection (no true system-role control).
          </p>
        )}
        {isWebUIMode && !isStandardMode && (
          <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
            Role assignment uses provider order: 1st=primary, then 2nd/3rd/etc for stage roles.
          </p>
        )}

        {isWebUIStageMode && (
          <div className="mt-3 p-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/20 space-y-3">
            <div className="text-xs font-medium">Web UI role assignment</div>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              Pick which Web UI provider fills each role. If left blank, provider order is used.
            </p>
            {webUIProviders.length === 0 && (
              <p className="text-[10px] text-amber-500">
                Select Web UI providers above to enable role assignment.
              </p>
            )}

            {isCouncilMode && (
              <div className="space-y-2">
                <label className="block text-xs font-medium">Chairman</label>
                <select
                  value={policy.councilSettings?.chairmanModelId || ''}
                  onChange={(e) => onUpdate({
                    councilSettings: {
                      enabled: true,
                      chairmanModelId: e.target.value || null,
                    },
                  })}
                  className="input w-full text-sm"
                >
                  <option value="">Auto</option>
                  {webUIProviderOptions.map((provider) => (
                    <option key={provider} value={provider}>
                      {getWebUIProviderDisplayName(provider)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {policy.mode === 'divergeConverge' && (
              <div className="space-y-2">
                <label className="block text-xs font-medium">Synthesizer</label>
                <select
                  value={policy.divergeConvergeSettings?.synthesizerModelId || ''}
                  onChange={(e) => {
                    const base = policy.divergeConvergeSettings ?? DEFAULT_DIVERGE_CONVERGE_SETTINGS;
                    onUpdate({
                      divergeConvergeSettings: {
                        ...base,
                        synthesizerModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">Auto</option>
                  {webUIProviderOptions.map((provider) => (
                    <option key={provider} value={provider}>
                      {getWebUIProviderDisplayName(provider)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {policy.mode === 'redTeam' && (
              <div className="space-y-3">
                <div className="space-y-2">
                  <label className="block text-xs font-medium">Builder</label>
                  <select
                    value={policy.redTeamSettings?.builderModelId || ''}
                    onChange={(e) => {
                      const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                      onUpdate({
                        redTeamSettings: {
                          ...base,
                          builderModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Red Team</label>
                  <select
                    value={policy.redTeamSettings?.redTeamModelId || ''}
                    onChange={(e) => {
                      const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                      onUpdate({
                        redTeamSettings: {
                          ...base,
                          redTeamModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Judge</label>
                  <select
                    value={policy.redTeamSettings?.judgeModelId || ''}
                    onChange={(e) => {
                      const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                      onUpdate({
                        redTeamSettings: {
                          ...base,
                          judgeModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {policy.mode === 'courtroom' && (
              <div className="space-y-3">
                <div className="space-y-2">
                  <label className="block text-xs font-medium">Witness</label>
                  <select
                    value={policy.courtroomSettings?.witnessModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          witnessModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Defense</label>
                  <select
                    value={policy.courtroomSettings?.defenseModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          defenseModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Prosecution</label>
                  <select
                    value={policy.courtroomSettings?.prosecutorModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          prosecutorModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Judge</label>
                  <select
                    value={policy.courtroomSettings?.judgeModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          judgeModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {policy.mode === 'tournament' && (
              <div className="space-y-2">
                <label className="block text-xs font-medium">Judge</label>
                <select
                  value={policy.tournamentSettings?.judgeModelId || ''}
                  onChange={(e) => {
                    const base = policy.tournamentSettings ?? DEFAULT_TOURNAMENT_SETTINGS;
                    onUpdate({
                      tournamentSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">Auto</option>
                  {webUIProviderOptions.map((provider) => (
                    <option key={provider} value={provider}>
                      {getWebUIProviderDisplayName(provider)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* Council Mode: Chairman Selector */}
        {isCouncilMode && !isWebUIMode && (
          <div className="mt-3 p-3 rounded-lg border border-purple-500 bg-purple-500/10 transition-all">
            <label className="block text-xs font-medium mb-1">
              {t("selectChairman")}
            </label>
            <select
              value={policy.councilSettings?.chairmanModelId || ''}
              onChange={(e) => onUpdate({
                councilSettings: {
                  enabled: true,
                  chairmanModelId: e.target.value || null,
                }
              })}
              className="input w-full text-sm"
            >
              {enabledAgents.map(agent => (
                <option key={agent.modelId} value={agent.modelId}>
                  {agent.displayName}
                </option>
              ))}
            </select>
            <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
              {t("chairmanDesc")}
            </p>

            {enabledAgents.length < 2 && (
              <p className="text-[10px] text-amber-500 mt-2 flex items-center gap-1">
                ⚠️ {t("councilNeedsAgents")}
              </p>
            )}
          </div>
        )}
      </div>

      {isPipelineMode && !isWebUIMode && (
        <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/20 space-y-3">
          <p className="text-xs text-[var(--muted-foreground)]">
            {presetTranslations[detectCurrentPreset(policy)]?.description}
          </p>

          {policy.mode === "divergeConverge" && (
            <div className="space-y-2">
              <label className="block text-xs font-medium">
                {t("selectSynthesizer")}
              </label>
              <select
                value={policy.divergeConvergeSettings?.synthesizerModelId || ""}
                onChange={(e) => {
                  const base = policy.divergeConvergeSettings ?? DEFAULT_DIVERGE_CONVERGE_SETTINGS;
                  onUpdate({
                    divergeConvergeSettings: {
                      ...base,
                      synthesizerModelId: e.target.value || null,
                    },
                  });
                }}
                className="input w-full text-sm"
              >
                <option value="">{t("auto")}</option>
                {enabledAgents.map((agent) => (
                  <option key={agent.modelId} value={agent.modelId}>
                    {agent.displayName}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-[var(--muted-foreground)]">
                {t("synthesizerDesc")}
              </p>
            </div>
          )}

          {policy.mode === "redTeam" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectBuilder")}</label>
                <select
                  value={policy.redTeamSettings?.builderModelId || ""}
                  onChange={(e) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        builderModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectRedTeam")}</label>
                <select
                  value={policy.redTeamSettings?.redTeamModelId || ""}
                  onChange={(e) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        redTeamModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectJudge")}</label>
                <select
                  value={policy.redTeamSettings?.judgeModelId || ""}
                  onChange={(e) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">
                  {t("redTeamIntensity")}: {policy.redTeamSettings?.intensity ?? 3}
                </label>
                <ElasticSlider
                  value={policy.redTeamSettings?.intensity ?? 3}
                  onChange={(v) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        intensity: Math.round(v),
                      },
                    });
                  }}
                  startingValue={3}
                  maxValue={5}
                  isStepped={true}
                  stepSize={1}
                  className="w-56 mx-auto"
                  leftIcon={<span className="text-xs font-mono">1</span>}
                  rightIcon={<span className="text-xs font-mono">5</span>}
                />
              </div>
            </div>
          )}

          {policy.mode === "courtroom" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectWitness")}</label>
                <select
                  value={policy.courtroomSettings?.witnessModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        witnessModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectDefense")}</label>
                <select
                  value={policy.courtroomSettings?.defenseModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        defenseModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectProsecutor")}</label>
                <select
                  value={policy.courtroomSettings?.prosecutorModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        prosecutorModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectJudge")}</label>
                <select
                  value={policy.courtroomSettings?.judgeModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">
                  {t("verdictStrictness")}: {policy.courtroomSettings?.strictness ?? 3}
                </label>
                <ElasticSlider
                  value={policy.courtroomSettings?.strictness ?? 3}
                  onChange={(v) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        strictness: Math.round(v),
                      },
                    });
                  }}
                  startingValue={3}
                  maxValue={5}
                  isStepped={true}
                  stepSize={1}
                  className="w-56 mx-auto"
                  leftIcon={<span className="text-xs font-mono">1</span>}
                  rightIcon={<span className="text-xs font-mono">5</span>}
                />
              </div>
            </div>
          )}

          {policy.mode === "tournament" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectJudge")}</label>
                <select
                  value={policy.tournamentSettings?.judgeModelId || ""}
                  onChange={(e) => {
                    const base = policy.tournamentSettings ?? DEFAULT_TOURNAMENT_SETTINGS;
                    onUpdate({
                      tournamentSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-xs text-[var(--muted-foreground)]">
                Flow: non-judge AIs submit ideas, the judge ranks and gives feedback, then non-judge AIs reply with a short agree/disagree follow-up.
              </p>
            </div>
          )}
        </div>
      )}

      {(isStandardMode || isTournamentApiMode) && (
        <>
          {isStandardMode && policy.mode === "nRoundsThenPause" && (
            <div>
              <label className="block text-sm font-medium mb-1">
                {t("roundsPerTrigger")}: {policy.roundLimit}
              </label>
              <div className={policy.agentOrder === 'parallel' ? "opacity-60 pointer-events-none" : ""}>
                <ElasticSlider
                  value={policy.roundLimit}
                  onChange={(v) => onUpdate({ roundLimit: Math.round(v) })}
                  startingValue={1}
                  maxValue={10}
                  isStepped={true}
                  stepSize={1}
                  className="w-56 mx-auto"
                  leftIcon={<span className="text-xs font-mono">1</span>}
                  rightIcon={<span className="text-xs font-mono">10</span>}
                />
              </div>
              {policy.agentOrder === 'parallel' && (
                <p className="text-xs text-[var(--muted-foreground)] mt-2 text-center">
                  {t("parallelSingleRoundHint")}
                </p>
              )}
            </div>
          )}

          {isStandardMode && (
            <div>
              <label className="block text-sm font-medium mb-1">
                {(policy.agentOrder === 'pooled' ? t("messagesByActiveAgent") : t("messagesPerAgent"))}: {policy.messagesPerAgentPerRound}
              </label>
              <ElasticSlider
                value={policy.messagesPerAgentPerRound}
                onChange={(v) => onUpdate({ messagesPerAgentPerRound: Math.round(v) })}
                startingValue={1}
                maxValue={5}
                isStepped={true}
                stepSize={1}
                className="w-56 mx-auto"
                leftIcon={<span className="text-xs font-mono">1</span>}
                rightIcon={<span className="text-xs font-mono">5</span>}
              />
            </div>
          )}

          <div id="tour-response-style">
            <label className="block text-sm font-medium mb-1">{t("responseStyle")}</label>
            <p className="text-xs text-[var(--muted-foreground)] mb-2">
              {isTournamentApiMode
                ? "Tournament BYOK supports sequential or parallel stage execution."
                : t("responseStyleDesc")}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                id="tour-style-sequential"
                className={`btn text-xs ${policy.agentOrder === "sequential"
                    ? "btn-primary"
                    : "btn-secondary"
                  }`}
                onClick={() => onUpdate({ agentOrder: "sequential" })}
                title={t("sequentialDesc")}
              >
                {t("sequential")}
              </button>
              <button
                id="tour-style-parallel"
                className={`btn text-xs ${policy.agentOrder === "parallel" ? "btn-primary" : "btn-secondary"
                  }`}
                onClick={() =>
                  onUpdate(
                    isTournamentApiMode
                      ? { agentOrder: "parallel" }
                      : { agentOrder: "parallel", roundLimit: 1 }
                  )
                }
                title={t("parallelDesc")}
              >
                {t("parallel")}
              </button>
              {!isTournamentApiMode && (
                <button
                  id="tour-style-natural"
                  className={`btn text-xs relative ${policy.agentOrder === "natural" ? "btn-primary" : "btn-secondary"
                    }`}
                  onClick={() => {
                    onUpdate({ agentOrder: "natural" });
                  }}
                  title={t("naturalDesc")}
                >
                  {t("natural")}
                </button>
              )}
              {!isTournamentApiMode && (
                <button
                  id="tour-style-pooled"
                  className={`btn text-xs relative ${policy.agentOrder === "pooled" ? "btn-primary" : "btn-secondary"
                    }`}
                  onClick={() => {
                    onUpdate({ agentOrder: "pooled" });
                  }}
                  title={t("pooledDesc")}
                >
                  {t("pooled")}
                </button>
              )}
            </div>
            <p className="text-xs text-[var(--muted-foreground)] mt-2">
              {t("behaviorLabel")}: <span className="font-medium text-[var(--foreground)]">{behaviorLabel}</span>
            </p>
          </div>
        </>
      )}

      {/* Temperature & Max Tokens - Only show in API mode */}
      {!isWebUIMode && (
        <>
          {/* Temperature */}
          <div id="tour-temperature">
            <label className="block text-sm font-medium mb-1">
              {t("temperature")}: {policy.temperature.toFixed(1)}
            </label>
            <ElasticSlider
              value={policy.temperature}
              onChange={(v) => onUpdate({ temperature: parseFloat(v.toFixed(1)) })}
              startingValue={0}
              maxValue={2}
              isStepped={true}
              stepSize={0.1}
              className="w-56 mx-auto"
              leftIcon={<span className="text-xs font-mono">0</span>}
              rightIcon={<span className="text-xs font-mono">2</span>}
            />
          </div>

          {/* Max tokens */}
          <div id="tour-max-tokens">
            <div className="flex items-center justify-between mb-1">
              <label className="text-sm font-medium">
                Max tokens:{" "}
                {policy.autoMaxTokens ? "Auto" : policy.maxTokensPerAgent}
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.autoMaxTokens}
                  onChange={(e) => onUpdate({ autoMaxTokens: e.target.checked })}
                  className="w-4 h-4 rounded"
                />
                <span className="text-xs text-[var(--muted-foreground)]">Auto</span>
              </label>
            </div>
            {!policy.autoMaxTokens && (
              <>
                <ElasticSlider
                  value={policy.maxTokensPerAgent}
                  onChange={(v) => onUpdate({ maxTokensPerAgent: Math.round(v) })}
                  startingValue={256}
                  maxValue={12288}
                  isStepped={true}
                  stepSize={256}
                  className="w-56 mx-auto"
                  fillColorFn={(v) => {
                    if (v < 4096) return "rgb(34, 197, 94)"; // Green
                    if (v < 8192) return "rgb(234, 179, 8)"; // Yellow
                    return "rgb(239, 68, 68)"; // Red
                  }}
                  leftIcon={<span className="text-xs font-mono">256</span>}
                  rightIcon={<span className="text-xs font-mono">12k</span>}
                />
                <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
                  ⚠️ More max tokens can make conversations more expensive. Increase
                  at your own risk.
                </p>
              </>
            )}
          </div>

        </>
      )}

      {/* Response length */}
      {isWebUIMode ? (
        <div>
          <label className="block text-sm font-medium mb-1">
            {t("responseLength")}
          </label>
          <p className="text-xs text-[var(--muted-foreground)] mb-2">
            Web UI mode length target injected into prompt: normal adds no length instruction.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {[
              { value: 1, label: "Extra short" },
              { value: 2, label: "Short" },
              { value: 3, label: "Normal" },
              { value: 4, label: "Long" },
            ].map((option) => (
              <button
                key={option.value}
                className={`btn text-xs ${webUIResponseLengthValue === option.value ? "btn-primary" : "btn-secondary"}`}
                onClick={() => onUpdate({ responseLengthMode: "global", responseLength: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div>
          <label className="block text-sm font-medium mb-1">
            {t("responseLength")}: {responseLengthMode === 'perAgent' ? t("responseLengthPerAgent") : responseLengthLabel}
          </label>
          <p className="text-xs text-[var(--muted-foreground)] mb-2">
            {t("responseLengthDesc")}
          </p>
          <div className="grid grid-cols-2 gap-2 mb-2">
            <button
              className={`btn text-xs ${responseLengthMode === "global" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => onUpdate({ responseLengthMode: "global" })}
            >
              {t("responseLengthAllAgents")}
            </button>
            <button
              className={`btn text-xs ${responseLengthMode === "perAgent" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => onUpdate({ responseLengthMode: "perAgent" })}
            >
              {t("responseLengthPerAgent")}
            </button>
          </div>
          {responseLengthMode === "perAgent" ? (
            <p className="text-[10px] text-[var(--muted-foreground)] text-center">
              {t("responseLengthPerAgentHint")}
            </p>
          ) : (
            <ElasticSlider
              value={responseLengthValue}
              onChange={(v) => onUpdate({ responseLength: Math.round(v) })}
              startingValue={1}
              maxValue={5}
              isStepped={true}
              stepSize={1}
              className="w-56 mx-auto"
              leftIcon={<span className="text-xs font-mono">S</span>}
              rightIcon={<span className="text-xs font-mono">L</span>}
            />
          )}
        </div>
      )}

      {/* Advanced Settings - Context Mode & Auto-Continue */}
      {!isWebUIMode && !isCouncilMode && (
        <div className="pt-3 border-t border-[var(--border)]">
          <details className="group">
            <summary className="flex items-center justify-between cursor-pointer text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors">
              <span>Advanced Settings</span>
              <svg className="w-4 h-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </summary>

            <div className="mt-3 space-y-4">
              {/* Context Mode Toggle */}
              <div>
                <label className="block text-sm font-medium mb-1">Context Mode</label>
                <p className="text-[10px] text-[var(--muted-foreground)] mb-2">
                  How agent prompts are combined in the system message
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    className={`btn text-xs flex flex-col items-center gap-1 py-2 ${(policy.contextMode || 'swap') === 'swap' ? 'btn-primary' : 'btn-secondary'
                      }`}
                    onClick={() => onUpdate({ contextMode: 'swap' })}
                    title="Only the speaking agent's prompt is in context (fewer tokens)"
                  >
                    <span>Swap</span>
                    <span className="text-[9px] opacity-70">Less tokens</span>
                  </button>
                  <button
                    className={`btn text-xs flex flex-col items-center gap-1 py-2 ${policy.contextMode === 'append' ? 'btn-primary' : 'btn-secondary'
                      }`}
                    onClick={() => onUpdate({ contextMode: 'append' })}
                    title="All agent prompts combined (agents know each other's personas)"
                  >
                    <span>Append</span>
                    <span className="text-[9px] opacity-70">More aware</span>
                  </button>
                </div>
              </div>

              {/* Auto-Continue Settings */}
              <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/20">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium">Auto-Continue Mode</label>
                  <label className="toggle text-xs">
                    <input
                      type="checkbox"
                      checked={policy.autoContinue?.enabled ?? false}
                      onChange={(e) => onUpdate({
                        autoContinue: {
                          ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                          enabled: e.target.checked,
                        }
                      })}
                    />
                    <span className="slider round"></span>
                  </label>
                </div>
                <p className="text-[10px] text-[var(--muted-foreground)] mb-3">
                  Agents automatically continue conversing without user input
                </p>

                {policy.autoContinue?.enabled && (
                  <div className="space-y-3 animate-fade-in">
                    {/* Delay */}
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Delay: {policy.autoContinue?.delaySeconds ?? 5}s
                      </label>
                      <input
                        type="range"
                        min="1"
                        max="30"
                        value={policy.autoContinue?.delaySeconds ?? 5}
                        onChange={(e) => onUpdate({
                          autoContinue: {
                            ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                            delaySeconds: parseInt(e.target.value),
                          }
                        })}
                        className="w-full h-1 accent-[var(--primary)]"
                      />
                      <div className="flex justify-between text-[10px] text-[var(--muted-foreground)]">
                        <span>1s</span>
                        <span>30s</span>
                      </div>
                    </div>

                    {/* Max Rounds (unless endless) */}
                    {!policy.autoContinue?.endless && (
                      <div>
                        <label className="block text-xs font-medium mb-1">
                          Max Rounds: {policy.autoContinue?.maxRounds ?? 10}
                        </label>
                        <input
                          type="range"
                          min="1"
                          max="50"
                          value={policy.autoContinue?.maxRounds ?? 10}
                          onChange={(e) => onUpdate({
                            autoContinue: {
                              ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                              maxRounds: parseInt(e.target.value),
                            }
                          })}
                          className="w-full h-1 accent-[var(--primary)]"
                        />
                        <div className="flex justify-between text-[10px] text-[var(--muted-foreground)]">
                          <span>1</span>
                          <span>50</span>
                        </div>
                      </div>
                    )}

                    {/* Endless Toggle */}
                    <div className="flex items-center justify-between p-2 rounded border border-amber-500/30 bg-amber-500/10">
                      <div>
                        <span className="text-xs font-medium text-amber-600 dark:text-amber-400">Endless Mode</span>
                        <p className="text-[9px] text-amber-600/80 dark:text-amber-400/80">
                          No round limit - continue forever
                        </p>
                      </div>
                      <label className="toggle text-xs">
                        <input
                          type="checkbox"
                          checked={policy.autoContinue?.endless ?? false}
                          onChange={(e) => {
                            // Warning text is visible in UI, no need for confirm dialog
                            onUpdate({
                              autoContinue: {
                                ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                                endless: e.target.checked,
                              }
                            });
                          }}
                        />
                        <span className="slider round"></span>
                      </label>
                    </div>

                    {policy.autoContinue?.endless && (
                      <p className="text-[10px] text-red-500 flex items-center gap-1">
                        ⚠️ Endless mode active! Monitor your API credits carefully.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

// Main Page
export default function Home() {
  return (
    <LanguageProvider>
      <HomeContent />
    </LanguageProvider>
  );
}

function HomeContent() {
  const { t, language } = useLanguage();
  const { isListening, isSupported, toggleListening, audioLevel, isSpeechDetected, interimTranscript } = useDictation({
    language: language as 'en' | 'es' | 'fr',
    onResult: (text) => setInput(prev => prev + text),
  });
  const [chats, setChats] = useState<
    Array<{
      id: string;
      title: string;
      updatedAt: string;
      _count?: { messages: number };
      folder?: string | null;
    }>
  >([]);
  const [currentChat, setCurrentChat] = useState<ChatWithDetails | null>(null);
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [policy, setPolicy] = useState<ChatPolicy>(DEFAULT_POLICY);
  const responseLengthMode = policy.responseLengthMode ?? 'global';

  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const hasText = input.trim().length > 0;

  // Provider Mode: 'api' (OpenRouter) or 'webui' (Browser automation)
  const [providerMode, setProviderMode] = useState<ProviderMode>('api');
  const [selectedWebUIProviders, setSelectedWebUIProviders] = useState<WebUIProvider[]>([]);
  const [webUIProviderStatus, setWebUIProviderStatus] = useState<Record<WebUIProvider, { ready: boolean; authenticated: boolean }>>({
    chatgpt: { ready: false, authenticated: false },
    claude: { ready: false, authenticated: false },
    gemini: { ready: false, authenticated: false },
    deepseek: { ready: false, authenticated: false },
    grok: { ready: false, authenticated: false },
    perplexity: { ready: false, authenticated: false },
    kimi: { ready: false, authenticated: false },
    zai: { ready: false, authenticated: false },
  });
  // Puppeteer-based Web UI works in browser mode (doesn't need Tauri)
  const isWebUIAvailable = true;

  const [credits, setCredits] = useState<OpenRouterCredits | null>(null);
  const [dailySpend, setDailySpend] = useState<number>(0);
  const [dailySpendLimit, setDailySpendLimit] = useState<number | null>(null);
  const dailySpendLimitRef = useRef<number | null>(null);
  const recordedSpendRef = useRef<Set<string>>(new Set());

  // BYOK: API key from localStorage
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [creditsLoading, setCreditsLoading] = useState(false);

  const [showSettings, setShowSettings] = useState(true);
  const [settingsWidth, setSettingsWidth] = useState(450);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [isResizingSettings, setIsResizingSettings] = useState(false);

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [toast, setToast] = useState<{ show: boolean; message: string }>({
    show: false,
    message: "",
  });
  const [typingAgent, setTypingAgent] = useState<{
    displayName: string;
    color: string;
  } | null>(null);
  // Track all in-flight agent responses so typing UI stays accurate in parallel/pipeline stages.
  const activeTypingAgentsRef = useRef<Map<string, { displayName: string; color: string }>>(new Map());

  const syncTypingIndicator = useCallback(() => {
    const active = Array.from(activeTypingAgentsRef.current.values());
    const activeNames = active.map((entry) => entry.displayName).join(', ');
    if (active.length === 0) {
      uiDebugLog('[Typing] No active agents');
      setTypingAgent(null);
      return;
    }
    if (active.length === 1) {
      uiDebugLog(`[Typing] Active: ${activeNames}`);
      setTypingAgent(active[0]);
      return;
    }
    const latest = active[active.length - 1];
    uiDebugLog(`[Typing] Active (${active.length}): ${activeNames}`);
    setTypingAgent({
      displayName: `${latest.displayName} (+${active.length - 1})`,
      color: latest.color,
    });
  }, []);

  const markAgentTyping = useCallback((agentId: string, displayName: string, color: string) => {
    if (!agentId) return;
    activeTypingAgentsRef.current.set(agentId, { displayName, color });
    syncTypingIndicator();
  }, [syncTypingIndicator]);

  const markAgentDoneTyping = useCallback((agentId: string | null | undefined) => {
    if (!agentId) return;
    activeTypingAgentsRef.current.delete(agentId);
    syncTypingIndicator();
  }, [syncTypingIndicator]);

  const clearTypingState = useCallback((reason?: string) => {
    if (reason) {
      uiDebugLog(`[Typing] Clearing active typing state: ${reason}`);
    }
    activeTypingAgentsRef.current.clear();
    setTypingAgent(null);
  }, []);

  const streamUpdatesRef = useRef<Map<string, { content: string; timer: ReturnType<typeof setTimeout> | null }>>(new Map());
  const persistPolicyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateStreamingMessage = useCallback(
    (agentId: string, content: string) => {
      setCurrentChat((prev) => {
        if (!prev) return null;
        const streamingMsgIndex = prev.messages.findIndex(
          (m) => m.id === `streaming-${agentId}`
        );
        if (streamingMsgIndex === -1) {
          const agent = agents.find((a) => a.modelId === agentId);
          const streamingMsg: ChatMessage = {
            id: `streaming-${agentId}`,
            chatId: prev.id,
            speakerType: "agent",
            agentId,
            content,
            createdAt: new Date(),
            roundIndex: Math.max(...prev.messages.map((m) => m.roundIndex), 0) + 1,
            hidden: false,
            agent: agent
              ? {
                  id: agent.modelId,
                  displayName: agent.displayName,
                  color: agent.color,
                  modelId: agent.modelId,
                }
              : undefined,
          };
          return { ...prev, messages: [...prev.messages, streamingMsg] };
        }
        const updatedMessages = [...prev.messages];
        updatedMessages[streamingMsgIndex] = {
          ...updatedMessages[streamingMsgIndex],
          content,
        };
        return { ...prev, messages: updatedMessages };
      });
    },
    [agents]
  );

  const scheduleStreamingUpdate = useCallback(
    (agentId: string, content: string) => {
      const entry =
        streamUpdatesRef.current.get(agentId) ?? { content, timer: null };
      entry.content = content;
      if (!entry.timer) {
        entry.timer = setTimeout(() => {
          entry.timer = null;
          updateStreamingMessage(agentId, entry.content);
        }, 60);
      }
      streamUpdatesRef.current.set(agentId, entry);
    },
    [updateStreamingMessage]
  );

  const flushStreamingUpdate = useCallback(
    (agentId: string, options?: { applyPendingContent?: boolean }) => {
      const entry = streamUpdatesRef.current.get(agentId);
      if (!entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = null;
      if (options?.applyPendingContent ?? true) {
        updateStreamingMessage(agentId, entry.content);
      }
      streamUpdatesRef.current.delete(agentId);
    },
    [updateStreamingMessage]
  );

  useEffect(() => {
    const streamUpdates = streamUpdatesRef.current;
    return () => {
      streamUpdates.forEach((entry) => {
        if (entry.timer) clearTimeout(entry.timer);
      });
      streamUpdates.clear();
    };
  }, []);

  // Auto-continue state
  const [autoContinueRounds, setAutoContinueRounds] = useState(0);
  const [autoContinueCountdown, setAutoContinueCountdown] = useState<number | null>(null);
  const autoContinueTimerRef = useRef<NodeJS.Timeout | null>(null);
  const countdownIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Bulk selection state for chat organization
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<Set<string>>(new Set());

  const toggleSelectionMode = () => {
    setSelectionMode(!selectionMode);
    if (selectionMode) {
      setSelectedChatIds(new Set()); // Clear selection when exiting
    }
  };

  const toggleChatSelection = (chatId: string) => {
    setSelectedChatIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(chatId)) {
        newSet.delete(chatId);
      } else {
        newSet.add(chatId);
      }
      return newSet;
    });
  };

  // Custom modal state for folder input and delete confirmation
  const [folderModal, setFolderModal] = useState<{
    open: boolean;
    mode: 'existing' | 'new';
    selectedExistingFolder: string;
    folderName: string;
  }>({
    open: false,
    mode: 'existing',
    selectedExistingFolder: '',
    folderName: '',
  });
  const [folderDropdownOpen, setFolderDropdownOpen] = useState(false);
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; count: number }>({ open: false, count: 0 });

  const existingFolders = useMemo(
    () =>
      Array.from(
        new Set(
          chats
            .map((chat) => chat.folder)
            .filter((folder): folder is string => !!folder && folder !== 'Uncategorized')
        )
      ).sort((a, b) => a.localeCompare(b)),
    [chats]
  );

  const openFolderModal = useCallback(() => {
    const hasExistingFolders = existingFolders.length > 0;
    setFolderDropdownOpen(false);
    setFolderModal({
      open: true,
      mode: hasExistingFolders ? 'existing' : 'new',
      selectedExistingFolder: hasExistingFolders ? existingFolders[0] : '',
      folderName: '',
    });
  }, [existingFolders]);

  // Handle folder move with custom modal
  const handleMoveToFolder = async () => {
    const targetFolderName = (
      folderModal.mode === 'existing'
        ? folderModal.selectedExistingFolder
        : folderModal.folderName
    ).trim();
    if (!targetFolderName) return;
    try {
      for (const chatId of selectedChatIds) {
        await fetch(`/api/chats/${chatId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folder: targetFolderName }),
        });
      }
      const res = await fetch('/api/chats');
      if (res.ok) {
        const data = await res.json();
        setChats(data.chats || []);
      }
      setToast({ show: true, message: `Moved ${selectedChatIds.size} chat(s) to "${targetFolderName}"` });
      setSelectedChatIds(new Set());
      setSelectionMode(false);
    } catch {
      setToast({ show: true, message: 'Failed to move chats' });
    }
    setFolderModal({
      open: false,
      mode: 'existing',
      selectedExistingFolder: '',
      folderName: '',
    });
    setFolderDropdownOpen(false);
  };

  // Handle bulk delete with custom modal
  const handleBulkDelete = async () => {
    try {
      for (const chatId of selectedChatIds) {
        await fetch(`/api/chats/${chatId}`, { method: 'DELETE' });
      }
      const res = await fetch('/api/chats');
      if (res.ok) {
        const data = await res.json();
        setChats(data.chats || []);
      }
      setToast({ show: true, message: `Deleted ${deleteModal.count} chat(s)` });
      setSelectedChatIds(new Set());
      setSelectionMode(false);
    } catch {
      setToast({ show: true, message: 'Failed to delete chats' });
    }
    setDeleteModal({ open: false, count: 0 });
  };

  // Single chat delete modal state
  const [singleDeleteModal, setSingleDeleteModal] = useState<{ open: boolean; chatId: string | null }>({ open: false, chatId: null });

  const handleSingleDelete = async () => {
    if (!singleDeleteModal.chatId) return;
    const chatId = singleDeleteModal.chatId;
    try {
      const res = await fetch(`/api/chats/${chatId}`, { method: 'DELETE' });
      if (res.ok) {
        setChats(prev => prev.filter(c => c.id !== chatId));
        if (currentChat?.id === chatId) {
          setCurrentChat(null);
        }
        if (searchResults) {
          setSearchResults(prev => prev ? prev.filter(c => c.id !== chatId) : null);
        }
      }
    } catch (e) {
      console.error('Failed to delete chat:', e);
      setToast({ show: true, message: 'Failed to delete chat' });
    }
    setSingleDeleteModal({ open: false, chatId: null });
  };

  // Cleanup auto-continue timers on unmount
  useEffect(() => {
    return () => {
      if (autoContinueTimerRef.current) clearTimeout(autoContinueTimerRef.current);
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    };
  }, []);

  // Function to stop auto-continue
  const stopAutoContinue = useCallback(() => {
    if (autoContinueTimerRef.current) clearTimeout(autoContinueTimerRef.current);
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    setAutoContinueCountdown(null);
    setAutoContinueRounds(0);
  }, []);

  const stopInFlight = useCallback((reason?: string) => {
    requestRegistry.cancel('sendMessage');
    stopAutoContinue();
    clearTypingState(reason ?? 'manual stop');
    setIsLoading(false);
    setShowContinue(false);
    setToast({ show: true, message: reason ?? 'Stopped generation' });
  }, [clearTypingState, stopAutoContinue]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [chatSearch, setChatSearch] = useState("");
  const [searchResults, setSearchResults] = useState<ChatWithDetails[] | null>(null);

  // File attachment state for Web UI mode
  const [attachedFile, setAttachedFile] = useState<{ file: File; preview?: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resizeComposer = useCallback((target?: HTMLTextAreaElement | null) => {
    const node = target ?? inputRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 200)}px`;
  }, []);

  useEffect(() => {
    resizeComposer();
  }, [input, resizeComposer]);

  useEffect(() => {
    if (providerMode !== 'webui') return;

    let cancelled = false;
    const syncPuppeteerStatus = async () => {
      const status = await getPuppeteerStatus();
      if (cancelled || !status || Object.keys(status).length === 0) return;

      setWebUIProviderStatus((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const provider of ALL_WEBUI_PROVIDERS) {
          const incoming = status[provider];
          const ready = Boolean(incoming?.ready);
          const authenticated = Boolean(incoming?.authenticated);
          if (
            prev[provider].ready !== ready ||
            prev[provider].authenticated !== authenticated
          ) {
            next[provider] = { ready, authenticated };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    };

    void syncPuppeteerStatus();
    const intervalId = window.setInterval(() => {
      void syncPuppeteerStatus();
    }, PUPPETEER_STATUS_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [providerMode]);

  const handleQuote = useCallback(
    (message: ChatMessage, selectedText?: string) => {
      const raw = (selectedText && selectedText.trim().length > 0)
        ? selectedText.trim()
        : message.content.trim();
      if (!raw) return;

      const quoteLines = raw.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
      const name = message.agent?.displayName || message.webUIDisplayName || "Agent";
      const modelTag = message.agent?.modelId || message.webUIProvider;
      const citation = modelTag ? `${name} (${modelTag})` : name;
      const block = `${quoteLines}\n-- ${citation}\n\n`;

      setInput((prev) => {
        if (!prev.trim()) return block;
        const spacer = prev.endsWith("\n") ? "\n" : "\n\n";
        return prev + spacer + block;
      });

      requestAnimationFrame(() => {
        if (!inputRef.current) return;
        inputRef.current.focus();
        resizeComposer(inputRef.current);
      });
    },
    [resizeComposer, setInput]
  );

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [currentChat?.messages]);

  // Search Debounce Effect
  useEffect(() => {
    const timer = setTimeout(async () => {
      if (chatSearch.trim()) {
        try {
          const res = await fetch(`/api/chats?search=${encodeURIComponent(chatSearch)}`);
          if (res.ok) {
            const data = await res.json();
            setSearchResults(data.chats || []);
          }
        } catch (e) {
          console.error("Search failed:", e);
        }
      } else {
        setSearchResults(null);
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [chatSearch]);

  useEffect(() => {
    if (typingAgent) {
      scrollToBottom();
    }
  }, [typingAgent]);

  // Check for stored API key on mount
  useEffect(() => {
    // Hide settings on mobile by default
    if (window.innerWidth < 768) {
      setShowSettings(false);
    }

    const limit = getDailySpendLimit();
    setDailySpend(getDailySpend());
    setDailySpendLimit(limit);
    dailySpendLimitRef.current = limit;

    const checkStoredKey = async () => {
      const storedKey = await getStoredApiKey();
      if (storedKey) {
        // Validate stored key
        const result = await validateApiKey(storedKey);
        if (result.valid) {
          setApiKey(storedKey);
          setShowOnboarding(false);
          return;
        }

        if (result.errorType === "invalid" || result.errorType === "format") {
          // Key is invalid, clear it
          await clearApiKey();
          setShowOnboarding(true);
          return;
        }

        // Network/server error: keep stored key and retry later
        setApiKey(storedKey);
        setShowOnboarding(false);
        return;
      }
      // No valid key, show onboarding
      setShowOnboarding(true);
    };
    checkStoredKey();

  }, []);

  useEffect(() => {
    dailySpendLimitRef.current = dailySpendLimit;
  }, [dailySpendLimit]);

  const loadCredits = useCallback(async () => {
    if (!apiKey) return;
    setCreditsLoading(true);
    try {
      const res = await fetch("/api/credits", {
        headers: { 'X-OpenRouter-Key': apiKey },
      });
      if (res.ok) {
        const data = await res.json();
        // API response wrapper check
        setCredits(data.credits || data);
      }
    } catch (e) {
      console.error("Failed to load credits:", e);
    } finally {
      setCreditsLoading(false);
    }
  }, [apiKey]);

  const loadModels = useCallback(async () => {
    if (!apiKey) return;
    setModelsLoading(true);
    try {
      // BYOK parity: use full OpenRouter model list (no curated allowlist endpoint).
      const res = await fetch("https://openrouter.ai/api/v1/models", {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) throw new Error("Failed to load models");
      const data = await res.json();
      const rawModels = Array.isArray(data.data) ? (data.data as Array<Partial<OpenRouterModel>>) : [];
      const discoveredVariants = new Map<string, Set<string>>();

      for (const raw of rawModels) {
        if (!raw?.id || !raw.id.includes(":")) continue;
        const [baseId, ...variantParts] = raw.id.split(":");
        const variant = variantParts.join(":");
        if (!variant) continue;
        if (!discoveredVariants.has(baseId)) {
          discoveredVariants.set(baseId, new Set<string>());
        }
        discoveredVariants.get(baseId)!.add(variant);
      }

      const normalizedModels: OpenRouterModel[] = [];
      for (const raw of rawModels) {
        if (!raw || typeof raw !== "object" || !raw.id) continue;
        const id = raw.id;
        const [baseId, ...variantParts] = id.split(":");
        const inferredVariant = variantParts.length > 0 ? variantParts.join(":") : null;
        const variants = new Set<string>(
          Array.isArray(raw.variants) ? raw.variants : []
        );
        const discovered = discoveredVariants.get(baseId);
        if (discovered) {
          for (const variant of discovered) {
            variants.add(variant);
          }
        }
        if (inferredVariant) {
          variants.add(inferredVariant);
        }

        normalizedModels.push({
          id,
          name: raw.name || id,
          description: raw.description || "",
          context_length: raw.context_length || 0,
          pricing: {
            prompt: raw.pricing?.prompt || "0",
            completion: raw.pricing?.completion || "0",
          },
          provider: raw.provider || id.split("/")[0] || "unknown",
          variants: Array.from(variants),
        });
      }
      setModels(normalizedModels);
    } catch (e) {
      console.error("Failed to load models:", e);
      setError("Failed to load models");
    } finally {
      setModelsLoading(false);
    }
  }, [apiKey]);

  // Enrich agents with pricing and default free variant when models load
  useEffect(() => {
    if (!models.length) return;
    setAgents((prev) => {
      let changed = false;
      const next = prev.map((agent) => {
        const model = models.find((m) => m.id === agent.modelId);
        if (!model) return agent;
        const updates: Partial<AgentConfig> = {};
        if (!agent.pricing && model.pricing) {
          updates.pricing = model.pricing;
        }
        if (!agent.variant && !agent.modelId.includes(":") && model.variants?.includes("free")) {
          updates.variant = "free";
        }
        if (Object.keys(updates).length === 0) return agent;
        changed = true;
        return { ...agent, ...updates };
      });
      return changed ? next : prev;
    });
  }, [models]);

  // Remove coding-only models from active agents (parity with mobile selector safeguards).
  useEffect(() => {
    if (agents.length === 0) return;
    const codingAgents = agents.filter((agent) =>
      isCodingOnlyModel({ id: agent.modelId, name: agent.displayName, description: "" })
    );
    if (codingAgents.length === 0) return;

    const removedNames = codingAgents.map((agent) => agent.displayName).join(", ");
    setAgents((prev) =>
      prev.filter(
        (agent) =>
          !isCodingOnlyModel({ id: agent.modelId, name: agent.displayName, description: "" })
      )
    );
    setToast({
      show: true,
      message: `Removed coding-only models: ${removedNames}`,
    });
  }, [agents]);

  const loadChats = useCallback(async () => {
    try {
      const res = await fetch("/api/chats");
      const data = await res.json();
      setChats(data.chats || []);
    } catch {
      setError("Failed to load chats");
    }
  }, []);

  // Load data when API key is available
  useEffect(() => {
    if (!apiKey) return;
    loadChats();
    loadModels();
    loadCredits();

    const creditsInterval = setInterval(loadCredits, 60000);
    return () => clearInterval(creditsInterval);
  }, [apiKey, loadChats, loadModels, loadCredits]);

  const loadChat = async (id: string) => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/chats/${id}`);
      if (!res.ok) throw new Error("Failed to load chat");
      const data = await res.json();
      if (data.chat) {
        // Transform messages to include usage data from DB fields
        const chatWithUsage = {
          ...data.chat,
          messages: data.chat.messages.map(
            (m: {
              promptTokens?: number;
              completionTokens?: number;
              totalTokens?: number;
              estimatedCost?: number;
              [key: string]: unknown;
            }) => ({
              ...m,
              usage:
                m.promptTokens != null
                  ? {
                    promptTokens: m.promptTokens,
                    completionTokens: m.completionTokens,
                    totalTokens: m.totalTokens,
                    estimatedCost: m.estimatedCost,
                  }
                  : undefined,
            })
          ),
        };
        setCurrentChat(chatWithUsage);
        setAgents(data.chat.agents || []);

        const savedUiState = readStoredChatUiState(data.chat.id);
        const fallbackMode: ProviderMode = data.chat.isWebUIChat ? "webui" : "api";
        const nextProviderMode = isProviderModeValue(savedUiState?.providerMode)
          ? savedUiState.providerMode
          : fallbackMode;

        const savedProviders = normalizeStoredWebUIProviders(
          savedUiState?.selectedWebUIProviders
        );
        const providersFromMessages = Array.from(
          new Set<WebUIProvider>(
            (data.chat.messages || [])
              .map((msg: { webUIProvider?: unknown }) => msg.webUIProvider)
              .filter(
                (provider: unknown): provider is WebUIProvider =>
                  typeof provider === "string" &&
                  ALL_WEBUI_PROVIDERS.includes(provider as WebUIProvider)
              )
          )
        );

        setPolicy(normalizeChatPolicy(data.chat.policy));
        setProviderMode(nextProviderMode);
        setSelectedWebUIProviders(
          savedProviders.length > 0 ? savedProviders : providersFromMessages
        );
      }
    } catch {
      setError("Failed to load chat");
    } finally {
      setIsLoading(false);
    }
  };

  const deleteChat = async (chatId: string, e?: React.MouseEvent | React.TouchEvent) => {
    e?.stopPropagation();
    setSingleDeleteModal({ open: true, chatId });
  };

  const createChat = async () => {
    try {
      const res = await fetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New Chat", policy: DEFAULT_POLICY }),
      });
      const data = await res.json();
      if (data.chat) {
        setChats((prev) => [data.chat, ...prev]);
        setCurrentChat(data.chat);
        setAgents([]);
        setPolicy(normalizeChatPolicy(data.chat.policy));
        setProviderMode("api");
        setSelectedWebUIProviders([]);
        if (window.innerWidth < 768) {
          setIsSidebarOpen(false);
        }
      }
    } catch {
      setError("Failed to create chat");
    }
  };

  useEffect(() => {
    const chatId = currentChat?.id;
    if (!chatId) return;
    writeStoredChatUiState(chatId, {
      providerMode,
      selectedWebUIProviders,
    });
  }, [currentChat?.id, providerMode, selectedWebUIProviders]);

  useEffect(() => {
    const chatId = currentChat?.id;
    if (!chatId) return;

    if (persistPolicyTimerRef.current) {
      clearTimeout(persistPolicyTimerRef.current);
    }

    persistPolicyTimerRef.current = setTimeout(() => {
      fetch(`/api/chats/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy }),
      })
        .then(async (res) => {
          if (!res.ok) {
            throw new Error(`Failed to persist policy (${res.status})`);
          }
          const data = await res.json();
          if (!data?.chat) return;

          setCurrentChat((prev) =>
            prev && prev.id === chatId
              ? { ...prev, policy: normalizeChatPolicy(data.chat.policy) }
              : prev
          );
          setChats((prev) =>
            prev.map((chat) =>
              chat.id === chatId
                ? { ...chat, updatedAt: data.chat.updatedAt ?? chat.updatedAt }
                : chat
            )
          );
        })
        .catch((err) => {
          console.warn("Failed to persist chat policy:", err);
        });
    }, 250);

    return () => {
      if (persistPolicyTimerRef.current) {
        clearTimeout(persistPolicyTimerRef.current);
      }
    };
  }, [currentChat?.id, policy]);



  const toggleModel = (modelId: string) => {
    if (agents.find((a) => a.modelId === modelId)) {
      setAgents((prev) => prev.filter((a) => a.modelId !== modelId));
    } else {
      const model = models.find((m) => m.id === modelId);
      if (!model) return;
      if (isCodingOnlyModel(model)) {
        setToast({
          show: true,
          message: "Coding-only models are not supported for chat. Please pick a chat model.",
        });
        return;
      }

      // Check if model is expensive (>$1 per million tokens)
      const inputCost = parseFloat(model.pricing.prompt) * 1000000;
      const outputCost = parseFloat(model.pricing.completion) * 1000000;
      const isExpensive = inputCost > 1 || outputCost > 1;

      if (isExpensive) {
        // Show toast warning instead of blocking confirm
        setToast({ show: true, message: `⚠️ This model costs $${inputCost.toFixed(2)}/$${outputCost.toFixed(2)} per 1M tokens` });
      }

      const name = model.name || modelId;
      const colors = AGENT_COLORS;
      const hasFreeVariant = model.variants?.includes("free");
      const defaultFreeVariant = !modelId.includes(":") && hasFreeVariant;
      const newAgent: AgentConfig = {
        modelId,
        displayName: name.split("/").pop() || name,
        systemPrompt:
          "Engage actively in discussions. Take clear positions when asked. Respond directly to what others say.",
        enabled: true,
        color: colors[agents.length % colors.length],
        // Default variant logic
        variant: defaultFreeVariant ? "free" : null,
        pricing: model.pricing, // Pass dynamic pricing from models API
        responseLength: policy.responseLength ?? 3,
      };
      setAgents((prev) => [...prev, newAgent]);
    }
  };

  const updateAgent = (index: number, updates: Partial<AgentConfig>) => {
    setAgents((prev) =>
      prev.map((curr, i) => (i === index ? { ...curr, ...updates } : curr))
    );
  };

  const removeAgent = (index: number) => {
    setAgents((prev) => prev.filter((_, i) => i !== index));
  };

  // Regenerate a specific agent's response
  const regenerateMessage = async (messageId: string, agentModelId: string) => {
    if (!currentChat || isLoading) return;

    try {
      // Delete the message from the backend
      const res = await fetch(`/api/chats/${currentChat.id}/messages/${messageId}`, {
        method: 'DELETE',
      });

      if (!res.ok) {
        throw new Error('Failed to delete message');
      }

      // Remove the message from local state
      setCurrentChat((prev) => prev ? {
        ...prev,
        messages: prev.messages.filter(m => m.id !== messageId),
      } : null);

      // Trigger a new response from the same agent
      await sendMessage(true, agentModelId);
    } catch (error) {
      console.error('Regenerate failed:', error);
      setToast({
        show: true,
        message: 'Failed to regenerate response',
      });
    }
  };

  const [showContinue, setShowContinue] = useState(false);
  const sendDisabled = !hasText && !isLoading;
  const micDisabled = !isSupported || isLoading;
  const visibleMessages = useMemo(
    () =>
      currentChat
        ? currentChat.messages.filter(
            (msg) => !msg.hidden || msg.content.startsWith("[Error:")
          )
        : [],
    [currentChat]
  );
  const hasVisibleMessages = visibleMessages.length > 0;

  const sendMessage = async (isContinue = false, forceAgentModelId?: string) => {
    // Rate limiting: don't allow new requests while one is in progress
    if (isLoading) {
      uiDebugLog('Request already in progress, ignoring');
      return;
    }

    if (!currentChat) return;
    if (!isContinue && !input.trim()) return;

    // Validation: require at least one agent (API mode) or provider (Web UI mode)
    if (providerMode === 'api' && agents.filter((a) => a.enabled).length === 0) {
      setToast({
        show: true,
        message: "Please select and enable at least one model",
      });
      return;
    }
    if (providerMode === 'webui' && selectedWebUIProviders.length === 0) {
      setToast({
        show: true,
        message: "Please select at least one Web UI provider (ChatGPT, Claude, or Gemini)",
      });
      return;
    }

    if (providerMode === 'api') {
      const spendLimit = dailySpendLimitRef.current;
      if (typeof spendLimit === "number") {
        const spentToday = getDailySpend();
        if (spentToday >= spendLimit) {
          setDailySpend(spentToday);
          setToast({
            show: true,
            message: `Daily spend cap ($${spendLimit.toFixed(2)}) reached. Update it in Settings to continue.`,
          });
          return;
        }
      }
    }

    const userMessageContent = isContinue ? null : input.trim();

    // Create attachment data from attached file (for image persistence)
    // Note: attachedFile.preview is an object URL which won't persist
    // We need to read the file content directly for database storage
    let attachmentForMessage: { name: string; type: string; dataUrl?: string } | undefined = undefined;

    if (userMessageContent) {

      if (attachedFile) {
        // Create the basic attachment object
        attachmentForMessage = {
          name: attachedFile.file.name,
          type: attachedFile.file.type,
          dataUrl: attachedFile.preview, // Use object URL for now (temp display)
        };

        // Async convert to base64 for database storage
        if (attachedFile.file.type.startsWith('image/')) {
          const reader = new FileReader();
          reader.onload = async (e) => {
            const base64DataUrl = e.target?.result as string;
            // Update the message in state with proper base64
            setCurrentChat((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                messages: prev.messages.map((m) =>
                  m.speakerType === 'user' && m.attachment?.name === attachedFile.file.name
                    ? { ...m, attachment: { ...m.attachment, dataUrl: base64DataUrl } }
                    : m
                ),
              };
            });

            // Also save to database with the base64 data
            const roundIndex = (currentChat.messages.length > 0
              ? Math.max(...currentChat.messages.map((m) => m.roundIndex))
              : 0) + 1;
            try {
              await fetch('/api/webui-message', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chatId: currentChat.id,
                  speakerType: 'user',
                  content: userMessageContent,
                  roundIndex,
                  attachment: {
                    name: attachedFile.file.name,
                    type: attachedFile.file.type,
                    dataUrl: base64DataUrl,
                  },
                }),
              });
            } catch (err) {
              console.error('Failed to save user message with attachment:', err);
            }
          };
          reader.readAsDataURL(attachedFile.file);
        }
      }

      const optimisticUserMessage: ChatMessage = {
        id: `temp-${Date.now()}`,
        chatId: currentChat.id,
        speakerType: "user",
        agentId: null,
        content: userMessageContent,
        createdAt: new Date(),
        roundIndex:
          currentChat.messages.length > 0
            ? Math.max(...currentChat.messages.map((m) => m.roundIndex)) + 1
            : 1,
        hidden: false,
        attachment: attachmentForMessage,
      };

      setCurrentChat((prev) =>
        prev
          ? {
            ...prev,
            messages: [...prev.messages, optimisticUserMessage],
          }
          : null
      );

      setInput("");

      // Auto-rename chat if this is the first message and title is still "New Chat"
      if (currentChat.title === "New Chat" && currentChat.messages.length === 0) {
        // Generate title from first 50 chars of message, cut at word boundary
        const generateTitle = (text: string) => {
          const maxLen = 50;
          if (text.length <= maxLen) return text;
          const cut = text.substring(0, maxLen);
          const lastSpace = cut.lastIndexOf(' ');
          return (lastSpace > 20 ? cut.substring(0, lastSpace) : cut) + '...';
        };

        const newTitle = generateTitle(userMessageContent);

        // Update chat title in background (don't await)
        fetch(`/api/chats/${currentChat.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': "application/json" },
          body: JSON.stringify({ title: newTitle }),
        }).then(() => {
          // Update local state
          setCurrentChat(prev => prev ? { ...prev, title: newTitle } : null);
          setChats(prev => prev.map(c => c.id === currentChat.id ? { ...c, title: newTitle } : c));
        }).catch(() => {
          // Silently fail - not critical
        });
      }
    }

    setIsLoading(true);
    setShowContinue(false);
    clearTypingState('new request started');

    // =====================
    if (providerMode === 'webui' && selectedWebUIProviders.length > 0) {
      try {
        const enabledProviders = selectedWebUIProviders;

        // Save user message to database for Web UI chats
        // Note: If there's an attachment, saving happens async in FileReader callback above
        if (userMessageContent && !attachmentForMessage) {
          const roundIndex = getNextRoundIndex(currentChat.messages);
          saveWebUIMessage({
            chatId: currentChat.id,
            speakerType: "user",
            content: userMessageContent,
            roundIndex,
          }).catch((err) => console.error("Failed to save user message:", err));
        }

        const {
          userMessageCount,
          isNewConversation,
          lastRoundResponses,
          lastUserMessageContent,
          currentUserMessage,
          isUserInput,
          baseRoundIndex,
        } = getWebUIConversationContext(currentChat.messages, userMessageContent);

        const getMessageLengthHint = (provider: WebUIProvider) => {
          const baseLength = resolveResponseLengthLevel({
            globalLevel: policy.responseLength,
            mode: 'global',
          });
          const agentMatch = policy.responseLengthMode === 'perAgent'
            ? findMatchingAgentForProvider(provider, agents)
            : null;
          const level = resolveResponseLengthLevel({
            globalLevel: baseLength,
            mode: policy.responseLengthMode,
            perAgentLevel: agentMatch?.responseLength,
          });
          return buildWebUIMessageLengthHint(level);
        };
        const newConversationProviders = new Set<WebUIProvider>();
        const isPipelineMode =
          policy.mode === 'council' ||
          policy.mode === 'divergeConverge' ||
          policy.mode === 'redTeam' ||
          policy.mode === 'courtroom' ||
          policy.mode === 'tournament';

        const buildWebUIPrompt = (
          provider: WebUIProvider,
          body: string,
          options?: { includeRoleHeader?: boolean; includeLengthHint?: boolean }
        ) => {
          const includeRoleHeader = options?.includeRoleHeader ?? true;
          const includeLengthHint = options?.includeLengthHint ?? true;
          const blocks: string[] = [];

          if (includeRoleHeader) {
            blocks.push(buildWebUIRoleHeader(provider, enabledProviders));
          }
          if (includeLengthHint) {
            const messageLengthHint = getMessageLengthHint(provider);
            if (messageLengthHint) {
              blocks.push(messageLengthHint);
            }
          }
          blocks.push(body);
          return blocks.join("\n\n");
        };

        const appendWebUIAgentMessage = async (
          provider: WebUIProvider,
          content: string,
          stageLabel?: string
        ) => {
          const providerName = getWebUIProviderDisplayName(provider);
          const providerColor = getWebUIProviderColor(provider);
          const message = buildWebUIAgentMessage({
            chatId: currentChat.id,
            provider,
            providerName,
            providerColor,
            content,
            roundIndex: baseRoundIndex,
            stageLabel,
          });

          setCurrentChat((prev) => prev ? {
            ...prev,
            isWebUIChat: true,
            messages: [...prev.messages, message],
          } : null);

          await saveWebUIMessage({
            chatId: currentChat.id,
            speakerType: "agent",
            content: message.content,
            roundIndex: message.roundIndex,
            provider,
            providerName,
            providerColor,
          }).catch((err) => console.error("Failed to save Web UI message:", err));

          return message;
        };

        const sendWebUIPrompt = async (
          provider: WebUIProvider,
          prompt: string,
          options?: { attachment?: File | null; isNewConversation?: boolean }
        ) => {
          const attachment = options?.attachment ?? null;
          const isNewConversationFlag = options?.isNewConversation ?? false;
          if (attachment) {
            return await sendMessageWithPuppeteerAttachment(
              provider,
              prompt,
              attachment,
              undefined,
              isNewConversationFlag
            );
          }
          return await sendMessageWithPuppeteer(
            provider,
            prompt,
            undefined,
            isNewConversationFlag
          );
        };

        const runParallelStage = async (
          providers: WebUIProvider[],
          buildBody: (provider: WebUIProvider) => string,
          stageLabel: string,
          options?: {
            attachment?: File | null;
            isNewConversation?: boolean;
            includeRoleHeader?: boolean;
            includeLengthHint?: boolean;
          }
        ) => {
          const responses = await Promise.all(
            providers.map(async (provider) => {
              const prompt = buildWebUIPrompt(provider, buildBody(provider), {
                includeRoleHeader: options?.includeRoleHeader,
                includeLengthHint: options?.includeLengthHint,
              });
              const useAttachment = options?.attachment ?? null;
              const isNewChat = options?.isNewConversation && !newConversationProviders.has(provider);
              if (isNewChat) {
                newConversationProviders.add(provider);
              }
              const response = await sendWebUIPrompt(provider, prompt, {
                attachment: useAttachment,
                isNewConversation: isNewChat,
              });
              const content = response.success
                ? response.content
                : `[Error: ${response.error || 'Unknown error'}]`;
              await appendWebUIAgentMessage(provider, content, stageLabel);
              return {
                provider,
                displayName: getWebUIProviderDisplayName(provider),
                content,
              };
            })
          );
          const ordered = providers
            .map((provider) => responses.find((r) => r.provider === provider))
            .filter(Boolean) as Array<{ provider: WebUIProvider; displayName: string; content: string }>;
          return ordered;
        };

        const runSingleStage = async (
          provider: WebUIProvider,
          body: string,
          stageLabel: string,
          options?: {
            attachment?: File | null;
            isNewConversation?: boolean;
            includeRoleHeader?: boolean;
            includeLengthHint?: boolean;
          }
        ) => {
          const prompt = buildWebUIPrompt(provider, body, {
            includeRoleHeader: options?.includeRoleHeader,
            includeLengthHint: options?.includeLengthHint,
          });
          const isNewChat = options?.isNewConversation && !newConversationProviders.has(provider);
          if (isNewChat) {
            newConversationProviders.add(provider);
          }
          const response = await sendWebUIPrompt(provider, prompt, {
            attachment: options?.attachment,
            isNewConversation: isNewChat,
          });
          const content = response.success
            ? response.content
            : `[Error: ${response.error || 'Unknown error'}]`;
          await appendWebUIAgentMessage(provider, content, stageLabel);
          return content;
        };

        if (isPipelineMode) {
          const originalQuery = currentUserMessage || lastUserMessageContent || '(Continue the discussion)';
          const attachmentForStage = attachedFile?.file ?? null;

          const setStageTyping = (label: string, count?: number) => {
            setTypingAgent({
              displayName: count ? `${label} (${count} AIs)` : label,
              color: '#6b7280',
            });
          };

          if (policy.mode === 'council') {
            setStageTyping('Council: First opinions', enabledProviders.length);
            const opinions = await runParallelStage(
              enabledProviders,
              () => `## User Query\n${originalQuery}\n\n## Task\nProvide your best answer independently. Do not reference other AIs.`,
              'Council Opinion',
              { attachment: attachmentForStage, isNewConversation }
            );

            if (attachmentForStage) setAttachedFile(null);

            const candidateLabels = opinions.map((_, idx) => `Candidate ${String.fromCharCode(65 + idx)}`);

            setStageTyping('Council: Peer review', enabledProviders.length);
            const reviews = await runParallelStage(
              enabledProviders,
              (provider) => {
                const reviewer = getWebUIProviderDisplayName(provider);
                return buildCouncilReviewPrompt({
                  reviewerName: reviewer,
                  originalQuery,
                  candidateResponses: opinions.map((opinion, idx) => ({
                    label: candidateLabels[idx],
                    content: opinion.content,
                  })),
                });
              },
              'Council Review'
            );

            const chairman =
              findProviderForAgentModelId(policy.councilSettings?.chairmanModelId, enabledProviders, agents) ||
              enabledProviders[0];
            const rankingsText = reviews.map((r) => r.content).join('\n\n---\n\n');

            setStageTyping('Council: Final synthesis');
            await runSingleStage(
              chairman,
              buildCouncilChairmanPrompt({
                chairmanName: getWebUIProviderDisplayName(chairman),
                originalQuery,
                memberResponses: opinions.map((opinion) => ({
                  label: opinion.displayName,
                  content: opinion.content,
                })),
                rankingsText,
              }),
              'Council Final'
            );
          } else if (policy.mode === 'divergeConverge') {
            setStageTyping('Diverge: Independent responses', enabledProviders.length);
            const diverge = await runParallelStage(
              enabledProviders,
              () => `## User Query\n${originalQuery}\n\n## Task\nRespond independently in the Diverge phase. Do not reference other agents' answers.`,
              'Diverge',
              { attachment: attachmentForStage, isNewConversation }
            );

            if (attachmentForStage) setAttachedFile(null);

            const synthProvider =
              findProviderForAgentModelId(policy.divergeConvergeSettings?.synthesizerModelId, enabledProviders, agents) ||
              enabledProviders[0];

            setStageTyping('Converge: Synthesis');
            await runSingleStage(
              synthProvider,
              buildConvergeSynthesisPrompt({
                synthesizerName: getWebUIProviderDisplayName(synthProvider),
                originalQuery,
                independentResponses: diverge.map((response) => ({
                  label: response.displayName,
                  content: response.content,
                })),
              }),
              'Synthesis'
            );
          } else if (policy.mode === 'redTeam') {
            const builder =
              findProviderForAgentModelId(policy.redTeamSettings?.builderModelId, enabledProviders, agents) ||
              enabledProviders[0];
            const redTeam =
              findProviderForAgentModelId(policy.redTeamSettings?.redTeamModelId, enabledProviders, agents) ||
              enabledProviders[1] ||
              builder;
            const judge =
              findProviderForAgentModelId(policy.redTeamSettings?.judgeModelId, enabledProviders, agents) ||
              enabledProviders[2] ||
              null;
            const intensity = Math.max(1, Math.min(5, policy.redTeamSettings?.intensity ?? 3));

            setStageTyping('Red Team: Builder');
            const builderSolution = await runSingleStage(
              builder,
              buildRedTeamBuilderPrompt(getWebUIProviderDisplayName(builder), originalQuery),
              'Builder',
              { attachment: attachmentForStage, isNewConversation }
            );

            if (attachmentForStage) setAttachedFile(null);

            setStageTyping('Red Team: Critique');
            const critique = await runSingleStage(
              redTeam,
              buildRedTeamCritiquePrompt({
                redTeamName: getWebUIProviderDisplayName(redTeam),
                intensity,
                originalQuery,
                builderSolution,
              }),
              'Red Team Critique'
            );

            setStageTyping('Red Team: Revision');
            const revised = await runSingleStage(
              builder,
              buildRedTeamRevisionPrompt({
                builderName: getWebUIProviderDisplayName(builder),
                originalQuery,
                builderSolution,
                critique,
              }),
              'Revised Solution'
            );

            if (judge) {
              setStageTyping('Red Team: Judge');
              await runSingleStage(
                judge,
                buildRedTeamJudgePrompt({
                  judgeName: getWebUIProviderDisplayName(judge),
                  originalQuery,
                  revisedSolution: revised || builderSolution,
                }),
                'Judge Verdict'
              );
            }
          } else if (policy.mode === 'courtroom') {
            const witness =
              findProviderForAgentModelId(policy.courtroomSettings?.witnessModelId, enabledProviders, agents) ||
              enabledProviders[0];
            const defense =
              findProviderForAgentModelId(policy.courtroomSettings?.defenseModelId, enabledProviders, agents) ||
              enabledProviders[1] ||
              witness;
            const prosecutor =
              findProviderForAgentModelId(policy.courtroomSettings?.prosecutorModelId, enabledProviders, agents) ||
              enabledProviders[2] ||
              defense;
            const judge =
              findProviderForAgentModelId(policy.courtroomSettings?.judgeModelId, enabledProviders, agents) ||
              enabledProviders[3] ||
              prosecutor;
            const strictness = Math.max(1, Math.min(5, policy.courtroomSettings?.strictness ?? 3));

            setStageTyping('Courtroom: Witness');
            const facts = await runSingleStage(
              witness,
              buildCourtroomWitnessPrompt(getWebUIProviderDisplayName(witness), originalQuery),
              'Witness',
              { attachment: attachmentForStage, isNewConversation }
            );

            if (attachmentForStage) setAttachedFile(null);

            setStageTyping('Courtroom: Defense');
            const defenseArg = await runSingleStage(
              defense,
              buildCourtroomDefensePrompt(getWebUIProviderDisplayName(defense), facts),
              'Defense'
            );

            setStageTyping('Courtroom: Prosecution');
            const prosecutionArg = await runSingleStage(
              prosecutor,
              buildCourtroomProsecutionPrompt(
                getWebUIProviderDisplayName(prosecutor),
                facts,
                defenseArg
              ),
              'Prosecution'
            );

            setStageTyping('Courtroom: Defense Rebuttal');
            const defenseRebuttal = await runSingleStage(
              defense,
              buildCourtroomDefenseRebuttalPrompt(
                getWebUIProviderDisplayName(defense),
                prosecutionArg
              ),
              'Defense Rebuttal'
            );

            setStageTyping('Courtroom: Prosecution Rebuttal');
            const prosecutionRebuttal = await runSingleStage(
              prosecutor,
              buildCourtroomProsecutionRebuttalPrompt(
                getWebUIProviderDisplayName(prosecutor),
                defenseRebuttal
              ),
              'Prosecution Rebuttal'
            );

            setStageTyping('Courtroom: Judge');
            await runSingleStage(
              judge,
              buildCourtroomJudgePrompt({
                judgeName: getWebUIProviderDisplayName(judge),
                strictness,
                facts,
                defenseArgument: defenseArg,
                prosecutionArgument: prosecutionArg,
                defenseRebuttal,
                prosecutionRebuttal,
              }),
              'Judge Verdict'
            );
          } else if (policy.mode === 'tournament') {
            const judge =
              findProviderForAgentModelId(policy.tournamentSettings?.judgeModelId, enabledProviders, agents) ||
              enabledProviders[0];
            const participants = enabledProviders.filter((provider) => provider !== judge);
            if (participants.length === 0) {
              setToast({ show: true, message: 'Tournament requires at least one non-judge AI.' });
              setTypingAgent(null);
              setShowContinue(true);
              return;
            }

            setStageTyping('Tournament: Round 1 Ideas', participants.length);
            const firstRoundResponses = await runParallelStage(
              participants,
              () =>
                buildTournamentIdeasPrompt({
                  originalQuery,
                }),
              'Tournament Round 1',
              { attachment: attachmentForStage, isNewConversation }
            );

            if (attachmentForStage) setAttachedFile(null);

            const validSubmissions = firstRoundResponses
              .filter((response) => response.content.trim().length > 0 && !response.content.startsWith('[Error:'))
              .map((response) => ({
                label: response.displayName,
                content: response.content.trim(),
              }));

            if (validSubmissions.length === 0) {
              setToast({ show: true, message: 'Tournament: no valid ideas were generated.' });
              setTypingAgent(null);
              setShowContinue(true);
              return;
            }

            setStageTyping('Tournament: Judge Ranking');
            const judgeRanking = await runSingleStage(
              judge,
              buildTournamentJudgePrompt({
                originalQuery,
                submissions: validSubmissions,
              }),
              'Tournament Judge Ranking',
              { isNewConversation }
            );

            const judgeRankingText = judgeRanking?.trim() || '[No ranking returned by judge]';

            setStageTyping('Tournament: Follow-up', participants.length);
            await runParallelStage(
              participants,
              (provider) => {
                const speakerName = getWebUIProviderDisplayName(provider);
                const otherIdeas = validSubmissions.filter((item) => item.label !== speakerName);
                return buildTournamentFollowUpPrompt({
                  speakerName,
                  originalQuery,
                  firstRoundSubmissions: otherIdeas.length > 0 ? otherIdeas : validSubmissions,
                  judgeRanking: judgeRankingText,
                });
              },
              'Tournament Follow-up',
              {
                isNewConversation,
                includeLengthHint: false,
              }
            );
          }

          setTypingAgent(null);
          setShowContinue(true);
          return;
        }

        // Determine number of rounds based on mode
        const totalRounds = policy.mode === 'nRoundsThenPause' ? policy.roundLimit : 1;
        let currentRoundMessages: ChatMessage[] = []; // Track messages from current round for context

        // Run multiple rounds if in nRoundsThenPause mode
        for (let round = 1; round <= totalRounds; round++) {
          uiDebugLog(`[Web UI] Starting round ${round} of ${totalRounds}`);

          const selectionHistory = buildWebUISelectionHistory(
            currentChat.messages,
            userMessageContent,
            currentRoundMessages
          );
          let activeProviders = enabledProviders;
          if (policy.agentOrder === 'natural') {
            activeProviders = selectWebUIProvidersNatural(
              enabledProviders,
              agents,
              selectionHistory,
              userMessageContent,
              isUserInput,
              uiDebugLog
            );
            uiDebugLog(`[Web UI] Natural mode selected ${activeProviders.length} provider(s): ${activeProviders.map(getWebUIProviderDisplayName).join(', ')}`);
          } else if (policy.agentOrder === 'pooled') {
            const pooled = selectWebUIProviderPooled(enabledProviders, selectionHistory);
            activeProviders = pooled ? [pooled] : enabledProviders.slice(0, 1);
            uiDebugLog(`[Web UI] Pooled mode selected: ${activeProviders.map(getWebUIProviderDisplayName).join(', ')}`);
          }
          if (activeProviders.length === 0) {
            activeProviders = enabledProviders;
          }

          // Show typing indicator with round info
          setTypingAgent({
            displayName: totalRounds > 1
              ? `Round ${round}/${totalRounds}: ${activeProviders.length} AIs`
              : activeProviders.length > 1
                ? `${activeProviders.length} AIs`
                : getWebUIProviderDisplayName(activeProviders[0]),
            color: '#6b7280',
          });

          // Build messages for all providers
          const providerTasks = activeProviders.map(provider => {
            const providerName = getWebUIProviderDisplayName(provider);
            const roleHeader = buildWebUIRoleHeader(provider, enabledProviders);
            const messageLengthHint = getMessageLengthHint(provider);

            // Get PREVIOUS session's AI replies (from before this message send)
            const previousRoundAIReplies = lastRoundResponses
              .filter(m => m.agentId !== provider)
              .map(m => `${m.agent?.displayName || m.agentId}: ${m.content}`)
              .join('\n\n');
            const othersReplies = currentRoundMessages
              .filter(m => m.agentId !== provider)
              .map(m => `${m.agent?.displayName || m.agentId}: ${m.content}`)
              .join('\n\n');
            const fullMessage = buildWebUIRoundPrompt({
              round,
              roleHeader,
              messageLengthHint,
              userMessageCount,
              currentUserMessage,
              previousRoundAIReplies,
              lastUserMessageContent,
              othersReplies,
            });

            return {
              provider,
              providerName,
              fullMessage,
              color: getWebUIProviderColor(provider),
            };
          });

          // Execute all provider calls in parallel
          // When there's an attachment, ALL providers receive it
          const fileForProviders = round === 1 && attachedFile ? attachedFile.file : null;
          const roundIndex = baseRoundIndex + round - 1;
          const roundMessagesByProvider = new Map<WebUIProvider, ChatMessage>();

          await Promise.all(
            providerTasks.map(async (task, idx) => {
              let content = '';
              try {
                // Use attachment function for ALL providers when file is attached
                const response = fileForProviders
                  ? await sendMessageWithPuppeteerAttachment(
                    task.provider,
                    task.fullMessage,
                    fileForProviders,
                    undefined,
                    isNewConversation && idx === 0 // Only first starts new conversation
                  )
                  : await sendMessageWithPuppeteer(
                    task.provider,
                    task.fullMessage,
                    undefined,
                    isNewConversation && round === 1
                  );
                content = response.success
                  ? response.content
                  : `[Error: ${response.error || 'Unknown error'}]`;
              } catch (error) {
                content = `[Error: ${error instanceof Error ? error.message : 'Unknown error'}]`;
              }

              const message = buildWebUIAgentMessage({
                chatId: currentChat.id,
                provider: task.provider,
                providerName: task.providerName,
                providerColor: task.color,
                content,
                roundIndex,
              });
              roundMessagesByProvider.set(task.provider, message);

              // Stream each provider response into the UI as soon as it arrives.
              setCurrentChat((prev) => prev ? {
                ...prev,
                isWebUIChat: true,
                messages: [...prev.messages, message],
              } : null);

              await saveWebUIMessage({
                chatId: currentChat.id,
                speakerType: "agent",
                content: message.content,
                roundIndex: message.roundIndex,
                provider: message.agentId as WebUIProvider,
                providerName: message.agent?.displayName || "Agent",
                providerColor: message.agent?.color || "#888888",
              }).catch((err) => console.error("Failed to save Web UI message:", err));
            })
          );

          // Clear attachment after first round
          if (round === 1 && attachedFile) {
            setAttachedFile(null);
          }

          // Preserve provider order for next-round context construction.
          currentRoundMessages = activeProviders
            .map((provider) => roundMessagesByProvider.get(provider))
            .filter(Boolean) as ChatMessage[];
        }

        setTypingAgent(null);
        setShowContinue(true);
      } catch (error) {
        console.error('Web UI mode error:', error);
        setToast({
          show: true,
          message: `Web UI error: ${error instanceof Error ? error.message : 'Unknown error'}`,
        });
      } finally {
        setIsLoading(false);
        setTypingAgent(null);
      }
      return; // Exit early - don't continue to API mode
    }

    // =====================
    // API MODE HANDLING
    // =====================
    // Cancel any previous request and register a new one
    const abortController = requestRegistry.register('sendMessage');

    try {
      // Generate idempotency key to prevent duplicate message creation on retry
      const idempotencyKey = `msg_${currentChat.id}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

      const res = await fetch("/api/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Idempotency-Key": idempotencyKey,
          ...(apiKey && { "X-OpenRouter-Key": apiKey }),
        },
        body: JSON.stringify({
          chatId: currentChat.id,
          userMessage: userMessageContent,
          selectedAgents: agents,
          policy: policy,
          ...(forceAgentModelId && { forceAgentModelId }),
        }),
        signal: abortController.signal, // Enable cancellation
      });

      if (!res.ok) throw new Error("Failed to start chat stream");
      if (!res.body) throw new Error("No response body");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let done = false;
      let buffer = "";

      while (!done) {
        const { value, done: streamDone } = await reader.read();
        done = streamDone;
        buffer += decoder.decode(value, { stream: true });

        // Split by double newline to get complete SSE events
        const events = buffer.split("\n\n");
        // Keep the last incomplete chunk in the buffer
        buffer = events.pop() || "";

        for (const eventBlock of events) {
          if (!eventBlock.trim()) continue;

          // Parse the SSE event format: "event: <type>\ndata: <json>"
          const lines = eventBlock.split("\n");
          let eventType = "";
          let dataStr = "";

          for (const line of lines) {
            if (line.startsWith("event: ")) {
              eventType = line.slice(7).trim();
            } else if (line.startsWith("data: ")) {
              dataStr = line.slice(6);
            }
          }

          if (!dataStr || dataStr === "[DONE]") continue;

          uiDebugLog(
            `[SSE] Received event: ${eventType}`,
            dataStr.substring(0, 100)
          );

          try {
            const data = JSON.parse(dataStr);

            // Handle user message confirmation (replace optimistic message with real one)
            if (eventType === "user_confirmed") {
              setCurrentChat((prev) => {
                if (!prev) return null;
                // Find and replace the optimistic user message with the confirmed one
                const messages = prev.messages.map((m) => {
                  if (m.id.startsWith("temp-") && m.speakerType === "user") {
                    return {
                      ...m,
                      id: data.id,
                      createdAt: new Date(),
                    };
                  }
                  return m;
                });
                return { ...prev, messages };
              });
            }
            // Handle agent starting to respond (show typing indicator)
            else if (eventType === "agent_start") {
              const agentId =
                typeof data.agentId === "string" && data.agentId.length > 0
                  ? data.agentId
                  : typeof data.displayName === "string"
                    ? data.displayName
                    : "";
              const displayName =
                typeof data.displayName === "string" && data.displayName.length > 0
                  ? data.displayName
                  : "Model";
              const color =
                typeof data.color === "string" && data.color.length > 0
                  ? data.color
                  : "#6b7280";

              markAgentTyping(agentId, displayName, color);
              uiDebugLog(`Agent ${displayName} is responding...`);
            }
            else if (eventType === "agent_token") {
              const agentId = data.agentId;
              const content = typeof data.content === "string" ? data.content : "";
              if (agentId && content) {
                scheduleStreamingUpdate(agentId, content);
              }
            }
            // Handle agent message
            else if (
              eventType === "agent_message" ||
              eventType === "agent_error"
            ) {
              const messageData: ChatMessage = {
                id: data.id,
                chatId: data.chatId || currentChat?.id || "",
                speakerType: "agent",
                agentId: data.agentId,
                content: data.content,
                reasoning: typeof data.reasoning === "string" ? data.reasoning : null,
                createdAt: new Date(),
                roundIndex: data.roundIndex,
                hidden: data.hidden || false,
                agent: data.agent
                  ? {
                    id: data.agentId,
                    displayName: data.agent.displayName,
                    modelId: data.agent.modelId || "",
                    color: data.agent.color,
                  }
                  : undefined,
                usage: data.usage
                  ? {
                    promptTokens: data.usage.promptTokens,
                    completionTokens: data.usage.completionTokens,
                    totalTokens: data.usage.totalTokens,
                    estimatedCost: data.usage.estimatedCost,
                  }
                  : undefined,
              };

              setCurrentChat((prev) => {
                if (!prev) return null;

                const messagesWithoutStreaming = prev.messages.filter(
                  (m) => !(m.id.startsWith("streaming-") && m.agentId === messageData.agentId)
                );
                const existingMessageIndex = messagesWithoutStreaming.findIndex(
                  (m) => m.id === messageData.id
                );

                let messages = [...messagesWithoutStreaming];
                if (existingMessageIndex >= 0) {
                  messages[existingMessageIndex] = {
                    ...messages[existingMessageIndex],
                    ...messageData,
                  };
                } else {
                  messages.push(messageData);
                }

                messages = messages.filter(
                  (m, idx, arr) => arr.findIndex(other => other.id === m.id) === idx
                );

                return { ...prev, messages };
              });
              if (messageData.agentId) {
                flushStreamingUpdate(messageData.agentId, { applyPendingContent: false });
                markAgentDoneTyping(messageData.agentId);
              }
              if (eventType === "agent_message" && messageData.usage?.estimatedCost && messageData.usage.estimatedCost > 0) {
                if (!recordedSpendRef.current.has(messageData.id)) {
                  recordedSpendRef.current.add(messageData.id);
                  const newTotal = addDailySpend(messageData.usage.estimatedCost);
                  setDailySpend(newTotal);
                  const spendLimit = dailySpendLimitRef.current;
                  if (typeof spendLimit === "number" && newTotal >= spendLimit) {
                    stopInFlight(`Daily spend cap ($${spendLimit.toFixed(2)}) reached. Stopping.`);
                  }
                }
              }
            }
            // Handle errors
            else if (eventType === "error") {
              setError(data.error);
              setIsLoading(false);
              clearTypingState(`server error event: ${String(data.error ?? 'unknown')}`);
            }
            else if (eventType === "retry") {
              const attempt = typeof data.attempt === "number" ? data.attempt : null;
              const maxRetries = typeof data.maxRetries === "number" ? data.maxRetries : null;
              const totalAttempts = maxRetries !== null ? maxRetries + 1 : null;
              const delaySeconds = typeof data.delayMs === "number"
                ? Math.max(1, Math.round(data.delayMs / 1000))
                : null;
              const displayName = data.displayName || "model";
              const attemptLabel = attempt !== null
                ? totalAttempts !== null
                  ? `${attempt}/${totalAttempts}`
                  : `${attempt}`
                : "";
              const statusLabel = data.status ? ` (HTTP ${data.status})` : "";
              const delayLabel = delaySeconds ? ` in ${delaySeconds}s` : "";
              setToast({
                show: true,
                message: `Retrying ${displayName}${attemptLabel ? ` (${attemptLabel})` : ""}${statusLabel}${delayLabel}. This may use extra tokens.`,
              });
            }
            // Handle completion
            else if (eventType === "done") {
              if (data.showContinue) {
                setShowContinue(true);

                // Auto-continue logic
                const autoContinueSettings = policy.autoContinue;
                if (autoContinueSettings?.enabled && providerMode === 'api') {
                  const newRoundCount = autoContinueRounds + 1;
                  const maxRounds = autoContinueSettings.maxRounds ?? 10;
                  const isEndless = autoContinueSettings.endless ?? false;

                  // Check if we should continue
                  if (isEndless || newRoundCount < maxRounds) {
                    setAutoContinueRounds(newRoundCount);

                    // Start countdown
                    const delaySeconds = autoContinueSettings.delaySeconds ?? 5;
                    setAutoContinueCountdown(delaySeconds);

                    // Countdown interval
                    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
                    countdownIntervalRef.current = setInterval(() => {
                      setAutoContinueCountdown(prev => {
                        if (prev && prev > 1) return prev - 1;
                        return null;
                      });
                    }, 1000);

                    // Schedule auto-continue
                    if (autoContinueTimerRef.current) clearTimeout(autoContinueTimerRef.current);
                    autoContinueTimerRef.current = setTimeout(() => {
                      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
                      setAutoContinueCountdown(null);
                      // Trigger continue
                      sendMessage(true);
                    }, delaySeconds * 1000);

                    uiDebugLog(`[AutoContinue] Round ${newRoundCount}/${isEndless ? '∞' : maxRounds}, next in ${delaySeconds}s`);
                  } else {
                    // Max rounds reached
                    uiDebugLog(`[AutoContinue] Max rounds (${maxRounds}) reached, stopping`);
                    setAutoContinueRounds(0);
                  }
                }
              }
              setIsLoading(false);
              clearTypingState('done event received');
            }
            // ========== COUNCIL MODE EVENTS ==========
            // Handle Council stage transitions
            else if (eventType === "council_stage") {
              uiDebugLog(`[Council] Stage ${data.current}/${data.total}: ${data.stage}`);
              // Could update UI state for progress indicator here
            }
            // Handle Council stage completion
            else if (eventType === "council_stage_complete") {
              uiDebugLog(`[Council] Stage ${data.stage} complete with ${data.count} responses`);
            }
            // Handle Council review result
            else if (eventType === "council_review") {
              const messageData: ChatMessage = {
                id: data.id,
                chatId: currentChat?.id || "",
                speakerType: "agent",
                agentId: data.reviewerAgentId,
                content: data.content,
                reasoning: typeof data.reasoning === "string" ? data.reasoning : null,
                createdAt: new Date(),
                roundIndex: 0,
                hidden: false,
                agent: {
                  id: data.reviewerAgentId,
                  displayName: data.reviewerDisplayName + " (Review)",
                  modelId: "",
                  color: "#9333ea", // Purple for reviews
                },
                usage: data.usage ? {
                  promptTokens: data.usage.promptTokens,
                  completionTokens: data.usage.completionTokens,
                  totalTokens: data.usage.totalTokens,
                  estimatedCost: data.usage.estimatedCost,
                } : undefined,
              };

              setCurrentChat((prev) => {
                if (!prev) return null;
                return { ...prev, messages: [...prev.messages, messageData] };
              });
              markAgentDoneTyping(data.reviewerAgentId);
            }
            // Handle Council final response
            else if (eventType === "council_final") {
              const messageData: ChatMessage = {
                id: data.id,
                chatId: currentChat?.id || "",
                speakerType: "agent",
                agentId: data.chairmanAgentId,
                content: `**👑 Final Council Answer**\n\n${data.content}`,
                reasoning: typeof data.reasoning === "string" ? data.reasoning : null,
                createdAt: new Date(),
                roundIndex: 0,
                hidden: false,
                agent: data.agent ? {
                  id: data.agent.id,
                  displayName: data.chairmanDisplayName + " (Chairman)",
                  modelId: data.agent.modelId || "",
                  color: "#eab308", // Gold for chairman
                } : undefined,
                usage: data.usage ? {
                  promptTokens: data.usage.promptTokens,
                  completionTokens: data.usage.completionTokens,
                  totalTokens: data.usage.totalTokens,
                  estimatedCost: data.usage.estimatedCost,
                } : undefined,
              };

              setCurrentChat((prev) => {
                if (!prev) return null;
                return { ...prev, messages: [...prev.messages, messageData] };
              });
              markAgentDoneTyping(data.chairmanAgentId);
            }
            // Handle Council complete
            else if (eventType === "council_complete") {
              uiDebugLog(`[Council] Complete! ${data.stages} stages, ${data.opinions} opinions, ${data.reviews} reviews`);
            }
          } catch (e) {
            console.error("Error parsing SSE:", e, "Data:", dataStr);
          }
        }
      }
    } catch (e) {
      // Handle cancelled requests gracefully
      if (e instanceof Error && e.name === 'AbortError') {
        uiDebugLog('Request cancelled');
        setIsLoading(false);
        clearTypingState('request aborted');
        stopAutoContinue();
        return;
      }

      console.error(e);
      setError(getUserFriendlyError(e));
      setIsLoading(false);
      clearTypingState('client exception while reading stream');
    }
  };

  const filteredChats = (chatSearch && searchResults)
    ? searchResults
    : chats.sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const startResizing = (e: React.MouseEvent) => {
    setIsResizingSettings(true);
    e.preventDefault();
  };

  useEffect(() => {
    if (!isResizingSettings) return;
    const resize = (e: MouseEvent) => {
      const newWidth = window.innerWidth - e.clientX;
      setSettingsWidth(Math.max(280, Math.min(newWidth, 600)));
    };
    const stopResizing = () => {
      setIsResizingSettings(false);
    };
    window.addEventListener("mousemove", resize);
    window.addEventListener("mouseup", stopResizing);
    return () => {
      window.removeEventListener("mousemove", resize);
      window.removeEventListener("mouseup", stopResizing);
    };
  }, [isResizingSettings]);

  return (
    <div className="flex flex-col md:flex-row h-screen overflow-hidden bg-[var(--background)]">
      {/* BYOK Onboarding Modal - blocks UI until valid API key */}
      {showOnboarding && (
        <ApiKeyModal
          onSuccess={(key, credits) => {
            setApiKey(key);
            setCredits(prev => prev ? { ...prev, limit_remaining: credits } : null);
            setShowOnboarding(false);
          }}
        />
      )}

      {toast.show && (
        <Toast
          message={toast.message}
          onClose={() => setToast({ ...toast, show: false })}
        />
      )}



      <Sidebar open={isSidebarOpen} setOpen={setIsSidebarOpen} animate={true}>
        <SidebarBody id="tour-sidebar" className="justify-between gap-4 bg-[var(--card)] border-r border-[var(--border)]">
          <div
            className="flex flex-col flex-1 overflow-y-auto overflow-x-hidden [&::-webkit-scrollbar]:hidden"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            <div className="mb-6 flex flex-col gap-3">
              {!isSidebarOpen ? (
                <div className="flex flex-col gap-3 mt-0">
                  <SidebarLink
                    link={{
                      label: t("search"),
                      href: "#",
                      icon: <IconSearch className="text-neutral-700 dark:text-neutral-200 h-4 w-4 flex-shrink-0" />,
                    }}
                    className="hover:bg-[var(--muted)] rounded-lg gap-3 h-9 pl-3 w-full justify-start"
                    onClick={(e) => {
                      e.preventDefault();
                      setIsSidebarOpen(true);
                    }}
                  />
                  <SidebarLink
                    link={{
                      label: t("newChat"),
                      href: "#",
                      icon: <IconPlus className="text-current h-5 w-5 flex-shrink-0" />,
                    }}
                    className="bg-[var(--primary)] text-primary-foreground hover:bg-[var(--primary)]/90 rounded-lg gap-3 h-9 pl-3 w-full justify-start"
                    onClick={(e) => {
                      e.preventDefault();
                      createChat();
                    }}
                  />
                </div>
              ) : (
                <>
                  {/* Search and Quick Add Row */}
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <IconSearch className="absolute left-2 top-2.5 w-4 h-4 text-[var(--muted-foreground)]" />
                      <input
                        id="tour-search-input"
                        type="text"
                        placeholder={t("search")}
                        className="w-full h-9 pl-8 pr-2 rounded-md border border-[var(--border)] bg-[var(--background)] text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
                        value={chatSearch}
                        onChange={(e) => setChatSearch(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        createChat();
                      }}
                      className="h-9 w-9 flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--background)] hover:bg-[var(--muted)] transition-colors"
                      title={t("newChat")}
                    >
                      <IconPlus className="w-5 h-5 text-[var(--foreground)]" />
                    </button>
                  </div>

                  {/* Explicit Full Width New Chat Button */}
                  <button
                    id="tour-new-chat-btn"
                    onClick={(e) => {
                      e.preventDefault();
                      createChat();
                    }}
                    className="w-full h-9 flex items-center justify-center gap-2 bg-[var(--primary)] text-primary-foreground rounded-lg text-sm font-medium hover:bg-[var(--primary)]/90 transition-all shadow-sm"
                  >
                    <IconPlus className="w-4 h-4" />
                    <span>{t("newChat")}</span>
                  </button>
                </>
              )}
            </div>

            <ChatList
              chats={filteredChats}
              activeChatId={currentChat?.id || null}
              onSelect={(id) => {
                loadChat(id);
                if (window.innerWidth < 768) setIsSidebarOpen(false);
              }}
              onDelete={deleteChat}
              isCollapsed={!isSidebarOpen}
              selectionMode={selectionMode}
              selectedChatIds={selectedChatIds}
              onToggleSelection={toggleChatSelection}
              onToggleSelectionMode={toggleSelectionMode}
            />

            {/* Bulk Action Bar - Only show when sidebar is expanded */}
            {selectionMode && selectedChatIds.size > 0 && isSidebarOpen && (
              <div className="mt-2 p-2 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                <div className="text-xs text-blue-400 mb-2">
                  {selectedChatIds.size} chat{selectedChatIds.size > 1 ? 's' : ''} selected
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={openFolderModal}
                    className="flex-1 px-2 py-1.5 text-xs font-medium bg-blue-500/20 hover:bg-blue-500/30 text-blue-400 rounded transition-colors"
                  >
                    Move to Folder
                  </button>
                  <button
                    onClick={() => setDeleteModal({ open: true, count: selectedChatIds.size })}
                    className="px-2 py-1.5 text-xs font-medium bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded transition-colors"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}

            {/* Collapsed Bulk Action Icons - Show when sidebar collapsed but items selected */}
            {selectionMode && selectedChatIds.size > 0 && !isSidebarOpen && (
              <div className="mt-2 flex flex-col gap-2 items-center">
                <div className="w-8 h-8 flex items-center justify-center rounded-full bg-blue-500/20 text-blue-400 text-xs font-bold">
                  {selectedChatIds.size}
                </div>
                <button
                  onClick={openFolderModal}
                  className="w-8 h-8 flex items-center justify-center bg-blue-500/20 hover:bg-blue-500/30 text-blue-400 rounded transition-colors"
                  title="Move to Folder"
                >
                  <IconFolder size={16} />
                </button>
                <button
                  onClick={() => setDeleteModal({ open: true, count: selectedChatIds.size })}
                  className="w-8 h-8 flex items-center justify-center bg-red-500/20 hover:bg-red-500/30 text-red-400 rounded transition-colors"
                  title="Delete Selected"
                >
                  <IconTrash size={16} />
                </button>
              </div>
            )}

          </div>

          <div>
            <div className={`
                 transition-all duration-300 flex flex-col gap-3
                 ${isSidebarOpen
                ? "p-2 mt-auto"
                : "h-0 overflow-hidden opacity-0"
              }
               `}>
              {isSidebarOpen && (
                <>
                  <div id="tour-credits-widget" className="pb-2">
                    <CreditsWidget
                      credits={credits}
                      isLoading={creditsLoading}
                      error={error}
                      dailySpend={dailySpend}
                      dailySpendLimit={dailySpendLimit}
                    />
                  </div>

                  <div className="pt-2 border-t border-[var(--border)] flex flex-col gap-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-xs font-semibold text-[var(--muted-foreground)] uppercase tracking-wider">{t("settings")}</span>
                    </div>
                    <div id="tour-preferences-btn" className="flex items-center justify-between p-2 rounded-lg bg-[var(--muted)]/20 border border-[var(--border)] group cursor-pointer hover:bg-[var(--card-hover)] transition-colors" onClick={() => setShowSettingsModal(true)}>
                      <span className="text-sm font-medium">{t("preferences")}</span>
                      <div className="p-1 text-[var(--muted-foreground)] group-hover:text-[var(--foreground)] transition-colors">
                        <IconSettings size={16} />
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
            {!isSidebarOpen && (
              <div className="flex flex-col items-center py-4 border-t border-[var(--border)] mt-auto w-full gap-2">
                <button
                  onClick={() => setShowSettingsModal(true)}
                  className="p-2 rounded hover:bg-[var(--card-hover)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors"
                  title={t("settings")}
                >
                  <IconSettings size={20} />
                </button>
              </div>
            )}
          </div>
        </SidebarBody>
      </Sidebar>

      <div className={`flex-1 flex flex-col min-w-0 relative transition-all duration-300 ${isSidebarOpen ? "translate-x-[85%] md:translate-x-0" : ""}`}>
        <header className="h-14 border-b border-border/40 flex items-center justify-between px-4 bg-background/40 backdrop-blur-xl backdrop-saturate-150 absolute top-0 w-full z-20 supports-[backdrop-filter]:bg-background/40">
          <div className="flex items-center gap-3 overflow-hidden">
            <IconMenu2
              id="tour-mobile-menu"
              className="md:hidden w-6 h-6 text-[var(--muted-foreground)] cursor-pointer hover:text-[var(--foreground)] transition-colors flex-shrink-0"
              onClick={() => setIsSidebarOpen(true)}
            />

            <div
              id="tour-settings-btn"
              className="flex flex-col overflow-hidden justify-center min-h-[40px] cursor-pointer hover:bg-[var(--muted)]/20 px-2 -ml-2 rounded-md transition-colors"
              onClick={() => setShowSettings(!showSettings)}
              title="Settings"
            >
              <h1 className="font-semibold truncate leading-tight">
                {(currentChat?.title === "New Chat" && (!agents || agents.length === 0))
                  ? <ShinyText text={t("tapToConfigure")} className="text-sm font-semibold" color="var(--muted-foreground)" speed={3} />
                  : (currentChat?.title || t("welcomeTitle"))
                }
              </h1>
              {agents.length > 0 && (
                <span className="text-xs text-[var(--muted-foreground)] truncate leading-tight">
                  with {agents.map((a) => a.displayName).join(", ")}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Export Dropdown */}
            {currentChat && currentChat.messages.filter(m => !m.hidden).length > 0 && (
              <div className="relative group">
                <button
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--muted)]/30 hover:bg-[var(--muted)]/50 text-[var(--muted-foreground)] hover:text-[var(--foreground)] text-sm transition-colors"
                  title="Export chat"
                >
                  <span className="hidden sm:inline">Export</span>
                  <IconChevronUp size={14} />
                </button>
                <div className="absolute right-0 top-full mt-1 w-48 bg-[var(--card)] border border-[var(--border)] rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50">
                  <div className="p-1">
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'markdown', { chatTitle: currentChat.title });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      Markdown (.md)
                    </button>
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'json', { chatTitle: currentChat.title, chatId: currentChat.id });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      JSON (.json)
                    </button>
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'clean', { chatTitle: currentChat.title });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      Clean Script (.txt)
                    </button>
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'timestamped', { chatTitle: currentChat.title });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      Timestamped (.txt)
                    </button>
                    <div className="border-t border-[var(--border)] my-1" />
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'srt', { chatTitle: currentChat.title });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      SRT Subtitles (.srt)
                    </button>
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'vtt', { chatTitle: currentChat.title });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      WebVTT (.vtt)
                    </button>
                    <div className="border-t border-[var(--border)] my-1" />
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                            isHighlighted: m.isHighlighted,
                            highlightLabel: m.highlightLabel,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'highlights', { chatTitle: currentChat.title });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      Highlights Only (.md)
                    </button>
                    <button
                      onClick={() => {
                        const messages: ExportMessage[] = currentChat.messages
                          .filter(m => !m.hidden)
                          .map(m => ({
                            id: m.id,
                            speakerType: m.speakerType as 'user' | 'agent' | 'system',
                            content: m.content,
                            createdAt: m.createdAt,
                            agent: m.agent,
                            webUIDisplayName: m.webUIDisplayName,
                            webUIColor: m.webUIColor,
                          }));
                        const { content, filename, mimeType } = exportChat(messages, 'animated', { chatTitle: currentChat.title });
                        downloadAsFile(content, filename, mimeType);
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      Animated Replay (.html)
                    </button>
                    <div className="border-t border-[var(--border)] my-1" />
                    <button
                      onClick={() => {
                        window.open(`/overlay/${currentChat.id}?theme=dark&fontSize=32`, '_blank');
                      }}
                      className="w-full text-left px-3 py-2 text-sm rounded hover:bg-[var(--muted)]/50 transition-colors"
                    >
                      OBS Overlay Mode
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </header>

        {currentChat ? (
          <>
            <div
              id="tour-chat-area"
              className={`flex-1 pt-20 p-4 space-y-3 custom-scrollbar scroll-smooth ${
                hasVisibleMessages ? "overflow-y-auto" : "overflow-y-hidden"
              }`}
            >
              {/* Empty chat state */}
              {visibleMessages.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center h-full min-h-[400px]">
                  <HyraxMascot size={180} className="mb-4 opacity-80" />
                  <p className="text-[var(--muted-foreground)] text-lg italic">
                    {t("emptierThanHisMind")}
                  </p>
                </div>
              ) : (
                visibleMessages.map((msg) => (
                  <ChatMessageItem
                    key={msg.id}
                    message={msg}
                    onRegenerate={regenerateMessage}
                    onQuote={handleQuote}
                  />
                ))
              )}

              {/* Typing indicator */}
              {typingAgent && (
                <div className="flex w-full justify-start animate-fade-in">
                  <div className="max-w-[85%] rounded-2xl p-4 shadow-sm bg-[var(--card)] border border-[var(--border)] mr-12 rounded-bl-sm">
                    <div className="flex items-center gap-2 mb-2 pb-2 border-b border-[var(--border)]">
                      <div
                        className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white shadow-sm"
                        style={{ backgroundColor: typingAgent.color }}
                      >
                        {typingAgent.displayName[0]}
                      </div>
                      <span className="font-semibold text-sm">
                        {typingAgent.displayName}
                      </span>
                      <span className="text-xs text-[var(--muted-foreground)] ml-auto">
                        typing...
                      </span>
                    </div>
                    <div className="flex gap-1 items-center h-6">
                      <div
                        className="w-2 h-2 rounded-full bg-[var(--muted-foreground)] animate-bounce"
                        style={{ animationDelay: "0ms" }}
                      />
                      <div
                        className="w-2 h-2 rounded-full bg-[var(--muted-foreground)] animate-bounce"
                        style={{ animationDelay: "150ms" }}
                      />
                      <div
                        className="w-2 h-2 rounded-full bg-[var(--muted-foreground)] animate-bounce"
                        style={{ animationDelay: "300ms" }}
                      />
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            <div className="p-4 border-t border-[var(--border)] bg-[var(--card)]/50 backdrop-blur-sm">
              {/* View-only indicator for reopened Web UI chats */}
              {currentChat.isWebUIChat && providerMode !== 'webui' ? (
                <div className="max-w-4xl mx-auto">
                  <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-4 text-center">
                    <div className="flex items-center justify-center gap-2 text-amber-600 dark:text-amber-400">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                      </svg>
                      <span className="font-semibold">View Only</span>
                    </div>
                    <p className="text-sm text-[var(--muted-foreground)] mt-2">
                      This chat was created with Web UI and cannot be resumed. Messages are preserved for reference.
                    </p>
                    <p className="text-xs text-[var(--muted-foreground)] mt-1">
                      To continue, switch to Web UI mode and connect the providers again.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="max-w-4xl mx-auto flex gap-2 items-end">
                  <div id="tour-input-area" className="flex-1 relative">
                    {/* Interim transcript preview - shown above input when listening */}
                    {isListening && interimTranscript && (
                      <div className="absolute -top-8 left-0 right-0 px-2">
                        <span className="text-xs text-[var(--muted-foreground)] italic truncate block animate-pulse bg-[var(--card)]/90 px-2 py-1 rounded border border-[var(--border)]">
                          🎤 {interimTranscript}
                        </span>
                      </div>
                    )}
                    <textarea
                      ref={inputRef}
                      value={input}
                      onChange={(e) => {
                        setInput(e.target.value);
                        resizeComposer(e.target);
                      }}
                      onKeyDown={handleKeyDown}
                      placeholder={
                        showContinue
                          ? t("continue")
                          : t("typeMessage")
                      }
                      className="input block w-full min-h-[50px] max-h-[200px] py-2 pr-4 resize-none !pl-4 overflow-y-auto"
                      rows={1}
                      disabled={isLoading}
                      style={{ height: "50px" }}
                    />
                    {/* Hidden file input for attachments */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,.pdf"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const preview = file.type.startsWith('image/')
                            ? URL.createObjectURL(file)
                            : undefined;
                          setAttachedFile({ file, preview });
                        }
                        e.target.value = ''; // Reset for same file selection
                      }}
                    />
                    {/* Attachment preview - shown above input */}
                    {attachedFile && (
                      <div className="absolute -top-12 left-0 right-0 px-2">
                        <div className="flex items-center gap-2 bg-[var(--card)]/95 px-3 py-2 rounded-lg border border-[var(--border)] shadow-sm">
                          {attachedFile.preview ? (
                            <Image
                              src={attachedFile.preview}
                              alt="Preview"
                              width={32}
                              height={32}
                              unoptimized
                              className="w-8 h-8 object-cover rounded"
                            />
                          ) : (
                            <div className="w-8 h-8 bg-red-500/20 rounded flex items-center justify-center text-red-500 text-xs font-bold">
                              PDF
                            </div>
                          )}
                          <span className="text-sm truncate flex-1">{attachedFile.file.name}</span>
                          <button
                            type="button"
                            onClick={() => setAttachedFile(null)}
                            className="p-1 hover:bg-[var(--muted)] rounded text-[var(--muted-foreground)]"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-end gap-2">
                    {providerMode === "webui" && (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-[50px] w-[50px] rounded-lg flex items-center justify-center text-[var(--muted-foreground)] border border-[var(--border)] hover:text-[var(--foreground)] hover:bg-[var(--muted)]/50 transition-all duration-300"
                        title="Attach file (images, PDFs)"
                      >
                        <IconPaperclip size={18} />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={toggleListening}
                      disabled={micDisabled}
                      className={`relative h-[50px] w-[50px] rounded-lg flex items-center justify-center transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed ${
                        isListening
                          ? "text-red-500 bg-red-500/10 border border-red-500/40"
                          : "text-[var(--muted-foreground)] border border-[var(--border)] hover:text-[var(--foreground)] hover:bg-[var(--muted)]/50"
                      }`}
                      title={isListening ? "Stop dictation" : "Start dictation"}
                    >
                      {isListening && (
                        <span
                          className="absolute inset-0 rounded-lg border-2 transition-all duration-75 pointer-events-none"
                          style={{
                            borderColor: isSpeechDetected ? "rgb(239, 68, 68)" : "rgba(239, 68, 68, 0.3)",
                            transform: `scale(${1 + audioLevel * 0.5})`,
                            opacity: 0.5 + audioLevel * 0.5,
                          }}
                        />
                      )}
                      {isListening && isSpeechDetected && (
                        <span className="absolute inset-0 rounded-lg bg-red-500/20 animate-ping pointer-events-none" />
                      )}
                      {isListening ? <IconMicrophoneOff size={18} /> : <IconMicrophone size={18} />}
                    </button>

                    {showContinue ? (
                      <div className="flex items-center gap-2">
                        {autoContinueCountdown !== null && (
                          <button
                            onClick={stopAutoContinue}
                            className="btn btn-secondary h-[50px] px-4 flex items-center gap-2 bg-amber-500/20 border-amber-500/50 text-amber-600 dark:text-amber-400 hover:bg-amber-500/30"
                            title="Stop auto-continue"
                          >
                            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
                              <rect x="6" y="6" width="12" height="12" rx="1" />
                            </svg>
                            {policy.autoContinue?.endless ? (
                              <span className="text-xs opacity-70">inf</span>
                            ) : (
                              <span className="text-xs opacity-70">
                                {autoContinueRounds}/{policy.autoContinue?.maxRounds ?? 10}
                              </span>
                            )}
                          </button>
                        )}
                        {autoContinueCountdown === null && (
                          <button
                            onClick={() => sendMessage(true)}
                            className="btn btn-secondary h-[50px] px-6 animate-pulse"
                            disabled={isLoading}
                          >
                            {t("continue")}
                          </button>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (isLoading) {
                            stopInFlight();
                          } else {
                            sendMessage(false);
                          }
                        }}
                        disabled={sendDisabled}
                        className={`relative h-[50px] w-[50px] rounded-lg flex items-center justify-center transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed ${
                          isLoading
                            ? "text-red-500 bg-red-500/10 border border-red-500/40"
                            : "btn btn-primary border border-transparent"
                        }`}
                        title={isLoading ? "Stop generation" : "Send"}
                      >
                        {isLoading ? (
                          <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                            <rect x="6" y="6" width="12" height="12" rx="1" />
                          </svg>
                        ) : (
                          <svg
                            className="w-5 h-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"
                            />
                          </svg>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col h-full">
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center">
                <HyraxMascot size={200} className="mb-4" />
                <div className="text-xl font-semibold mb-2 text-[var(--foreground)]">{t("welcomeTitle")}</div>
                <div className="mb-6 text-[var(--muted-foreground)]">
                  {t("welcomeDesc")}
                </div>
                <button
                  className="btn btn-primary inline-flex items-center gap-2"
                  onClick={createChat}
                >
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 4v16m8-8H4"
                    />
                  </svg>
                  <span>{t("newChat")}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {showSettings && currentChat && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-black/50 z-40 md:hidden"
              onClick={() => setShowSettings(false)}
            />
            <motion.div
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.3, ease: "easeInOut" }}
              className="fixed inset-y-0 left-0 z-50 bg-white border-r border-[var(--border)] backdrop-blur-none dark:bg-black/20 dark:border-white/10 dark:backdrop-blur-2xl dark:backdrop-saturate-150 flex flex-col overflow-hidden shadow-2xl"
              style={{
                width: window.innerWidth < 768 ? "85%" : `${settingsWidth}px`,
                paddingTop: "var(--safe-area-top)",
              }}
            >
              <div
                className={`
                absolute left-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-[var(--primary)] transition-colors z-10 hidden md:block
                ${isResizingSettings ? "bg-[var(--primary)]" : "bg-transparent"}
              `}
                onMouseDown={startResizing}
              />

              <div className="p-4 border-b border-[var(--border)]/30 flex justify-between items-center bg-[var(--muted)] backdrop-blur-none dark:bg-[var(--muted)]/20 dark:backdrop-blur-sm">
                <h2 className="font-semibold">{t("chatSettingsTitle")}</h2>
                <button
                  onClick={() => setShowSettings(false)}
                  className="p-1 hover:bg-[var(--card-hover)]/50 rounded backdrop-blur-none dark:backdrop-blur-sm"
                >
                  <svg
                    className="w-5 h-5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-6 bg-[var(--background)]/30">
                {/* Provider Mode Toggle */}
                <ProviderModeToggle
                  mode={providerMode}
                  onModeChange={setProviderMode}
                  isWebUIAvailable={isWebUIAvailable}
                />

                {/* Conditional: API Mode shows ModelSelector, Web UI Mode shows WebUIAgentPicker */}
                {providerMode === 'api' ? (
                  <>
                    <div id="tour-model-selector">
                      <ModelSelector
                        models={models}
                        selectedModels={new Set(agents.map((a) => a.modelId))}
                        onToggle={toggleModel}
                        isLoading={modelsLoading}
                      />
                    </div>

                    <AgentsCollapsible
                      agents={agents}
                      models={models}
                      onUpdate={updateAgent}
                      onRemove={removeAgent}
                      onForceSpeak={(modelId) => {
                        // Force-trigger this specific agent to speak
                        sendMessage(true, modelId);
                      }}
                      responseLengthMode={responseLengthMode}
                    />
                  </>
                ) : (
                  <WebUIAgentPicker
                    selectedProviders={selectedWebUIProviders}
                    onSelectionChange={setSelectedWebUIProviders}
                    providerStatus={webUIProviderStatus}
                    onStatusChange={(provider, status) => {
                      setWebUIProviderStatus(prev => ({
                        ...prev,
                        [provider]: status,
                      }));
                    }}
                  />
                )}

                <div className="pt-6 border-t border-[var(--border)]">
                  <h3 className="text-sm font-medium mb-2">Chat Settings</h3>
                  <ChatSettings
                    policy={policy}
                    onUpdate={(updates) => setPolicy({ ...policy, ...updates })}
                    agents={agents}
                    providerMode={providerMode}
                    webUIProviders={selectedWebUIProviders}
                  />
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <SettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        onClearData={async () => {
          try {
            setIsLoading(true);
            await fetch("/api/chats", { method: "DELETE" });
            setChats([]);
            setCurrentChat(null);
            setToast({ show: true, message: "All data cleared successfully" });
          } catch {
            setError("Failed to clear data");
          } finally {
            setIsLoading(false);
          }
        }}
        onSpendLimitChange={(limit) => {
          setDailySpendLimit(limit);
        }}
      />
      {/* Custom Folder Input Modal */}
      {folderModal.open && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-[var(--background)] border border-[var(--border)] rounded-xl shadow-2xl p-6 w-[90%] max-w-sm">
            <h3 className="text-lg font-semibold mb-4">Move to Folder</h3>
            <div className="mb-4">
              <div className="text-xs font-medium text-[var(--muted-foreground)] mb-2">Destination Type</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setFolderModal((prev) => ({
                      ...prev,
                      mode: 'existing',
                      selectedExistingFolder: prev.selectedExistingFolder || existingFolders[0] || '',
                    }));
                    setFolderDropdownOpen(false);
                  }}
                  disabled={existingFolders.length === 0}
                  className={`px-3 py-2 text-sm font-medium rounded-lg transition-colors border ${
                    folderModal.mode === 'existing'
                      ? 'border-blue-500/60 bg-blue-500/20 text-blue-300'
                      : 'border-[var(--border)] bg-[var(--muted)]/20 text-[var(--muted-foreground)] hover:bg-[var(--muted)]/40'
                  } ${existingFolders.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  Existing Folder
                </button>
                <button
                  onClick={() => {
                    setFolderModal((prev) => ({ ...prev, mode: 'new' }));
                    setFolderDropdownOpen(false);
                  }}
                  className={`px-3 py-2 text-sm font-medium rounded-lg transition-colors border ${
                    folderModal.mode === 'new'
                      ? 'border-blue-500/60 bg-blue-500/20 text-blue-300'
                      : 'border-[var(--border)] bg-[var(--muted)]/20 text-[var(--muted-foreground)] hover:bg-[var(--muted)]/40'
                  }`}
                >
                  Create New
                </button>
              </div>
            </div>

            {folderModal.mode === 'existing' ? (
              <div className="mb-4">
                <button
                  type="button"
                  onClick={() => setFolderDropdownOpen((prev) => !prev)}
                  disabled={existingFolders.length === 0}
                  className={`w-full flex items-center justify-between p-3 rounded-lg border transition-colors ${
                    folderDropdownOpen
                      ? 'border-blue-500/60 bg-blue-500/10'
                      : 'border-[var(--border)] bg-[var(--muted)]/30 hover:bg-[var(--muted)]/50'
                  } ${existingFolders.length === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <span className="text-sm">
                    {folderModal.selectedExistingFolder || 'Select a folder'}
                  </span>
                  <svg
                    className={`w-4 h-4 transition-transform duration-200 ${folderDropdownOpen ? 'rotate-180' : ''}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                <AnimatePresence>
                  {folderDropdownOpen && existingFolders.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, height: 0 }}
                      animate={{ opacity: 1, y: 0, height: 'auto' }}
                      exit={{ opacity: 0, y: -6, height: 0 }}
                      transition={{ duration: 0.18 }}
                      className="mt-2 border border-[var(--border)] rounded-lg bg-[var(--background)]/95 overflow-hidden"
                    >
                      <div className="max-h-44 overflow-y-auto p-1">
                        {existingFolders.map((folder) => {
                          const isSelected = folderModal.selectedExistingFolder === folder;
                          return (
                            <button
                              key={folder}
                              type="button"
                              onClick={() => {
                                setFolderModal((prev) => ({ ...prev, selectedExistingFolder: folder }));
                                setFolderDropdownOpen(false);
                              }}
                              className={`w-full flex items-center justify-between p-2 rounded-md text-left transition-colors ${
                                isSelected
                                  ? 'bg-blue-500/15 text-blue-300'
                                  : 'hover:bg-[var(--muted)]/50'
                              }`}
                            >
                              <span className="text-sm truncate">{folder}</span>
                              {isSelected && (
                                <svg className="w-4 h-4 text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                </svg>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <input
                type="text"
                value={folderModal.folderName}
                onChange={(e) => setFolderModal(prev => ({ ...prev, folderName: e.target.value }))}
                placeholder="Enter folder name..."
                className="w-full px-3 py-2 bg-[var(--muted)]/30 border border-[var(--border)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50 mb-4"
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && handleMoveToFolder()}
              />
            )}
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => {
                  setFolderModal({
                    open: false,
                    mode: 'existing',
                    selectedExistingFolder: '',
                    folderName: '',
                  });
                  setFolderDropdownOpen(false);
                }}
                className="px-4 py-2 text-sm font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleMoveToFolder}
                disabled={
                  folderModal.mode === 'existing'
                    ? !folderModal.selectedExistingFolder.trim()
                    : !folderModal.folderName.trim()
                }
                className="px-4 py-2 text-sm font-medium bg-blue-500 hover:bg-blue-600 text-white rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Move
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Delete Confirmation Modal */}
      {deleteModal.open && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-[var(--background)] border border-[var(--border)] rounded-xl shadow-2xl p-6 w-[90%] max-w-sm">
            <h3 className="text-lg font-semibold mb-2">Delete Chats</h3>
            <p className="text-sm text-[var(--muted-foreground)] mb-4">
              Are you sure you want to delete {deleteModal.count} chat{deleteModal.count > 1 ? 's' : ''}? This action cannot be undone.
            </p>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setDeleteModal({ open: false, count: 0 })}
                className="px-4 py-2 text-sm font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleBulkDelete}
                className="px-4 py-2 text-sm font-medium bg-red-500 hover:bg-red-600 text-white rounded-lg transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Chat Delete Modal */}
      {singleDeleteModal.open && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-[var(--background)] border border-[var(--border)] rounded-xl shadow-2xl p-6 w-[90%] max-w-sm">
            <h3 className="text-lg font-semibold mb-2">Delete Chat</h3>
            <p className="text-sm text-[var(--muted-foreground)] mb-4">
              Are you sure you want to delete this chat? This action cannot be undone.
            </p>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setSingleDeleteModal({ open: false, chatId: null })}
                className="px-4 py-2 text-sm font-medium text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSingleDelete}
                className="px-4 py-2 text-sm font-medium bg-red-500 hover:bg-red-600 text-white rounded-lg transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {!showOnboarding && (
        <AppTour
          sidebarOpen={isSidebarOpen}
          setSidebarOpen={setIsSidebarOpen}
          hasActiveChat={!!currentChat}
          apiKeyConfigured={apiKey !== null}
          openSettingsModal={() => setShowSettingsModal(true)}
          openChatSettings={() => setShowSettings(true)}
          closeChatSettings={() => setShowSettings(false)}
        />
      )}

    </div>
  );
}

