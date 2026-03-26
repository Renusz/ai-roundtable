/**
 * Local Database Module for Client-Side Storage
 * Uses IndexedDB for persistent chat and message storage on mobile
 * No server required - all data stored locally on device
 */

// Database configuration
const DB_NAME = 'llm-groupchat';
const DB_VERSION = 1;
const CHATS_STORE = 'chats';
const MESSAGES_STORE = 'messages';
const AGENTS_STORE = 'agents';
const SETTINGS_STORE = 'settings';

// Types
export interface LocalChat {
    id: string;
    title: string;
    createdAt: Date;
    updatedAt: Date;
    isPinned?: boolean;
    folder?: string;
}

export interface LocalMessage {
    id: string;
    chatId: string;
    speakerType: 'user' | 'agent' | 'system';
    content: string;
    createdAt: Date;
    roundIndex: number;
    hidden: boolean;
    agentId?: string;
    agentDisplayName?: string;
    agentColor?: string;
    agentModelId?: string;
    promptTokens?: number;
    completionTokens?: number;
    estimatedCost?: number;
    isHighlighted?: boolean;
    highlightLabel?: string;
    summary?: string;
    attachment?: {
        name: string;
        type: string;
        dataUrl?: string;
    };
}

export interface LocalAgent {
    id: string;
    chatId: string;
    modelId: string;
    displayName: string;
    systemPrompt: string;
    color: string;
    enabled: boolean;
    muted?: boolean;
    talkativeness?: number;
    temperature?: number;
    maxTokens?: number;
    responseLength?: number;
}

// Database connection
let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => {
            console.error('[LocalDB] Failed to open database:', request.error);
            reject(request.error);
        };

        request.onsuccess = () => {
            console.log('[LocalDB] Database opened successfully');
            resolve(request.result);
        };

        request.onupgradeneeded = (event) => {
            console.log('[LocalDB] Upgrading database schema...');
            const db = (event.target as IDBOpenDBRequest).result;

            // Chats store
            if (!db.objectStoreNames.contains(CHATS_STORE)) {
                const chatsStore = db.createObjectStore(CHATS_STORE, { keyPath: 'id' });
                chatsStore.createIndex('updatedAt', 'updatedAt', { unique: false });
                chatsStore.createIndex('folder', 'folder', { unique: false });
            }

            // Messages store
            if (!db.objectStoreNames.contains(MESSAGES_STORE)) {
                const messagesStore = db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
                messagesStore.createIndex('chatId', 'chatId', { unique: false });
                messagesStore.createIndex('createdAt', 'createdAt', { unique: false });
            }

            // Agents store
            if (!db.objectStoreNames.contains(AGENTS_STORE)) {
                const agentsStore = db.createObjectStore(AGENTS_STORE, { keyPath: 'id' });
                agentsStore.createIndex('chatId', 'chatId', { unique: false });
            }

            // Settings store (for API key, preferences, etc.)
            if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
                db.createObjectStore(SETTINGS_STORE, { keyPath: 'key' });
            }
        };
    });

    return dbPromise;
}

// ============================================================================
// CHAT OPERATIONS
// ============================================================================

