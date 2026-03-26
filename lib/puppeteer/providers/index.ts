/**
 * Puppeteer Providers Index
 */

import type { Page } from 'puppeteer-core';
import type { SendMessageResponse } from '../types';

import * as chatgpt from './chatgpt';
import * as claude from './claude';
import * as gemini from './gemini';

import * as deepseek from './deepseek';
import * as grok from './grok';
import * as perplexity from './perplexity';
import * as kimi from './kimi';
import * as zai from './zai';

export interface ProviderModule {
  sendMessage: (page: Page, prompt: string) => Promise<SendMessageResponse>;
  checkAuth: (page: Page) => Promise<boolean>;
  startNewChat: (page: Page) => Promise<void>;
  uploadFile?: (page: Page, filePath: string) => Promise<boolean>;
}

const providers: Record<string, ProviderModule> = {
  chatgpt,
  claude,
  gemini,
  deepseek,
  grok,
  perplexity,
  kimi,
  zai,
};

export function getProvider(name: string): ProviderModule | null {
  return providers[name] || null;
}

export { chatgpt, claude, gemini, deepseek, grok, perplexity, kimi, zai };
