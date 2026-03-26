/**
 * Secure Storage Module
 *
 * Platform-aware secure storage abstraction:
 * - Tauri desktop: Uses tauri-plugin-stronghold (encrypted store)
 * - Tauri mobile: Falls back to tauri-plugin-store
 * - Web: Falls back to localStorage (BYOK model)
 */

import { isMobile, isTauri } from './platform';

const VAULT_SNAPSHOT = 'secure.hold';
const VAULT_CLIENT = 'ai-roundtable';
const VAULT_KEY_STORE = 'vault-key.json';
const VAULT_KEY_FIELD = 'vault_key';
const LEGACY_STORE_NAME = 'secure-store.json';
const SECURE_STORAGE_VERSION_KEY = 'secure_storage_version';
const SECURE_STORAGE_VERSION = 1;
const DEFAULT_SECURE_KEYS = ['openrouter_api_key'];

type StrongholdStoreHandle = {
  stronghold: { save: () => Promise<void> };
  store: {
    get: (key: string) => Promise<Uint8Array | null>;
    insert: (key: string, value: number[]) => Promise<void>;
    remove: (key: string) => Promise<Uint8Array | null>;
  };
};

export interface StorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Use runtime import indirection so Next/Turbopack does not hard-resolve
 * optional Tauri modules in plain web dev mode.
 */
function runtimeImport<TModule>(specifier: string): Promise<TModule> {
  const importer = new Function('s', 'return import(s)') as (s: string) => Promise<TModule>;
  return importer(specifier);
}

// Lazy stronghold init (Tauri only)
let strongholdPromise: Promise<StrongholdStoreHandle | null> | null = null;
let vaultKeyPromise: Promise<string> | null = null;
let fallbackStorePromise: Promise<{
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void>;
  delete: (key: string) => Promise<boolean | void>;
  save: () => Promise<void>;
} | null> | null = null;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function generateVaultKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

async function getVaultKey(): Promise<string> {
  if (vaultKeyPromise) return vaultKeyPromise;

  vaultKeyPromise = (async () => {
    try {
      const { Store } = await runtimeImport<typeof import('@tauri-apps/plugin-store')>('@tauri-apps/plugin-store');
      const store = await Store.load(VAULT_KEY_STORE);
      const existing = (await store.get(VAULT_KEY_FIELD)) as string | null;
      if (existing) return existing;
      const key = generateVaultKey();
      await store.set(VAULT_KEY_FIELD, key);
      await store.save();
      return key;
    } catch (e) {
      console.warn('[SecureStorage] Failed to load vault key store:', e);
      return '';
    }
  })();

  return vaultKeyPromise;
}

async function getStrongholdStore(): Promise<StrongholdStoreHandle | null> {
  // Stronghold is desktop-only; skip on mobile.
  if (!isTauri() || isMobile()) return null;
  if (!strongholdPromise) {
    strongholdPromise = (async () => {
      try {
        const { Stronghold } = await runtimeImport<typeof import('@tauri-apps/plugin-stronghold')>(
          '@tauri-apps/plugin-stronghold'
        );
        const { appDataDir, join } = await runtimeImport<typeof import('@tauri-apps/api/path')>('@tauri-apps/api/path');
        const vaultKey = await getVaultKey();
        if (!vaultKey) return null;

        const vaultPath = await join(await appDataDir(), VAULT_SNAPSHOT);
        const stronghold = await Stronghold.load(vaultPath, vaultKey);

        let client;
        try {
          client = await stronghold.loadClient(VAULT_CLIENT);
        } catch {
          client = await stronghold.createClient(VAULT_CLIENT);
        }

        const store = client.getStore();
        return { stronghold, store };
      } catch (e) {
        console.warn('[SecureStorage] Failed to load stronghold:', e);
        return null;
      }
    })();
  }

  return strongholdPromise;
}

async function getFallbackStore() {
  if (!isTauri()) return null;
  if (!fallbackStorePromise) {
    fallbackStorePromise = (async () => {
      try {
        const { Store } = await runtimeImport<typeof import('@tauri-apps/plugin-store')>('@tauri-apps/plugin-store');
        return await Store.load(LEGACY_STORE_NAME);
      } catch (e) {
        console.warn('[SecureStorage] Failed to load fallback store:', e);
        return null;
      }
    })();
  }
  return fallbackStorePromise;
}

/**
 * Check if secure storage (Tauri) is available
 */
export function isSecureStorageAvailable(): boolean {
  return isTauri();
}

/**
 * Get an item from secure storage
 */