export async function createChat(title: string = 'New Chat'): Promise<LocalChat> {
    const db = await openDB();
    const id = `chat_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const now = new Date();

    const chat: LocalChat = {
        id,
        title,
        createdAt: now,
        updatedAt: now,
    };

    return new Promise((resolve, reject) => {
        const tx = db.transaction(CHATS_STORE, 'readwrite');
        const store = tx.objectStore(CHATS_STORE);
        const request = store.add(chat);

        request.onsuccess = () => resolve(chat);
        request.onerror = () => reject(request.error);
    });
}

export async function getChats(): Promise<LocalChat[]> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(CHATS_STORE, 'readonly');
        const store = tx.objectStore(CHATS_STORE);
        const request = store.getAll();

        request.onsuccess = () => {
            const chats = request.result.sort((a, b) =>
                new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
            );
            resolve(chats);
        };
        request.onerror = () => reject(request.error);
    });
}

export async function getChat(id: string): Promise<LocalChat | null> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(CHATS_STORE, 'readonly');
        const store = tx.objectStore(CHATS_STORE);
        const request = store.get(id);

        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
    });
}

export async function updateChat(id: string, updates: Partial<LocalChat>): Promise<LocalChat | null> {
    const db = await openDB();
    const existing = await getChat(id);
    if (!existing) return null;

    const updated: LocalChat = {
        ...existing,
        ...updates,
        updatedAt: new Date(),
    };

    return new Promise((resolve, reject) => {
        const tx = db.transaction(CHATS_STORE, 'readwrite');
        const store = tx.objectStore(CHATS_STORE);
        const request = store.put(updated);

        request.onsuccess = () => resolve(updated);
        request.onerror = () => reject(request.error);
    });
}

export async function deleteChat(id: string): Promise<void> {
    const db = await openDB();

    // Delete chat
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CHATS_STORE, 'readwrite');
        const store = tx.objectStore(CHATS_STORE);
        const request = store.delete(id);

        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });

    // Delete associated messages
    const messages = await getMessagesByChatId(id);
    for (const msg of messages) {
        await deleteMessage(msg.id);
    }

    // Delete associated agents
    const agents = await getAgentsByChatId(id);
    for (const agent of agents) {
        await deleteAgent(agent.id);
    }
}

// ============================================================================
// MESSAGE OPERATIONS
// ============================================================================

export async function createMessage(message: Omit<LocalMessage, 'id' | 'createdAt'>): Promise<LocalMessage> {
    const db = await openDB();
    const id = `msg_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    const newMessage: LocalMessage = {
        ...message,
        id,
        createdAt: new Date(),
    };

    return new Promise((resolve, reject) => {
        const tx = db.transaction(MESSAGES_STORE, 'readwrite');
        const store = tx.objectStore(MESSAGES_STORE);
        const request = store.add(newMessage);

        request.onsuccess = () => {
            // Also update chat's updatedAt
            updateChat(message.chatId, {});
            resolve(newMessage);
        };
        request.onerror = () => reject(request.error);
    });
}

export async function getMessagesByChatId(chatId: string): Promise<LocalMessage[]> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(MESSAGES_STORE, 'readonly');
        const store = tx.objectStore(MESSAGES_STORE);
        const index = store.index('chatId');
        const request = index.getAll(chatId);

        request.onsuccess = () => {
            const messages = request.result.sort((a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
            );
            resolve(messages);
        };
        request.onerror = () => reject(request.error);
    });
}

export async function countMessagesByChatId(chatId: string): Promise<number> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(MESSAGES_STORE, 'readonly');
        const store = tx.objectStore(MESSAGES_STORE);
        const index = store.index('chatId');
        const request = index.count(chatId);

        request.onsuccess = () => resolve(request.result || 0);
        request.onerror = () => reject(request.error);
    });
}

export async function updateMessage(id: string, updates: Partial<LocalMessage>): Promise<LocalMessage | null> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(MESSAGES_STORE, 'readwrite');
        const store = tx.objectStore(MESSAGES_STORE);
        const getRequest = store.get(id);

        getRequest.onsuccess = () => {
            const existing = getRequest.result;
            if (!existing) {
                resolve(null);
                return;
            }

            const updated = { ...existing, ...updates };
            const putRequest = store.put(updated);

            putRequest.onsuccess = () => resolve(updated);
            putRequest.onerror = () => reject(putRequest.error);
        };
        getRequest.onerror = () => reject(getRequest.error);
    });
}

export async function deleteMessage(id: string): Promise<void> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(MESSAGES_STORE, 'readwrite');
        const store = tx.objectStore(MESSAGES_STORE);
        const request = store.delete(id);

        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// ============================================================================
// AGENT OPERATIONS
// ============================================================================

