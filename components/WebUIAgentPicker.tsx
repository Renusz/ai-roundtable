/**
 * Web UI Agent Picker Component
 * Allows users to select which Web UI providers to use in a group chat
 */

'use client';

import React, { useState } from 'react';
import { IconCheck, IconAlertCircle, IconLogin, IconLoader, IconX } from '@tabler/icons-react';
import type { WebUIProvider } from '@/lib/types';
import { connectWithPuppeteer } from '@/lib/tauri-bridge';

interface WebUIAgentPickerProps {
  selectedProviders: WebUIProvider[];
  onSelectionChange: (providers: WebUIProvider[]) => void;
  providerStatus: Record<WebUIProvider, { ready: boolean; authenticated: boolean }>;
  onStatusChange?: (provider: WebUIProvider, status: { ready: boolean; authenticated: boolean }) => void;
  disabled?: boolean;
}

interface ProviderInfo {
  id: WebUIProvider;
  name: string;
  color: string;
  icon: React.ReactNode;
  description: string;
}

import Image from 'next/image';

const PROVIDERS: ProviderInfo[] = [
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    color: '#10a37f',
    icon: <Image src="/ai-logos/chatgpt-icon.png" alt="ChatGPT" width={24} height={24} className="w-full h-full object-contain" />,
    description: 'OpenAI\'s ChatGPT',
  },
  {
    id: 'claude',
    name: 'Claude',
    color: '#d97706',
    icon: <Image src="/ai-logos/claude-ai-icon.png" alt="Claude" width={24} height={24} className="w-full h-full object-contain" />,
    description: 'Anthropic\'s Claude',
  },
  {
    id: 'gemini',
    name: 'Gemini',
    color: '#4285f4',
    icon: <Image src="/ai-logos/google-gemini-icon.png" alt="Gemini" width={24} height={24} className="w-full h-full object-contain" />,
    description: 'Google\'s Gemini',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    color: '#4e54c8',
    icon: <Image src="/ai-logos/deepseek-logo-icon.png" alt="DeepSeek" width={24} height={24} className="w-full h-full object-contain" />,
    description: 'DeepSeek AI',
  },
  {
    id: 'grok',
    name: 'Grok',
    color: '#000000',
    icon: <Image src="/ai-logos/grok-icon.png" alt="Grok" width={24} height={24} className="w-full h-full object-contain invert dark:invert-0" />,
    description: 'xAI\'s Grok',
  },
  {
    id: 'kimi',
    name: 'Kimi',
    color: '#6f57ff',
    icon: <Image src="/ai-logos/kimi-ai-icon.png" alt="Kimi" width={24} height={24} className="w-full h-full object-contain" />,
    description: 'Moonshot AI Kimi',
  },
  {
    id: 'zai',
    name: 'Z.AI',
    color: '#2563eb',
    icon: <Image src="/ai-logos/ZAI-icon.png" alt="Z.AI" width={24} height={24} className="w-full h-full object-contain" />,
    description: 'Zhipu Z.AI',
  },
];


