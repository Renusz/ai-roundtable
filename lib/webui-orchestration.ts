import type { AgentConfig, WebUIProvider } from "@/lib/types";

export type WebUISelectionMessage = {
  speakerType: string;
  agentDisplayName?: string;
  content: string;
};

export const WEBUI_PROVIDER_NAMES: Record<WebUIProvider, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  deepseek: "DeepSeek",
  grok: "Grok",
  perplexity: "Perplexity",
  kimi: "Kimi",
  zai: "Z.AI",
};

export const ALL_WEBUI_PROVIDERS: WebUIProvider[] = [
  "chatgpt",
  "claude",
  "gemini",
  "deepseek",
  "grok",
  "kimi",
  "zai",
];

const WEBUI_PROVIDER_COLORS: Record<WebUIProvider, string> = {
  chatgpt: "#10a37f",
  claude: "#d97706",
  gemini: "#4285f4",
  deepseek: "#4f46e5",
  grok: "#1da1f2",
  perplexity: "#20b8cd",
  kimi: "#6f57ff",
  zai: "#2563eb",
};

const WEBUI_PROVIDER_ALIASES: Record<WebUIProvider, string[]> = {
  chatgpt: ["chatgpt", "gpt", "openai"],
  claude: ["claude", "anthropic"],
  gemini: ["gemini", "google"],
  deepseek: ["deepseek"],
  grok: ["grok", "xai", "x-ai"],
  perplexity: ["perplexity", "pplx"],
  kimi: ["kimi", "moonshot", "moonshotai", "k2", "k2.5"],
  zai: ["zai", "z.ai", "z-ai", "glm"],
};

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function extractWords(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const wordRe = /[\p{L}\p{N}_-]+/gu;
  return Array.from(normalized.matchAll(wordRe), (match) => match[0]).filter(
    (word) => word.length > 0
  );
}

function extractMentions(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const mentionRe = /@([\p{L}\p{N}_-]{2,})/gu;
  return Array.from(normalized.matchAll(mentionRe), (match) => match[1]).filter(
    (word) => word.length > 0
  );
}

function shuffle<T>(array: T[]): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function logDebug(debugLog: ((message: string) => void) | undefined, message: string) {
  if (debugLog) {
    debugLog(message);
  }
}

export function getWebUIProviderDisplayName(provider: WebUIProvider): string {
  return WEBUI_PROVIDER_NAMES[provider] || provider;
}

export function getWebUIProviderColor(provider: WebUIProvider): string {
  return WEBUI_PROVIDER_COLORS[provider] || "#888888";
}

export function getWebUIProviderAliases(provider: WebUIProvider): string[] {
  return WEBUI_PROVIDER_ALIASES[provider] || [provider];
}

export function findMatchingAgentForProvider(
  provider: WebUIProvider,
  agents: AgentConfig[]
): AgentConfig | null {
  const aliases = getWebUIProviderAliases(provider).map((alias) => normalizeKey(alias));
  return (
    agents.find((agent) => {
      const nameKey = normalizeKey(agent.displayName || "");
      const modelKey = normalizeKey(agent.modelId || "");
      return aliases.some((alias) => nameKey.includes(alias) || modelKey.includes(alias));
    }) || null
  );
}