export async function getSecureItem(key: string): Promise<string | null> {
  if (isTauri()) {
    try {
      const handle = await getStrongholdStore();
      if (handle) {
        const data = await handle.store.get(key);
        if (!data) return null;
        return decoder.decode(new Uint8Array(data));
      }
    } catch (e) {
      console.warn('[SecureStorage] Failed to get item:', e);
    }
    if (isMobile()) {
      try {
        const store = await getFallbackStore();
        if (store) {
          const value = await store.get(key);
          return typeof value === 'string' ? value : null;
        }
      } catch (e) {
        console.warn('[SecureStorage] Failed to get item from fallback store:', e);
      }
    }
    // In Tauri desktop, do not fall back to localStorage to avoid exposing secrets.
    return null;
  }

  // Fallback to localStorage for web
  if (typeof window !== 'undefined') {
    return localStorage.getItem(key);
  }

  return null;
}

/**
 * Set an item in secure storage
 */
export async function setSecureItem(key: string, value: string): Promise<void> {
  if (isTauri()) {
    try {
      const handle = await getStrongholdStore();
      if (handle) {
        const payload = Array.from(encoder.encode(value));
        await handle.store.insert(key, payload);
        await handle.stronghold.save();
        return;
      }
    } catch (e) {
      console.warn('[SecureStorage] Failed to set item:', e);
    }
    if (isMobile()) {
      try {
        const store = await getFallbackStore();
        if (store) {
          await store.set(key, value);
          await store.save();
        }
      } catch (e) {
        console.warn('[SecureStorage] Failed to set item in fallback store:', e);
      }
    }
    // In Tauri desktop, do not fall back to localStorage to avoid exposing secrets.
    return;
  }

  // Fallback to localStorage for web
  if (typeof window !== 'undefined') {
    localStorage.setItem(key, value);
  }
}

/**
 * Remove an item from secure storage
 */
export async function removeSecureItem(key: string): Promise<void> {
  if (isTauri()) {
    try {
      const handle = await getStrongholdStore();
      if (handle) {
        await handle.store.remove(key);
        await handle.stronghold.save();
        return;
      }
    } catch (e) {
      console.warn('[SecureStorage] Failed to remove item:', e);
    }
    if (isMobile()) {
      try {
        const store = await getFallbackStore();
        if (store) {
          await store.delete(key);
          await store.save();
        }
      } catch (e) {
        console.warn('[SecureStorage] Failed to remove item from fallback store:', e);
      }
    }
    // In Tauri desktop, do not fall back to localStorage to avoid exposing secrets.
    return;
  }

  // Fallback to localStorage for web
  if (typeof window !== 'undefined') {
    localStorage.removeItem(key);
  }
}

/**
 * Migrate from localStorage to secure storage (one-time)
 * Call this on app startup to migrate existing keys
 */
export async function migrateToSecureStorage(key: string): Promise<void> {
  if (!isTauri()) return;

  try {
    const handle = await getStrongholdStore();
    if (!handle) return;

    // Check if already migrated
    const secureValue = await handle.store.get(key);
    if (secureValue) return;

    // Migrate from legacy tauri-plugin-store if present
    try {
      const { Store } = await runtimeImport<typeof import('@tauri-apps/plugin-store')>('@tauri-apps/plugin-store');
      const legacyStore = await Store.load(LEGACY_STORE_NAME);
      const legacyValue = (await legacyStore.get(key)) as string | null;
      if (legacyValue) {
        console.log(`[SecureStorage] Migrating ${key} from legacy store`);
        await handle.store.insert(key, Array.from(encoder.encode(legacyValue)));
        await handle.stronghold.save();
        await legacyStore.delete(key);
        await legacyStore.save();
        return;
      }
    } catch (e) {
      console.warn('[SecureStorage] Failed to load legacy store:', e);
    }

    // Check for localStorage value
    if (typeof window !== 'undefined') {
      const localValue = localStorage.getItem(key);
      if (localValue) {
        console.log(`[SecureStorage] Migrating ${key} to secure storage`);
        await handle.store.insert(key, Array.from(encoder.encode(localValue)));
        await handle.stronghold.save();
        // Remove from localStorage after successful migration
        localStorage.removeItem(key);
      }
    }
  } catch (e) {
    console.warn('[SecureStorage] Failed to migrate item:', e);
  }
}

export const secureStorageAdapter: StorageAdapter = {
  getItem: getSecureItem,
  setItem: setSecureItem,
  removeItem: removeSecureItem,
};

export async function runSecureStorageMigrations(
  keys: string[] = DEFAULT_SECURE_KEYS,
  adapter: StorageAdapter = secureStorageAdapter
): Promise<void> {
  const currentRaw = await adapter.getItem(SECURE_STORAGE_VERSION_KEY);
  const current = Number.parseInt(currentRaw || '0', 10);
  if (current >= SECURE_STORAGE_VERSION) return;

  if (current < 1) {
    await Promise.all(keys.map((key) => migrateToSecureStorage(key)));
  }

  await adapter.setItem(SECURE_STORAGE_VERSION_KEY, String(SECURE_STORAGE_VERSION));
}
