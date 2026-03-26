/**
 * Unified Data Service
 * Routes data operations to either server (API routes) or client-side (IndexedDB)
 * based on the current platform and configuration
 */

import { isMobile } from './platform';
import * as LocalDB from './local-db';
import type { ChatMessage, AgentConfig } from './types';

// ============================================================================
// PLATFORM DETECTION
// ============================================================================

/**
 * Check if we should use client-side only mode
 * - Always true for mobile (no server available)
 * - Can be forced for testing on desktop
 */
export function isClientSideMode(): boolean {
    if (typeof window === 'undefined') return false;

    // On mobile, always use client-side
    if (isMobile()) return true;

    // Check for explicit override
    const forceClientSide = localStorage.getItem('force_client_side_mode') === 'true';
    if (forceClientSide) return true;

    // Desktop with Tauri can optionally use client-side mode
    // For now, default to server mode on desktop
    return false;
}

// ============================================================================
// CHAT OPERATIONS
// ============================================================================

export interface ChatListItem {
    id: string;
    title: string;
    updatedAt: Date;
    messageCount?: number;
    isPinned?: boolean;
    folder?: string;
}

export interface FullChat {
    id: string;
    title: string;
    createdAt: Date;
    updatedAt: Date;
    messages: ChatMessage[];
    agents: AgentConfig[];
    isPinned?: boolean;
    folder?: string;
}

/**
 * Get all chats
 */
export async function getChats(): Promise<{ chats: ChatListItem[] }> {
    if (isClientSideMode()) {
        const chats = await LocalDB.getChats();
        const result: ChatListItem[] = await Promise.all(
            chats.map(async (chat) => {
                const messageCount = await LocalDB.countMessagesByChatId(chat.id);
                return {
                    id: chat.id,
                    title: chat.title,
                    updatedAt: chat.updatedAt,
                    messageCount,
                    isPinned: chat.isPinned,
                    folder: chat.folder,
                };
            })
        );
        return { chats: result };
    }

    // Server mode
    const res = await fetch('/api/chats');
    if (!res.ok) throw new Error('Failed to fetch chats');
    return res.json();
}

/**
 * Create a new chat
 */
export async function createChat(title: string = 'New Chat'): Promise<{ chat: FullChat }> {
    if (isClientSideMode()) {
        const chat = await LocalDB.createChat(title);
        return {
            chat: {
                ...chat,
                messages: [],
                agents: [],
            },
        };
    }

    // Server mode
    const res = await fetch('/api/chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
    });
    if (!res.ok) throw new Error('Failed to create chat');
    return res.json();
}

/**
 * Get a single chat with all its data
 */
export async function getChat(chatId: string): Promise<{ chat: FullChat | null }> {
    if (isClientSideMode()) {
        const data = await LocalDB.getFullChat(chatId);
        if (!data) return { chat: null };

        return {
            chat: {
                id: data.chat.id,
                title: data.chat.title,
                createdAt: data.chat.createdAt,
                updatedAt: data.chat.updatedAt,
                isPinned: data.chat.isPinned,
                folder: data.chat.folder,
                messages: data.messages.map((msg) => ({
                    id: msg.id,
                    chatId: msg.chatId,
                    speakerType: msg.speakerType,
                    content: msg.content,
                    createdAt: msg.createdAt,
                    roundIndex: msg.roundIndex,
                    hidden: msg.hidden,
                    agentId: msg.agentId ?? null,
                    usage: msg.promptTokens ? {
                        promptTokens: msg.promptTokens,
                        completionTokens: msg.completionTokens ?? 0,
                        totalTokens: (msg.promptTokens ?? 0) + (msg.completionTokens ?? 0),
                        estimatedCost: msg.estimatedCost ?? 0,
                    } : undefined,
                    isHighlighted: msg.isHighlighted,
                    highlightLabel: msg.highlightLabel,
                    summary: msg.summary,
                    attachment: msg.attachment,
                    agent: msg.agentDisplayName ? {
                        id: msg.agentId || '',
                        displayName: msg.agentDisplayName,
                        color: msg.agentColor || '#888',
                        modelId: msg.agentModelId || '',
                    } : undefined,
                })),
                agents: data.agents.map((agent) => ({
                    modelId: agent.modelId,
                    displayName: agent.displayName,
                    systemPrompt: agent.systemPrompt,
                    color: agent.color,
                    enabled: agent.enabled,
                    muted: agent.muted,
                    talkativeness: agent.talkativeness,
                    responseLength: agent.responseLength,
                })),
            },
        };
    }

    // Server mode
    const res = await fetch(`/api/chats/${chatId}`);
    if (!res.ok) {
        if (res.status === 404) return { chat: null };
        throw new Error('Failed to fetch chat');
    }
    return res.json();
}

/**
 * Update a chat
 */