export function selectWebUIProvidersNatural(
  providers: WebUIProvider[],
  agents: AgentConfig[],
  allMessages: WebUISelectionMessage[],
  userMessage: string | null | undefined,
  isUserInput: boolean,
  debugLog?: (message: string) => void
): WebUIProvider[] {
  const activated: WebUIProvider[] = [];
  const chattyProviders: WebUIProvider[] = [];

  let lastSpeaker: string | null = null;
  if (!isUserInput) {
    for (let i = allMessages.length - 1; i >= 0; i--) {
      const message = allMessages[i];
      if (message.speakerType === "agent" && message.agentDisplayName) {
        lastSpeaker = message.agentDisplayName;
        break;
      }
    }
  }

  const inputWordsArr = userMessage ? extractWords(userMessage) : [];
  const inputWords = new Set(inputWordsArr);
  const inputMentionsArr = userMessage ? extractMentions(userMessage) : [];
  const inputMentions = new Set(inputMentionsArr);

  for (const provider of providers) {
    const displayName = getWebUIProviderDisplayName(provider);
    if (displayName === lastSpeaker) continue;

    const agentMatch = findMatchingAgentForProvider(provider, agents);
    const nameWords = new Set([
      ...extractWords(displayName),
      ...(agentMatch ? extractWords(agentMatch.displayName) : []),
    ]);
    const modelIdWords = agentMatch
      ? extractWords(agentMatch.modelId.split("/").pop() || agentMatch.modelId)
      : [];
    const aliases = new Set([
      ...nameWords,
      ...modelIdWords,
      ...getWebUIProviderAliases(provider).map((alias) => alias.toLowerCase()),
    ]);

    const mentionedByAt = Array.from(inputMentions).some((mention) => aliases.has(mention));
    const mentionedByPlain = Array.from(nameWords).some(
      (word) => word.length >= 3 && inputWords.has(word)
    );

    if (mentionedByAt || mentionedByPlain) {
      activated.push(provider);
      logDebug(debugLog, `[Web UI Natural] @Mentioned: ${displayName}`);
    }
  }

  const shuffledProviders = shuffle(
    providers.filter((provider) => getWebUIProviderDisplayName(provider) !== lastSpeaker)
  );
  for (const provider of shuffledProviders) {
    if (activated.includes(provider)) continue;
    const agentMatch = findMatchingAgentForProvider(provider, agents);
    const talkativeness = agentMatch?.talkativeness ?? 50;
    const probability = Math.max(0, Math.min(1, talkativeness / 100));

    if (Math.random() < probability) {
      activated.push(provider);
      logDebug(
        debugLog,
        `[Web UI Natural] Talkativeness activated: ${getWebUIProviderDisplayName(provider)} (${talkativeness}%)`
      );
    }

    if (talkativeness > 0) {
      chattyProviders.push(provider);
    }
  }

  if (activated.length === 0 && chattyProviders.length > 0) {
    const fallback = chattyProviders[Math.floor(Math.random() * chattyProviders.length)];
    activated.push(fallback);
    logDebug(debugLog, `[Web UI Natural] Fallback: ${getWebUIProviderDisplayName(fallback)}`);
  }

  if (activated.length === 0 && providers.length > 0) {
    activated.push(providers[0]);
    logDebug(
      debugLog,
      `[Web UI Natural] Last resort: ${getWebUIProviderDisplayName(providers[0])}`
    );
  }

  const unique = [...new Set(activated)];
  const order = new Map<WebUIProvider, number>();
  providers.forEach((provider, index) => order.set(provider, index));
  unique.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));

  return unique;
}

export function selectWebUIProviderPooled(
  providers: WebUIProvider[],
  allMessages: Array<{ speakerType: string; agentDisplayName?: string }>
): WebUIProvider | null {
  const spokenSinceUser: string[] = [];
  for (let i = allMessages.length - 1; i >= 0; i--) {
    const message = allMessages[i];
    if (message.speakerType === "user") break;
    if (message.speakerType === "agent" && message.agentDisplayName) {
      spokenSinceUser.push(message.agentDisplayName);
    }
  }

  const haveNotSpoken = providers.filter(
    (provider) => !spokenSinceUser.includes(getWebUIProviderDisplayName(provider))
  );

  if (haveNotSpoken.length > 0) {
    return haveNotSpoken[Math.floor(Math.random() * haveNotSpoken.length)];
  }

  const lastSpeaker = spokenSinceUser[0];
  const pool = providers.filter((provider) => getWebUIProviderDisplayName(provider) !== lastSpeaker);

  if (pool.length > 0) {
    return pool[Math.floor(Math.random() * pool.length)];
  }

  return providers[0] || null;
}

export function findProviderForAgentModelId(
  modelId: string | null | undefined,
  providers: WebUIProvider[],
  agents: AgentConfig[]
): WebUIProvider | null {
  if (!modelId) return null;
  const directProvider = providers.find(
    (provider) => normalizeKey(provider) === normalizeKey(modelId)
  );
  if (directProvider) return directProvider;
  if (modelId.startsWith("webui/")) {
    const raw = modelId.slice("webui/".length);
    const match = providers.find((provider) => normalizeKey(provider) === normalizeKey(raw));
    if (match) return match;
  }
  const agent = agents.find((item) => item.modelId === modelId);
  if (!agent) return null;
  const nameKey = normalizeKey(agent.displayName || "");
  const modelKey = normalizeKey(agent.modelId || "");
  for (const provider of providers) {
    const aliases = getWebUIProviderAliases(provider).map((alias) => normalizeKey(alias));
    if (aliases.some((alias) => nameKey.includes(alias) || modelKey.includes(alias))) {
      return provider;
    }
  }
  return null;
}

export function buildWebUIRoleHeader(
  provider: WebUIProvider,
  allProviders: WebUIProvider[]
): string {
  const providerName = getWebUIProviderDisplayName(provider);
  const otherProviders = allProviders
    .filter((item) => item !== provider)
    .map(getWebUIProviderDisplayName);
  return otherProviders.length > 0
    ? `You are "${providerName}" in a group chat with ${otherProviders.join(", ")}, and the User.`
    : `You are "${providerName}" in a chat with the User.`;
}