export function WebUIAgentPicker({
  selectedProviders,
  onSelectionChange,
  providerStatus,
  onStatusChange,
  disabled = false,
}: WebUIAgentPickerProps) {
  const [loadingProvider, setLoadingProvider] = useState<WebUIProvider | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const toggleProvider = (providerId: WebUIProvider) => {
    if (disabled) return;
    
    if (selectedProviders.includes(providerId)) {
      onSelectionChange(selectedProviders.filter(p => p !== providerId));
    } else {
      onSelectionChange([...selectedProviders, providerId]);
    }
  };

  const handleLogin = async (e: React.MouseEvent, providerId: WebUIProvider) => {
    e.stopPropagation(); // Don't toggle selection
    setLoadingProvider(providerId);
    setErrorMessage(null);
    
    try {
      // Connect using Puppeteer - this opens a Chrome window
      const result = await connectWithPuppeteer(providerId);
      
      // Check if there was an error in the result
      if ('error' in result && result.error) {
        const errorStr = String(result.error);
        if (errorStr.includes('PROFILE_IN_USE')) {
          setErrorMessage(
            `Chrome windows from a previous session are still open. Please close all Chrome windows that were opened by this app, then try again.`
          );
          return;
        }
      }
      
      // Update status based on result
      if (onStatusChange) {
        onStatusChange(providerId, { 
          ready: result.connected, 
          authenticated: result.authenticated 
        });
      }
    } catch (error: unknown) {
      console.error(`Failed to connect to ${providerId}:`, error);
      
      const errorStr = error instanceof Error ? error.message : String(error);
      if (errorStr.includes('PROFILE_IN_USE')) {
        setErrorMessage(
          `Chrome windows from a previous session are still open. Please close all Chrome windows that were opened by this app, then try again.`
        );
      } else {
        setErrorMessage(`Failed to connect to ${providerId}. Please try again.`);
      }
    } finally {
      setLoadingProvider(null);
    }
  };

  return (
    <div className="space-y-2">
      <label className="text-sm font-medium text-neutral-300">
        Web UI Providers
      </label>
      
      {/* Error Banner */}
      {errorMessage && (
        <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-3 flex items-start gap-2">
          <IconAlertCircle size={18} className="text-yellow-500 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm text-yellow-200">{errorMessage}</p>
          </div>
          <button 
            onClick={() => setErrorMessage(null)}
            className="text-yellow-400 hover:text-yellow-300 shrink-0"
          >
            <IconX size={16} />
          </button>
        </div>
      )}
      
      <div className="grid grid-cols-1 gap-2">
        {PROVIDERS.map((provider) => {
          const isSelected = selectedProviders.includes(provider.id);
          const status = providerStatus[provider.id];
          const isAuthenticated = status?.authenticated ?? false;
          const isReady = status?.ready ?? false;
          const isLoading = loadingProvider === provider.id;

          return (
            <div
              key={provider.id}
              className={`
                relative flex items-center gap-3 p-3 rounded-lg border transition-all
                ${isSelected 
                  ? 'border-white/30 bg-white/10' 
                  : 'border-white/10 bg-white/5 hover:bg-white/8'}
                ${disabled ? 'opacity-50' : ''}
              `}
            >
              {/* Provider Icon - clickable to toggle */}
              <button
                onClick={() => toggleProvider(provider.id)}
                disabled={disabled}
                className="w-10 h-10 rounded-lg flex items-center justify-center cursor-pointer hover:scale-105 transition-transform"
                style={{ backgroundColor: `${provider.color}20` }}
              >
                <span style={{ color: provider.color }}>
                  {provider.icon}
                </span>
              </button>

              {/* Provider Info - clickable to toggle */}
              <button
                onClick={() => toggleProvider(provider.id)}
                disabled={disabled}
                className="flex-1 text-left cursor-pointer"
              >
                <div className="font-medium text-white">
                  {provider.name}
                </div>
                <div className="text-xs text-neutral-400">
                  {provider.description}
                </div>
              </button>

              {/* Login Button */}
              <button
                onClick={(e) => handleLogin(e, provider.id)}
                disabled={isLoading}
                className={`
                  px-3 py-1.5 rounded-md text-xs font-medium transition-all
                  flex items-center gap-1.5
                  ${isReady && isAuthenticated
                    ? 'bg-green-500/20 text-green-400 hover:bg-green-500/30'
                    : 'bg-blue-500/20 text-blue-400 hover:bg-blue-500/30'
                  }
                  ${isLoading ? 'opacity-50 cursor-wait' : 'cursor-pointer'}
                `}
                title={isAuthenticated ? 'Logged in! Click to reopen window' : 'Click to open browser and log in'}
              >
                {isLoading ? (
                  <IconLoader size={14} className="animate-spin" />
                ) : (
                  <IconLogin size={14} />
                )}
                {isReady && isAuthenticated ? 'Ready' : 'Setup'}
              </button>

              {/* Status Indicator */}
              <div className="flex items-center">
                {isReady && isAuthenticated && (
                  <span className="text-green-500" title="Ready to use">
                    <IconCheck size={18} />
                  </span>
                )}
                {(!isReady || !isAuthenticated) && (
                  <span className="text-yellow-500" title="Click Setup to configure">
                    <IconAlertCircle size={18} />
                  </span>
                )}
              </div>

              {/* Selection Indicator */}
              {isSelected && (
                <div 
                  className="absolute top-2 right-2 w-3 h-3 rounded-full"
                  style={{ backgroundColor: provider.color }}
                />
              )}
            </div>
          );
        })}
      </div>
      
      {/* Info text */}
      <p className="text-xs text-neutral-500 mt-2">
        Click <strong>Setup</strong> to open each provider&apos;s website and log in. Then click the provider icon to select it for chat.
      </p>
    </div>
  );
}

export default WebUIAgentPicker;

