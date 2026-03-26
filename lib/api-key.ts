/**
 * API Key Storage Utilities
 * 
 * Handles client-side storage and retrieval of OpenRouter API key
 * Uses secure storage on Tauri (desktop/mobile), localStorage on web
 */

import { 
  getSecureItem, 
  setSecureItem, 
  removeSecureItem, 
  migrateToSecureStorage,
  isSecureStorageAvailable 
} from './secure-storage';

const STORAGE_KEY = 'openrouter_api_key';
// Track if we've migrated this session
let migrationAttempted = false;

/**
 * Get the stored API key
 * @returns The API key or null if not stored
 */
export async function getStoredApiKey(): Promise<string | null> {
  // Attempt migration once per session on Tauri
  if (!migrationAttempted && isSecureStorageAvailable()) {
    migrationAttempted = true;
    await migrateToSecureStorage(STORAGE_KEY);
  }
  
  return await getSecureItem(STORAGE_KEY);
}

/**
 * Get the stored API key synchronously (for backward compatibility)
 * Only works for web/localStorage - returns null on Tauri
 * @deprecated Use getStoredApiKey() instead
 */
export function getStoredApiKeySync(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(STORAGE_KEY);
}

/**
 * Save API key to storage
 */
export async function saveApiKey(key: string): Promise<void> {
  await setSecureItem(STORAGE_KEY, key);
}

/**
 * Remove API key from storage
 */
export async function clearApiKey(): Promise<void> {
  await removeSecureItem(STORAGE_KEY);
  // Also clear localStorage for complete cleanup
  if (typeof window !== 'undefined') {
    localStorage.removeItem(STORAGE_KEY);
  }
}

/**
 * Check if a key looks like a valid OpenRouter key format
 */
export function isValidKeyFormat(key: string): boolean {
  return key.startsWith('sk-or-') && key.length > 20;
}

/**
 * Validate an API key by calling OpenRouter's key info endpoint
 * This endpoint is FREE - it doesn't cost credits
 */
export async function validateApiKey(key: string): Promise<{
  valid: boolean;
  label?: string;
  credits?: number;
  error?: string;
  status?: number;
  errorType?: 'format' | 'invalid' | 'server' | 'network';
}> {
  if (!isValidKeyFormat(key)) {
    return {
      valid: false,
      error: 'Invalid key format. Keys start with sk-or-',
      errorType: 'format',
    };
  }

  try {
    const response = await fetch('https://openrouter.ai/api/v1/key', {
      headers: {
        'Authorization': `Bearer ${key}`,
      },
    });

    if (!response.ok) {
      if (response.status === 401) {
        return {
          valid: false,
          error: 'Invalid API key',
          status: response.status,
          errorType: 'invalid',
        };
      }
      return {
        valid: false,
        error: `Validation failed (${response.status})`,
        status: response.status,
        errorType: 'server',
      };
    }

    const data = await response.json();
    
    return {
      valid: true,
      label: data.data?.label || 'API Key',
      credits: data.data?.limit_remaining || 0,
    };
  } catch (error) {
    return { 
      valid: false, 
      error: error instanceof Error ? error.message : 'Network error',
      errorType: 'network',
    };
  }
}
