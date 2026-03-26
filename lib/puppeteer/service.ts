/**
 * Puppeteer Service
 * 
 * Manages browser instances for each provider and handles
 * message sending/receiving via Chrome DevTools Protocol.
 * 
 * This runs as a singleton and is called from the API routes.
 */

import puppeteer, { Browser, Page } from 'puppeteer-core';
import { PROVIDER_URLS, type ProviderSession, type SendMessageResponse } from './types';
import { getProvider } from './providers';
import path from 'path';
import os from 'os';
import fs from 'fs';

// Global state - singleton pattern
const sessions: Map<string, ProviderSession> = new Map();
const providerInFlight: Set<string> = new Set();

// User data directory for persistent sessions
const USER_DATA_DIR = path.join(os.homedir(), '.llm-groupchat-browser-data');

type LiveProviderSession = ProviderSession & {
  browser: Browser;
  page: Page;
};

function isSessionReady(session: ProviderSession | undefined): session is LiveProviderSession {
  if (!session?.browser || !session?.page) return false;
  if (!session.browser.isConnected()) return false;
  if (session.page.isClosed()) return false;
  return true;
}

/**
 * Find Chrome/Edge executable path
 */
function getChromePath(): string {
  const platform = process.platform;
  
  // Check environment variable first
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    console.log(`[Puppeteer] Using CHROME_PATH: ${process.env.CHROME_PATH}`);
    return process.env.CHROME_PATH;
  }
  
  if (platform === 'win32') {
    // Try common Windows paths
    const paths = [
      path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    ];
    
    for (const p of paths) {
      try {
        if (fs.existsSync(p)) {
          console.log(`[Puppeteer] Found browser at: ${p}`);
          return p;
        }
      } catch {
        // Continue to next path
      }
    }
  } else if (platform === 'darwin') {
    const macPaths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
    for (const p of macPaths) {
      if (fs.existsSync(p)) return p;
    }
  } else {
    const linuxPaths = [
      '/usr/bin/google-chrome',
      '/usr/bin/chromium-browser',
      '/usr/bin/chromium',
    ];
    for (const p of linuxPaths) {
      if (fs.existsSync(p)) return p;
    }
  }
  
  throw new Error('Could not find Chrome or Edge browser. Please install Chrome or set CHROME_PATH environment variable.');
}

/**
 * Get or create a browser session for a provider
 */
export async function getSession(provider: string): Promise<ProviderSession> {
  let session = sessions.get(provider);
  
  if (isSessionReady(session)) {
    // Check if browser is still connected
    try {
      await session.page.evaluate(() => true);
      session.lastActivity = Date.now();
      return session;
    } catch {
      // Browser crashed or closed, recreate
      console.log(`[Puppeteer] Browser for ${provider} disconnected, recreating...`);
      sessions.delete(provider);
    }
  } else if (session) {
    sessions.delete(provider);
  }
  
  console.log(`[Puppeteer] Creating new session for ${provider}`);
  
  const chromePath = getChromePath();
  
  // Create provider-specific user data directory for persistent login
  const providerDataDir = path.join(USER_DATA_DIR, provider);
  if (!fs.existsSync(providerDataDir)) {
    fs.mkdirSync(providerDataDir, { recursive: true });
  }
  
  let browser: Browser;
  try {
    browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: false, // Show the browser so user can log in
      defaultViewport: null,
      userDataDir: providerDataDir, // Persist cookies and login
      // CDP calls can exceed the default under heavy pages (Gemini/DeepSeek).
      protocolTimeout: 300000,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-infobars',
        '--window-size=1200,800',
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });
  } catch (launchError: unknown) {
    const errorMessage = launchError instanceof Error ? launchError.message : String(launchError || '');
    
    // Check if the error is related to profile being in use
    if (
      errorMessage.includes('already running') ||
      errorMessage.includes('profile') ||
      errorMessage.includes('lock') ||
      errorMessage.includes('SingletonLock') ||
      errorMessage.includes('user data directory') ||
      errorMessage.includes('in use')
    ) {
      throw new Error(
        `PROFILE_IN_USE: A Chrome window for ${provider} is already open from a previous session. ` +
        `Please close all Chrome windows that were opened by this app before starting a new chat.`
      );
    }
    
    // Re-throw other errors
    throw launchError;
  }
  
  // Get existing pages and use the first one (avoid empty tab)
  const pages = await browser.pages();
  const page = pages.length > 0 ? pages[0] : await browser.newPage();
  
  // Close any extra empty tabs
  for (let i = 1; i < pages.length; i++) {
    await pages[i].close();
  }
  
  // Set a realistic user agent
  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  );
  
  // Navigate to the provider
  const url = PROVIDER_URLS[provider];
  if (!url) {
    throw new Error(`Unknown provider: ${provider}`);
  }
  
  console.log(`[Puppeteer] Navigating to ${url}`);
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  
  session = {
    provider,
    browser,
    page,
    isAuthenticated: false,
    lastActivity: Date.now(),
  };
  
  sessions.set(provider, session);
  
  // Handle browser close event
  browser.on('disconnected', () => {
    console.log(`[Puppeteer] Browser for ${provider} was closed`);
    sessions.delete(provider);
  });
  
  return session;
}

/**
 * Check if a provider session is authenticated
 */
