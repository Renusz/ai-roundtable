"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { driver, DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import "./tour.css";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import { ORCHESTRATION_PRESETS } from "@/lib/presets";
import type { OrchestrationPreset } from "@/lib/presets";

interface AppTourProps {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  hasActiveChat: boolean;
  apiKeyConfigured: boolean; // Don't start tour until API key is set
  openSettingsModal?: () => void;
  openChatSettings?: () => void;
  closeChatSettings?: () => void;
}

// Find the VISIBLE element with the given selector
function findVisibleElement(selector: string): Element | null {
  const elements = document.querySelectorAll(selector);
  for (const el of elements) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

// Create steps with visible element references
function createVisibleSteps(stepConfigs: { selector?: string; title: string; description: string }[]): DriveStep[] {
  return stepConfigs.map(config => {
    if (!config.selector) {
      return { popover: { title: config.title, description: config.description } };
    }
    
    const visibleEl = findVisibleElement(config.selector);
    if (visibleEl) {
      return { element: visibleEl as HTMLElement, popover: { title: config.title, description: config.description } };
    }
    return { element: config.selector, popover: { title: config.title, description: config.description } };
  });
}

type TranslationKey = Parameters<ReturnType<typeof useLanguage>["t"]>[0];

function toPascalCase(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function getPresetTourCopy(preset: OrchestrationPreset, t: ReturnType<typeof useLanguage>["t"]) {
  const baseKey = toPascalCase(preset.id);
  const nameKey = `mode${baseKey}Name` as TranslationKey;
  const descKey = `mode${baseKey}Desc` as TranslationKey;
  const title = t(nameKey);
  const description = t(descKey);
  return {
    title: title === String(nameKey) ? preset.name : title,
    description: description === String(descKey) ? preset.description : description,
  };
}

export function AppTour({ sidebarOpen, setSidebarOpen, hasActiveChat, apiKeyConfigured, openChatSettings, closeChatSettings }: AppTourProps) {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<'none' | 'sidebar' | 'chat'>('none');
  const sidebarTourRan = useRef(false);
  const chatTourRan = useRef(false);

  // Build tour step configs with translations
  const getSidebarStepConfig = useCallback(() => [
    { title: t("tourWelcomeTitle"), description: t("tourWelcomeDesc") },
    { selector: "#tour-sidebar", title: t("tourSidebarTitle"), description: t("tourSidebarDesc") },
    { selector: "#tour-new-chat-btn", title: t("tourNewChatTitle"), description: t("tourNewChatDesc") },
    { selector: "#tour-search-input", title: t("tourSearchTitle"), description: t("tourSearchDesc") },
    { selector: "#tour-credits-widget", title: t("tourCreditsTitle"), description: t("tourCreditsDesc") },
    { selector: "#tour-preferences-btn", title: t("tourPreferencesTitle"), description: t("tourPreferencesDesc") },
    { title: t("tourReadyTitle"), description: t("tourReadyDesc") },
  ], [t]);

  const getChatPhase1Config = useCallback(() => [
    { title: t("tourChatModeTitle"), description: t("tourChatModeDesc") },
    { selector: "#tour-settings-btn", title: t("tourSettingsTitle"), description: t("tourSettingsDesc") },
  ], [t]);

  const getChatPhase2Config = useCallback(() => {
    const modeSteps = ORCHESTRATION_PRESETS.map((preset) => {
      const copy = getPresetTourCopy(preset, t);
      return {
        selector: `#tour-preset-${preset.id}`,
        title: copy.title,
        description: copy.description,
      };
    });

    return [
      { selector: "#tour-model-selector", title: t("tourModelsTitle"), description: t("tourModelsDesc") },
      { selector: "#tour-conversation-mode", title: t("tourConvModeTitle"), description: t("tourConvModeDesc") },
      ...modeSteps,
      // Response style intro
      { selector: "#tour-response-style", title: t("tourResponseTitle"), description: t("tourResponseDesc") },
      // Individual response styles
      { selector: "#tour-style-sequential", title: t("tourStyleSequentialTitle"), description: t("tourStyleSequentialDesc") },
      { selector: "#tour-style-parallel", title: t("tourStyleParallelTitle"), description: t("tourStyleParallelDesc") },
      { selector: "#tour-style-natural", title: t("tourStyleNaturalTitle"), description: t("tourStyleNaturalDesc") },
      { selector: "#tour-style-pooled", title: t("tourStylePooledTitle"), description: t("tourStylePooledDesc") },
      // Temperature and tokens
      { selector: "#tour-temperature", title: t("tourTempTitle"), description: t("tourTempDesc") },
      { selector: "#tour-max-tokens", title: t("tourTokensTitle"), description: t("tourTokensDesc") },
    ];
  }, [t]);

  const getChatPhase3Config = useCallback(() => [
    { selector: "#tour-chat-area", title: t("tourChatAreaTitle"), description: t("tourChatAreaDesc") },
    { selector: "#tour-input-area", title: t("tourInputTitle"), description: t("tourInputDesc") },
    { selector: "#tour-mobile-menu", title: t("tourMenuTitle"), description: t("tourMenuDesc") },
    { title: t("tourCompleteTitle"), description: t("tourCompleteDesc") },
  ], [t]);

  useEffect(() => {
    // Don't start tour until API key has been configured
    if (!apiKeyConfigured) return;
    
    const sidebarSeen = localStorage.getItem("tour_sidebar_seen");
    const chatSeen = localStorage.getItem("tour_chat_seen");
    let nextPhase: 'none' | 'sidebar' | 'chat' = 'none';

    if (!sidebarSeen && !sidebarTourRan.current) {
      nextPhase = 'sidebar';
    } else if (!chatSeen && hasActiveChat && !chatTourRan.current) {
      nextPhase = 'chat';
    }

    const timer = window.setTimeout(() => {
      setPhase(nextPhase);
    }, 0);

    return () => {
      window.clearTimeout(timer);
    };
  }, [hasActiveChat, apiKeyConfigured]);

  // SIDEBAR TOUR
  useEffect(() => {
    if (phase !== 'sidebar' || sidebarTourRan.current) return;
    sidebarTourRan.current = true;

    // Lock sidebar open for tour
    document.body.setAttribute('data-tour-mode', 'true');
    if (!sidebarOpen) {
      setSidebarOpen(true);
    }
    
    setTimeout(() => {
      const steps = createVisibleSteps(getSidebarStepConfig());
      
      const tourDriver = driver({
        showProgress: true,
        steps: steps,
        stagePadding: 4,
        onDestroyStarted: () => {
          localStorage.setItem("tour_sidebar_seen", "true");
          document.body.removeAttribute('data-tour-mode');
          setPhase('none');
          tourDriver.destroy();
        },
      });
      tourDriver.drive();
    }, 2000);
  }, [phase, sidebarOpen, setSidebarOpen, getSidebarStepConfig]);

  // CHAT TOUR
  useEffect(() => {
    if (phase !== 'chat' || !hasActiveChat || chatTourRan.current) return;
    chatTourRan.current = true;

    setTimeout(() => {
      const phase1Configs = getChatPhase1Config();
      const phase2Configs = getChatPhase2Config();
      const phase3Configs = getChatPhase3Config();
      const allStepConfigs = [
        ...phase1Configs,
        ...phase2Configs,
        ...phase3Configs,
      ];
      
      const steps = createVisibleSteps(allStepConfigs);
      const openSettingsIndex = allStepConfigs.findIndex(
        (config) => config.selector === "#tour-settings-btn"
      );
      const closeSettingsIndex = allStepConfigs.findIndex(
        (config) => config.selector === "#tour-max-tokens"
      );
      
      const tourDriver = driver({
        showProgress: true,
        steps: steps,
        stagePadding: 4,
        onNextClick: () => {
          const currentIndex = tourDriver.getActiveIndex();
          
          if (openSettingsIndex !== -1 && currentIndex === openSettingsIndex && openChatSettings) {
            openChatSettings();
            setTimeout(() => {
              tourDriver.moveNext();
            }, 500);
            return;
          }
          
          // Close chat settings after max tokens step
          if (closeSettingsIndex !== -1 && currentIndex === closeSettingsIndex && closeChatSettings) {
            closeChatSettings();
            setTimeout(() => {
              tourDriver.moveNext();
            }, 300);
            return;
          }
          
          tourDriver.moveNext();
        },
        onDestroyStarted: () => {
          localStorage.setItem("tour_chat_seen", "true");
          setPhase('none');
          tourDriver.destroy();
        },
      });
      tourDriver.drive();
    }, 1000);
  }, [phase, hasActiveChat, openChatSettings, closeChatSettings, getChatPhase1Config, getChatPhase2Config, getChatPhase3Config]);

  return null;
}

export function resetGuidedTour() {
  localStorage.removeItem("tour_sidebar_seen");
  localStorage.removeItem("tour_chat_seen");
  window.location.reload();
}