export async function updateChat(
    chatId: string,
    updates: { title?: string; isPinned?: boolean; folder?: string }
): Promise<{ chat: FullChat }> {
    if (isClientSideMode()) {
        const updated = await LocalDB.updateChat(chatId, updates);
        if (!updated) throw new Error('Chat not found');

        const data = await LocalDB.getFullChat(chatId);
        return { chat: data as unknown as FullChat };
    }

    // Server mode
    const res = await fetch(`/api/chats/${chatId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
    });
    if (!res.ok) throw new Error('Failed to update chat');
    return res.json();
}

/**
 * Delete a chat
 */
export async function deleteChat(chatId: string): Promise<void> {
    if (isClientSideMode()) {
        await LocalDB.deleteChat(chatId);
        return;
    }

    // Server mode
    const res = await fetch(`/api/chats/${chatId}`, {
        method: 'DELETE',
    });
    if (!res.ok) throw new Error('Failed to delete chat');
}

// ============================================================================
// MESSAGE OPERATIONS
// ============================================================================

/**
 * Save a user message
 */
export async function saveUserMessage(
    chatId: string,
    content: string,
    roundIndex: number,
    attachment?: { name: string; type: string; dataUrl?: string }
): Promise<ChatMessage> {
    if (isClientSideMode()) {
        const msg = await LocalDB.createMessage({
            chatId,
            speakerType: 'user',
            content,
            roundIndex,
            hidden: false,
            attachment,
        });

        return {
            id: msg.id,
            chatId: msg.chatId,
            speakerType: msg.speakerType,
            content: msg.content,
            createdAt: msg.createdAt,
            roundIndex: msg.roundIndex,
            hidden: msg.hidden,
            agentId: null,
            attachment: msg.attachment,
        };
    }

    // Server mode - message is created by the /api/run endpoint
    throw new Error('saveUserMessage is only for client-side mode');
}

/**
 * Save an agent message
 */
export async function saveAgentMessage(
    chatId: string,
    content: string,
    roundIndex: number,
    agent: {
        modelId: string;
        displayName: string;
        color: string;
    },
    usage?: {
        promptTokens: number;
        completionTokens: number;
        estimatedCost: number;
    }
): Promise<ChatMessage> {
    if (isClientSideMode()) {
        const msg = await LocalDB.createMessage({
            chatId,
            speakerType: 'agent',
            content,
            roundIndex,
            hidden: false,
            agentId: agent.modelId,
            agentDisplayName: agent.displayName,
            agentColor: agent.color,
            agentModelId: agent.modelId,
            promptTokens: usage?.promptTokens,
            completionTokens: usage?.completionTokens,
            estimatedCost: usage?.estimatedCost,
        });

        return {
            id: msg.id,
            chatId: msg.chatId,
            speakerType: msg.speakerType,
            content: msg.content,
            createdAt: msg.createdAt,
            roundIndex: msg.roundIndex,
            hidden: msg.hidden,
            agentId: agent.modelId,
            agent: {
                id: agent.modelId,
                displayName: agent.displayName,
                color: agent.color,
                modelId: agent.modelId,
            },
            usage: usage ? {
                promptTokens: usage.promptTokens,
                completionTokens: usage.completionTokens,
                totalTokens: usage.promptTokens + usage.completionTokens,
                estimatedCost: usage.estimatedCost,
            } : undefined,
        };
    }

    // Server mode - message is created by the /api/run endpoint
    throw new Error('saveAgentMessage is only for client-side mode');
}

/**
 * Update a message
 */
export async function updateMessage(
    messageId: string,
    updates: { content?: string; isHighlighted?: boolean; highlightLabel?: string }
): Promise<void> {
    if (isClientSideMode()) {
        await LocalDB.updateMessage(messageId, updates);
        return;
    }

    // Server mode - need to add chatId for the route
    throw new Error('updateMessage in server mode requires chatId');
}

/**
 * Delete a message
 */
export async function deleteMessage(chatId: string, messageId: string): Promise<void> {
    if (isClientSideMode()) {
        await LocalDB.deleteMessage(messageId);
        return;
    }

    // Server mode
    const res = await fetch(`/api/chats/${chatId}/messages/${messageId}`, {
        method: 'DELETE',
    });
    if (!res.ok) throw new Error('Failed to delete message');
}

// ============================================================================
// AGENT OPERATIONS
// ============================================================================

/**
 * Save agents for a chat
 */
export async function saveAgentsForChat(
    chatId: string,
    agents: AgentConfig[]
): Promise<void> {
    if (isClientSideMode()) {
        await LocalDB.saveAgentsForChat(
            chatId,
            agents.map((a) => ({
                modelId: a.modelId,
                displayName: a.displayName,
                systemPrompt: a.systemPrompt,
                color: a.color,
                enabled: a.enabled,
                muted: a.muted,
                talkativeness: a.talkativeness,
                responseLength: a.responseLength,
            }))
        );
        return;
    }

    // Server mode - typically done via PATCH /api/chats/:id
    const res = await fetch(`/api/chats/${chatId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agents }),
    });
    if (!res.ok) throw new Error('Failed to save agents');
}

// ============================================================================
// SETTINGS
// ============================================================================

/**
 * Get API key
 */
export async function getApiKey(): Promise<string | null> {
    if (isClientSideMode()) {
        return LocalDB.getSetting<string>('openrouter_api_key');
    }

    // Server/desktop mode uses secure storage
    const { getStoredApiKey } = await import('./api-key');
    return getStoredApiKey();
}

/**
 * Save API key
 */
export async function saveApiKey(key: string): Promise<void> {
    if (isClientSideMode()) {
        await LocalDB.setSetting('openrouter_api_key', key);
        return;
    }

    // Server/desktop mode uses secure storage
    const { saveApiKey: secureSaveApiKey } = await import('./api-key');
    await secureSaveApiKey(key);
}

// ============================================================================
// INITIALIZATION
// ============================================================================

/**
 * Initialize the data service
 * Call this on app startup
 */
export async function initializeDataService(): Promise<void> {
    if (isClientSideMode()) {
        console.log('[DataService] Using client-side mode (IndexedDB)');
        await LocalDB.migrateFromLocalStorage();
    } else {
        console.log('[DataService] Using server mode (API routes)');
    }
}