export async function checkAuth(provider: string): Promise<boolean> {
  try {
    const session = sessions.get(provider);
    if (!isSessionReady(session)) {
      sessions.delete(provider);
      return false;
    }
    
    const providerModule = getProvider(provider);
    if (!providerModule) return false;
    
    const isAuth = await providerModule.checkAuth(session.page);
    session.isAuthenticated = isAuth;
    
    return isAuth;
  } catch (error) {
    console.error(`[Puppeteer] checkAuth error for ${provider}:`, error);
    return false;
  }
}

/**
 * Send a message to a provider and get the response
 */
export async function sendMessage(
  provider: string,
  prompt: string,
  systemPrompt?: string
): Promise<SendMessageResponse> {
  console.log(`[Puppeteer] sendMessage to ${provider}`);

  if (providerInFlight.has(provider)) {
    return {
      provider,
      content: '',
      success: false,
      error: `${provider} is busy with a previous request`,
    };
  }
  providerInFlight.add(provider);
  
  try {
    const session = await getSession(provider);
    if (!session.page) {
      return {
        provider,
        content: '',
        success: false,
        error: 'No browser session available',
      };
    }
    
    const providerModule = getProvider(provider);
    if (!providerModule) {
      return {
        provider,
        content: '',
        success: false,
        error: `Provider ${provider} not implemented`,
      };
    }
    
    // Build full prompt
    const fullPrompt = systemPrompt 
      ? `${systemPrompt}\n\nNow respond to: ${prompt}`
      : prompt;
    
    const result = await providerModule.sendMessage(session.page, fullPrompt);
    session.lastActivity = Date.now();
    
    return result;
  } catch (error) {
    console.error(`[Puppeteer] sendMessage error for ${provider}:`, error);
    return {
      provider,
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  } finally {
    providerInFlight.delete(provider);
  }
}

/**
 * Send a message with a file attachment to a provider
 */
export async function sendMessageWithAttachment(
  provider: string,
  prompt: string,
  attachmentPath: string,
  systemPrompt?: string
): Promise<SendMessageResponse> {
  console.log(`[Puppeteer] sendMessageWithAttachment to ${provider}, file: ${attachmentPath}`);

  if (providerInFlight.has(provider)) {
    return {
      provider,
      content: '',
      success: false,
      error: `${provider} is busy with a previous request`,
    };
  }
  providerInFlight.add(provider);
  
  try {
    const session = await getSession(provider);
    if (!session.page) {
      return {
        provider,
        content: '',
        success: false,
        error: 'No browser session available',
      };
    }
    
    const providerModule = getProvider(provider);
    if (!providerModule) {
      return {
        provider,
        content: '',
        success: false,
        error: `Provider ${provider} not implemented`,
      };
    }
    
    // Upload the file first if provider supports it
    if (providerModule.uploadFile) {
      console.log(`[Puppeteer] Uploading file to ${provider}...`);
      const uploadSuccess = await providerModule.uploadFile(session.page, attachmentPath);
      if (!uploadSuccess) {
        console.warn(`[Puppeteer] File upload failed for ${provider}`);
        return {
          provider,
          content: '',
          success: false,
          error: `Attachment upload failed for ${provider}`,
        };
      }
      // Wait for upload to process
      await new Promise(r => setTimeout(r, 1000));
    } else {
      console.warn(`[Puppeteer] Provider ${provider} does not support file uploads`);
      return {
        provider,
        content: '',
        success: false,
        error: `${provider} does not support attachments`,
      };
    }
    
    // Build full prompt and send message
    const fullPrompt = systemPrompt 
      ? `${systemPrompt}\n\nNow respond to: ${prompt}`
      : prompt;
    
    const result = await providerModule.sendMessage(session.page, fullPrompt);
    session.lastActivity = Date.now();
    
    return result;
  } catch (error) {
    console.error(`[Puppeteer] sendMessageWithAttachment error for ${provider}:`, error);
    return {
      provider,
      content: '',
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  } finally {
    providerInFlight.delete(provider);
  }
}

/**
 * Start a new chat session
 */
export async function startNewChat(provider: string): Promise<void> {
  const session = await getSession(provider);
  if (!session.page) return;
  
  const providerModule = getProvider(provider);
  if (!providerModule) return;
  
  await providerModule.startNewChat(session.page);
}

/**
 * Close a browser session
 */
export async function closeSession(provider: string): Promise<void> {
  const session = sessions.get(provider);
  if (session?.browser) {
    try {
      await session.browser.close();
    } catch {
      // Browser may already be closed
    }
    sessions.delete(provider);
  }
}

/**
 * Close all browser sessions
 */
export async function closeAllSessions(): Promise<void> {
  for (const [provider] of sessions) {
    await closeSession(provider);
  }
}

/**
 * Get status of all sessions
 */
export function getStatus(): Record<string, { ready: boolean; authenticated: boolean }> {
  const status: Record<string, { ready: boolean; authenticated: boolean }> = {};
  
  for (const provider of Object.keys(PROVIDER_URLS)) {
    const session = sessions.get(provider);
    const ready = isSessionReady(session);
    if (!ready && session) {
      sessions.delete(provider);
    }
    status[provider] = {
      ready,
      authenticated: ready ? (session?.isAuthenticated ?? false) : false,
    };
  }
  
  return status;
}
