/**
 * Platform Detection Utilities
 * 
 * Detects the runtime platform for feature gating
 */

export type Platform = 'web' | 'desktop' | 'ios' | 'android';

/**
 * Check if running inside Tauri
 */
function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && '__TAURI__' in window;
}

/**
 * Get the current platform
 */
export function getPlatform(): Platform {
  if (typeof window === 'undefined') return 'web';
  
  if (!isTauriEnvironment()) return 'web';
  
  // Check for mobile platforms via Tauri
  // Tauri v2 sets these properties for mobile builds
  const userAgent = navigator.userAgent.toLowerCase();
  
  // iOS detection
  if (/iphone|ipad|ipod/.test(userAgent) || 
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  
  // Android detection
  if (/android/.test(userAgent)) {
    return 'android';
  }
  
  // Default to desktop for Tauri
  return 'desktop';
}

/**
 * Check if running on mobile (iOS or Android)
 */
export function isMobile(): boolean {
  const platform = getPlatform();
  return platform === 'ios' || platform === 'android';
}

/**
 * Check if running on desktop (Tauri desktop app)
 */
export function isDesktop(): boolean {
  return getPlatform() === 'desktop';
}

/**
 * Check if Web UI mode is available
 * Web UI requires Puppeteer which only works on desktop
 * 
 * For development: Always enabled to allow testing in browser
 */
export function canUseWebUI(): boolean {
  // Development mode: always allow Web UI for testing
  // In production Tauri builds, this would be properly gated by platform
  return true;
}

/**
 * Check if running in Tauri (desktop or mobile)
 */
export function isTauri(): boolean {
  return isTauriEnvironment();
}

// Expose platform to window for debugging
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__platform = getPlatform();
}
