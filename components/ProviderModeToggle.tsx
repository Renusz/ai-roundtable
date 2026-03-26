/**
 * Provider Mode Toggle Component
 * Switches between API (OpenRouter) and Web UI automation modes
 * 
 * Note: All features unlocked for desktop. Web UI only available on desktop (not mobile).
 */

'use client';

import React from 'react';
import { IconApi, IconBrowser, IconInfoCircle } from '@tabler/icons-react';
import type { ProviderMode } from '@/lib/types';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { canUseWebUI, isMobile } from '@/lib/platform';

interface ProviderModeToggleProps {
  mode: ProviderMode;
  onModeChange: (mode: ProviderMode) => void;
  isWebUIAvailable: boolean;
  disabled?: boolean;
}

export function ProviderModeToggle({
  mode,
  onModeChange,
  isWebUIAvailable,
  disabled = false,
}: ProviderModeToggleProps) {
  const { t } = useLanguage();

  // Platform-based check: Web UI only available on desktop
  const platformAllows = isWebUIAvailable && canUseWebUI();
  const isMobileDevice = isMobile();

  // Web UI enabled if platform allows (no Pro check needed - all features unlocked)
  const webUIEnabled = platformAllows;

  return (
    <div className="space-y-2">
      <label className="text-sm font-medium text-gray-700 dark:text-neutral-300">
        {t("providerMode")}
      </label>

      <div className="grid grid-cols-2 gap-2">
        {/* API Mode */}
        <button
          onClick={() => onModeChange('api')}
          disabled={disabled}
          className={`
            flex flex-col items-center gap-2 p-3 rounded-lg border transition-all
            ${mode === 'api'
              ? 'border-blue-500 bg-blue-500/20'
              : 'border-gray-300 dark:border-white/10 bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/8'}
            ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
          `}
        >
          <IconApi size={24} className={mode === 'api' ? 'text-blue-500' : 'text-gray-500 dark:text-neutral-400'} />
          <span className={`text-sm font-medium ${mode === 'api' ? 'text-blue-500' : 'text-gray-700 dark:text-neutral-400'}`}>
            {t("apiMode")}
          </span>
          <span className="text-[10px] text-gray-500 dark:text-neutral-500 text-center">
            {t("openRouterBYOK")}
          </span>
        </button>

        {/* Web UI Mode */}
        <button
          onClick={() => {
            if (webUIEnabled) onModeChange('webui');
          }}
          disabled={disabled || !platformAllows}
          className={`
            relative flex flex-col items-center gap-2 p-3 rounded-lg border transition-all
            ${mode === 'webui'
              ? 'border-green-500 bg-green-500/20'
              : 'border-gray-300 dark:border-white/10 bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/8'}
            ${(disabled || !platformAllows) ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
          `}
        >
          <IconBrowser size={24} className={mode === 'webui' ? 'text-green-500' : 'text-gray-500 dark:text-neutral-400'} />
          <span className={`text-sm font-medium ${mode === 'webui' ? 'text-green-500' : 'text-gray-700 dark:text-neutral-400'}`}>
            {t("webUIMode")}
          </span>
          <span className="text-[10px] text-gray-500 dark:text-neutral-500 text-center">
            {t("freeBrowser")}
          </span>

          {/* Platform restriction overlay - only shown on mobile */}
          {!platformAllows && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60 rounded-lg">
              <span className="text-xs text-white text-center px-2">
                {isMobileDevice ? 'Desktop Only' : t("desktopAppOnly")}
              </span>
            </div>
          )}
        </button>
      </div>

      {/* Mode description */}
      <div className="flex items-start gap-2 mt-2 p-2 rounded bg-gray-100 dark:bg-white/5 text-xs text-gray-600 dark:text-neutral-500">
        <IconInfoCircle size={14} className="mt-0.5 flex-shrink-0" />
        <span>
          {mode === 'api' ? (
            <>
              <strong>{t("apiMode")}:</strong> {t("apiModeDesc")}
            </>
          ) : (
            <>
              <strong>{t("webUIMode")}:</strong> {t("webUIModeDesc")}
            </>
          )}
        </span>
      </div>
    </div>
  );
}

export default ProviderModeToggle;