export async function createAgent(agent: Omit<LocalAgent, 'id'>): Promise<LocalAgent> {
    const db = await openDB();
    const id = `agent_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    const newAgent: LocalAgent = {
        ...agent,
        id,
    };

    return new Promise((resolve, reject) => {
        const tx = db.transaction(AGENTS_STORE, 'readwrite');
        const store = tx.objectStore(AGENTS_STORE);
        const request = store.add(newAgent);

        request.onsuccess = () => resolve(newAgent);
        request.onerror = () => reject(request.error);
    });
}

export async function getAgentsByChatId(chatId: string): Promise<LocalAgent[]> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(AGENTS_STORE, 'readonly');
        const store = tx.objectStore(AGENTS_STORE);
        const index = store.index('chatId');
        const request = index.getAll(chatId);

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export async function updateAgent(id: string, updates: Partial<LocalAgent>): Promise<LocalAgent | null> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(AGENTS_STORE, 'readwrite');
        const store = tx.objectStore(AGENTS_STORE);
        const getRequest = store.get(id);

        getRequest.onsuccess = () => {
            const existing = getRequest.result;
            if (!existing) {
                resolve(null);
                return;
            }

            const updated = { ...existing, ...updates };
            const putRequest = store.put(updated);

            putRequest.onsuccess = () => resolve(updated);
            putRequest.onerror = () => reject(putRequest.error);
        };
        getRequest.onerror = () => reject(getRequest.error);
    });
}

export async function deleteAgent(id: string): Promise<void> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(AGENTS_STORE, 'readwrite');
        const store = tx.objectStore(AGENTS_STORE);
        const request = store.delete(id);

        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

export async function saveAgentsForChat(chatId: string, agents: Omit<LocalAgent, 'id' | 'chatId'>[]): Promise<LocalAgent[]> {
    // Delete existing agents for this chat
    const existing = await getAgentsByChatId(chatId);
    for (const agent of existing) {
        await deleteAgent(agent.id);
    }

    // Create new agents
    const created: LocalAgent[] = [];
    for (const agent of agents) {
        const newAgent = await createAgent({ ...agent, chatId });
        created.push(newAgent);
    }

    return created;
}

// ============================================================================
// SETTINGS OPERATIONS
// ============================================================================

export async function getSetting<T>(key: string): Promise<T | null> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE, 'readonly');
        const store = tx.objectStore(SETTINGS_STORE);
        const request = store.get(key);

        request.onsuccess = () => {
            resolve(request.result?.value ?? null);
        };
        request.onerror = () => reject(request.error);
    });
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
    const db = await openDB();

    return new Promise((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE, 'readwrite');
        const store = tx.objectStore(SETTINGS_STORE);
        const request = store.put({ key, value });

        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// ============================================================================
// FULL CHAT DATA (for loading a chat with all its data)
// ============================================================================

export interface FullChatData {
    chat: LocalChat;
    messages: LocalMessage[];
    agents: LocalAgent[];
}

export async function getFullChat(chatId: string): Promise<FullChatData | null> {
    const chat = await getChat(chatId);
    if (!chat) return null;

    const messages = await getMessagesByChatId(chatId);
    const agents = await getAgentsByChatId(chatId);

    return { chat, messages, agents };
}

// ============================================================================
// MIGRATION FROM LOCALSTORAGE (if needed)
// ============================================================================

export async function migrateFromLocalStorage(): Promise<void> {
    try {
        // Check if already migrated
        const migrated = await getSetting<boolean>('migrated_from_localstorage');
        if (migrated) return;

        // Try to migrate API key
        const apiKey = localStorage.getItem('openrouter_api_key');
        if (apiKey) {
            await setSetting('openrouter_api_key', apiKey);
            console.log('[LocalDB] Migrated API key from localStorage');
        }

        // Mark as migrated
        await setSetting('migrated_from_localstorage', true);
        console.log('[LocalDB] Migration complete');
    } catch (error) {
        console.error('[LocalDB] Migration failed:', error);
    }
}

// ============================================================================
// PLATFORM DETECTION
// ============================================================================

export function isClientSideMode(): boolean {
    // Use client-side mode on mobile (Tauri mobile) or when no server is available
    if (typeof window === 'undefined') return false;

    // Check if running in Tauri
    const isTauri = !!(window as unknown as { __TAURI__?: unknown }).__TAURI__;

    // For now, always use client-side on Tauri mobile
    // Desktop Tauri can use either mode
    return isTauri;
}
