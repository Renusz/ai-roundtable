import type { ChatMessage, WebUIProvider } from "@/lib/types";
import type { WebUISelectionMessage } from "@/lib/webui-orchestration";

export type WebUIConversationContext = {
  userMessageCount: number;
  isNewConversation: boolean;
  lastRoundResponses: ChatMessage[];
  lastUserMessageContent: string;
  currentUserMessage: string;
  isUserInput: boolean;
  baseRoundIndex: number;
};

export function getNextRoundIndex(messages: ChatMessage[]): number {
  return (messages.length > 0 ? Math.max(...messages.map((message) => message.roundIndex)) : 0) + 1;
}

export function getWebUIConversationContext(
  messages: ChatMessage[],
  userMessageContent: string | null | undefined
): WebUIConversationContext {
  const visibleMessages = messages.filter((message) => !message.hidden);
  const userMessages = visibleMessages.filter((message) => message.speakerType === "user");
  const userMessageCount = userMessages.length;

  let lastUserIdx = -1;
  for (let index = visibleMessages.length - 1; index >= 0; index--) {
    if (visibleMessages[index].speakerType === "user") {
      lastUserIdx = index;
      break;
    }
  }

  const lastRoundResponses =
    lastUserIdx === -1
      ? []
      : visibleMessages.slice(lastUserIdx + 1).filter((message) => message.speakerType === "agent");

  const lastUserMessageContent =
    userMessages.length > 0 ? userMessages[userMessages.length - 1].content : "";
  const currentUserMessage = userMessageContent?.trim() || "";

  return {
    userMessageCount,
    isNewConversation: userMessageCount === 0,
    lastRoundResponses,
    lastUserMessageContent,
    currentUserMessage,
    isUserInput: Boolean(userMessageContent),
    baseRoundIndex: getNextRoundIndex(messages),
  };
}

export function buildWebUISelectionHistory(
  baseMessages: ChatMessage[],
  userMessageContent: string | null | undefined,
  roundMessages: ChatMessage[]
): WebUISelectionMessage[] {
  const history: WebUISelectionMessage[] = baseMessages
    .filter((message) => !message.hidden)
    .map((message) => ({
      speakerType: message.speakerType,
      content: message.content,
      agentDisplayName: message.agent?.displayName || undefined,
    }));

  if (userMessageContent) {
    history.push({
      speakerType: "user",
      content: userMessageContent,
      agentDisplayName: undefined,
    });
  }

  const roundHistory = roundMessages.map((message) => ({
    speakerType: message.speakerType,
    content: message.content,
    agentDisplayName: message.agent?.displayName || undefined,
  }));

  return [...history, ...roundHistory];
}

type BuildWebUIAgentMessageInput = {
  chatId: string;
  provider: WebUIProvider;
  providerName: string;
  providerColor: string;
  content: string;
  roundIndex: number;
  stageLabel?: string;
};

export function buildWebUIAgentMessage({
  chatId,
  provider,
  providerName,
  providerColor,
  content,
  roundIndex,
  stageLabel,
}: BuildWebUIAgentMessageInput): ChatMessage {
  const finalContent = stageLabel ? `**[${stageLabel}]**\n\n${content}` : content;
  return {
    id: `webui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    chatId,
    speakerType: "agent",
    agentId: provider,
    content: finalContent,
    createdAt: new Date(),
    roundIndex,
    hidden: false,
    agent: {
      id: provider,
      displayName: providerName,
      color: providerColor,
      modelId: `webui/${provider}`,
    },
  };
}

type SaveWebUIMessageInput =
  | {
      chatId: string;
      speakerType: "user";
      content: string;
      roundIndex: number;
    }
  | {
      chatId: string;
      speakerType: "agent";
      content: string;
      roundIndex: number;
      provider: WebUIProvider;
      providerName: string;
      providerColor: string;
    };

export async function saveWebUIMessage(input: SaveWebUIMessageInput): Promise<void> {
  const payload: Record<string, unknown> = {
    chatId: input.chatId,
    speakerType: input.speakerType,
    content: input.content,
    roundIndex: input.roundIndex,
  };

  if (input.speakerType === "agent") {
    payload.webUIProvider = input.provider;
    payload.webUIDisplayName = input.providerName;
    payload.webUIColor = input.providerColor;
  }

  await fetch("/api/webui-message", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
