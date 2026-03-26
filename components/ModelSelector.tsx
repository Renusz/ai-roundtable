"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import Image from "next/image";
import { AnimatePresence, motion } from "framer-motion";
import { Expandable, ExpandableCard, ExpandableCardContent, ExpandableCardHeader, ExpandableTrigger } from "@/components/ui/expandable";
import AnimatedList from "@/components/AnimatedList";
import type { OpenRouterModel } from "@/lib/types";
import { getAiLogoPath } from "@/lib/logo-resolver";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import { isCodingOnlyModel } from "@/lib/model-utils";

const MODEL_SELECTOR_EXCLUDED_MODELS = [
  "openai/gpt-4",
  "openai/gpt-4-0314",
  "openai/o1-pro",
  "openai/o1",
  "openai/o3-pro",
  "openai/o3-deep-research",
  "openai/gpt-4o-2024-05-13",
  "openai/gpt-4-turbo",
  "openai/gpt-4-turbo-preview",
  "openai/gpt-3.5-turbo-16k",
  "openai/gpt-3.5-turbo-instruct",
  "openai/gpt-3.5-turbo-0613",
];

export function ModelSelector({
  models,
  selectedModels,
  onToggle,
  isLoading,
}: {
  models: OpenRouterModel[];
  selectedModels: Set<string>;
  onToggle: (modelId: string) => void;
  isLoading: boolean;
}) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const [freeOnly, setFreeOnly] = useState(true);

  // Sort options: 'cheapest' | 'expensive' | 'name' | 'context'
  const [sortBy, setSortBy] = useState<'cheapest' | 'expensive' | 'name' | 'context'>('cheapest');
  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const sortDropdownRef = useRef<HTMLDivElement | null>(null);

  // Budget filter: null = all, or 'cheap' | 'balanced' | 'premium'
  // Thresholds (per 1M tokens avg): Cheap < $0.50, Balanced $0.50-$5, Premium > $5
  const [budgetFilter, setBudgetFilter] = useState<'cheap' | 'balanced' | 'premium' | null>(null);
  const sortOptions: Array<{
    value: 'cheapest' | 'expensive' | 'name' | 'context';
    label: string;
  }> = [
    { value: 'cheapest', label: 'Cheapest' },
    { value: 'expensive', label: 'Premium' },
    { value: 'name', label: 'Name' },
    { value: 'context', label: 'Context' },
  ];

  useEffect(() => {
    if (!sortDropdownOpen) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (!sortDropdownRef.current) return;
      if (!sortDropdownRef.current.contains(event.target as Node)) {
        setSortDropdownOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSortDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [sortDropdownOpen]);

  // Curated providers - only show major providers with logos
  const CURATED_PROVIDERS = [
    'openai',
    'anthropic',
    'google',
    'deepseek',
    'x-ai',
    'moonshotai',
    'tngtech',
    'z-ai',
    'meta-llama',
    'nvidia',
    'qwen',
    'arcee-ai',
  ];

  const providerPriority: Record<string, number> = {
    openai: 1,
    google: 2,
    anthropic: 3,
    "x-ai": 4,
    deepseek: 5,
    "meta-llama": 6,
    qwen: 7,
    "z-ai": 8,
    tngtech: 9,
    nvidia: 10,
    "arcee-ai": 11,
    moonshotai: 12,
  };

  const isFreeModel = (m: OpenRouterModel) => {
    if (m.id.includes(":free")) return true;
    if (m.variants?.includes("free")) return true;
    if (!m.pricing?.prompt || !m.pricing?.completion) return false;
    const prompt = Number.parseFloat(m.pricing.prompt);
    const completion = Number.parseFloat(m.pricing.completion);
    return Number.isFinite(prompt) && Number.isFinite(completion) && prompt === 0 && completion === 0;
  };

  // Get unique providers with model counts
  const providerData = (() => {
    const counts = new Map<string, number>();
    for (const m of models) {
      if (MODEL_SELECTOR_EXCLUDED_MODELS.includes(m.id)) continue;
      if (isCodingOnlyModel(m)) continue;
      const provider = m.provider || m.id.split("/")[0];
      if (!CURATED_PROVIDERS.includes(provider)) continue;
      counts.set(provider, (counts.get(provider) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => {
        const priorityA = providerPriority[a[0]] ?? 99;
        const priorityB = providerPriority[b[0]] ?? 99;
        if (priorityA !== priorityB) return priorityA - priorityB;
        return a[0].localeCompare(b[0]);
      })
      .map(([name, count]) => ({ name, count }));
  })();



  // Helper to get average price per 1M tokens
  const getAvgPrice = (m: OpenRouterModel) => {
    const inp = parseFloat(m.pricing.prompt) * 1000000;
    const out = parseFloat(m.pricing.completion) * 1000000;
    return (inp + out) / 2;
  };

  // Filter models by selected provider
  const filteredModels = useMemo(() => {
    if (!selectedProvider) return [];

    const result = models.filter((m) => {
      const provider = m.provider || m.id.split("/")[0];
      const matchesProvider = provider === selectedProvider;
      const matchesSearch =
        search === "" ||
        m.name.toLowerCase().includes(search.toLowerCase()) ||
        m.id.toLowerCase().includes(search.toLowerCase());

      const isExcluded = MODEL_SELECTOR_EXCLUDED_MODELS.some(excluded =>
        m.id === excluded || m.id.includes(excluded)
      );
      const isCoderOnly = isCodingOnlyModel(m);
      const matchesFree = !freeOnly || isFreeModel(m);

      // Budget filter
      let matchesBudget = true;
      if (budgetFilter) {
        const avgPrice = getAvgPrice(m);
        if (budgetFilter === 'cheap') matchesBudget = avgPrice < 0.5;
        else if (budgetFilter === 'balanced') matchesBudget = avgPrice >= 0.5 && avgPrice <= 5;
        else if (budgetFilter === 'premium') matchesBudget = avgPrice > 5;
      }

      return matchesProvider && matchesSearch && !isExcluded && !isCoderOnly && matchesBudget && matchesFree;
    });

    // Sort
    result.sort((a, b) => {
      switch (sortBy) {
        case 'cheapest':
          return getAvgPrice(a) - getAvgPrice(b);
        case 'expensive':
          return getAvgPrice(b) - getAvgPrice(a);
        case 'name':
          return a.name.localeCompare(b.name);
        case 'context':
          return (b.context_length || 0) - (a.context_length || 0);
        default:
          return 0;
      }
    });

    return result;
  }, [models, selectedProvider, search, sortBy, budgetFilter, freeOnly]);

  const getProviderLogoPath = (provider: string): string | null => {
    const logos: Record<string, string> = {
      openai: "/ai-logos/chatgpt-icon.png",
      anthropic: "/ai-logos/claude-ai-icon.png",
      google: "/ai-logos/google-gemini-icon.png",
      deepseek: "/ai-logos/deepseek-logo-icon.png",
      "x-ai": "/ai-logos/grok-icon.png",
      perplexity: "/ai-logos/perplexity-ai-icon.webp",
      kimi: "/ai-logos/kimi-ai-icon.png",
      zai: "/ai-logos/ZAI-icon.png",
      moonshotai: "/ai-logos/kimi-ai-icon.png",
      "meta-llama": "/ai-logos/MetaIcon.png",
      qwen: "/ai-logos/Qwen-Icon.png",
      "z-ai": "/ai-logos/ZAI-icon.png",
      tngtech: "/ai-logos/TNGIcon.png",
      nvidia: "/ai-logos/Nvidia-Icon.png",
      "arcee-ai": "/ai-logos/Arcee-Icon.png",
    };
    return logos[provider] || null;
  };

  const getProviderDisplayName = (provider: string) => {
    const displayNames: Record<string, string> = {
      openai: "OpenAI",
      anthropic: "Anthropic",
      google: "Google",
      deepseek: "DeepSeek",
      "x-ai": "xAI",
      perplexity: "Perplexity",
      kimi: "Kimi",
      zai: "Z.AI",
      moonshotai: "Moonshot",
      "meta-llama": "Meta",
      qwen: "Qwen",
      "z-ai": "Z.AI",
      tngtech: "TNG",
      nvidia: "Nvidia",
      "arcee-ai": "Arcee",
    };
    return (
      displayNames[provider] ||
      provider.charAt(0).toUpperCase() + provider.slice(1)
    );
  };

  return (
    <div className="w-full">
      <Expandable
        onCollapseEnd={() => setSelectedProvider(null)}
        transitionDuration={0.4}
        easeType="easeInOut"
      >
        <ExpandableCard
          collapsedSize={{ width: undefined, height: 56 }}
          expandedSize={{ width: undefined, height: undefined }}
          className="w-full"
        >
          <ExpandableCardHeader className="p-0">
            <ExpandableTrigger className="flex items-center justify-between p-3 bg-[var(--muted)]/30 rounded-lg cursor-pointer hover:bg-[var(--muted)]/50 transition-colors w-full">
              <span className="font-medium text-sm">
                {t("addModelsToChat")} ({selectedModels.size})
              </span>
              <svg
                className="w-5 h-5 transition-transform duration-300"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </ExpandableTrigger>
          </ExpandableCardHeader>

          <ExpandableCardContent className="p-0 flex flex-col h-full overflow-hidden">
            <div className="p-2 h-full flex flex-col">
              {!selectedProvider ? (
                // Provider selection view
                <div className="space-y-1 overflow-y-auto">
                  {isLoading ? (
                    <div className="p-4 text-center text-[var(--muted)] text-sm">
                      {t("loadingModels")}
                    </div>
                  ) : (
                    providerData.map(({ name, count }) => (
                      <button
                        key={name}
                        onClick={() => setSelectedProvider(name)}
                        className="w-full flex items-center justify-between p-3 rounded-lg hover:bg-[var(--muted)]/50 transition-colors text-left"
                      >
                        <div className="flex items-center gap-2">
                          {getProviderLogoPath(name) ? (
                            <Image
                              src={getProviderLogoPath(name)!}
                              alt={name}
                              width={20}
                              height={20}
                              unoptimized
                              className="w-5 h-5 rounded object-cover"
                            />
                          ) : (
                            <div className="w-5 h-5 rounded bg-[var(--muted)] flex items-center justify-center text-xs font-bold">
                              {name[0].toUpperCase()}
                            </div>
                          )}
                          <span className="font-medium">
                            {getProviderDisplayName(name)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[var(--muted-foreground)]">
                            {count} models
                          </span>
                          <svg
                            className="w-4 h-4 text-[var(--muted-foreground)]"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth={2}
                              d="M9 5l7 7-7 7"
                            />
                          </svg>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              ) : (
                // Model selection view
                <>
                  <div className="p-2 border-b border-[var(--border)] bg-[var(--muted)]/20">
                    <div className="flex items-center gap-2 mb-2">
                      <button
                        onClick={() => {
                          setSelectedProvider(null);
                          setSearch("");
                        }}
                        className="p-1 hover:bg-[var(--muted)] rounded transition-colors"
                        title={t("backToProviders")}
                      >
                        <svg
                          className="w-5 h-5"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth={2}
                            d="M15 19l-7-7 7-7"
                          />
                        </svg>
                      </button>
                      <span className="font-medium text-sm">
                        {getProviderDisplayName(selectedProvider)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        className="input h-10 min-w-0 flex-1 text-sm"
                        placeholder={t("searchModels")}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                      {/* Sort dropdown */}
                      <div ref={sortDropdownRef} className="relative w-[132px] shrink-0">
                        <button
                          type="button"
                          onClick={() => setSortDropdownOpen((prev) => !prev)}
                          className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--muted)]/35 pl-3 pr-10 text-left text-sm font-medium text-[var(--foreground)] cursor-pointer transition-colors hover:bg-[var(--muted)]/55 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/20"
                          title="Sort models"
                          aria-haspopup="listbox"
                          aria-expanded={sortDropdownOpen}
                        >
                          {sortOptions.find((option) => option.value === sortBy)?.label || "Cheapest"}
                        </button>
                        <svg
                          className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--muted-foreground)] transition-transform duration-150 ${sortDropdownOpen ? 'rotate-180' : ''}`}
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                        <AnimatePresence>
                          {sortDropdownOpen && (
                            <motion.div
                              initial={{ opacity: 0, y: -4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: -4 }}
                              transition={{ duration: 0.14 }}
                              className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)] shadow-lg"
                              role="listbox"
                            >
                              {sortOptions.map((option) => {
                                const isActive = sortBy === option.value;
                                return (
                                  <button
                                    key={option.value}
                                    type="button"
                                    onClick={() => {
                                      setSortBy(option.value);
                                      setSortDropdownOpen(false);
                                    }}
                                    className={`w-full px-3 py-2 text-left text-sm transition-colors ${
                                      isActive
                                        ? "bg-neutral-300 text-neutral-900 dark:bg-neutral-700 dark:text-neutral-100"
                                        : "text-[var(--foreground)] hover:bg-neutral-800 hover:text-white dark:hover:bg-neutral-600 dark:hover:text-white"
                                    }`}
                                    role="option"
                                    aria-selected={isActive}
                                  >
                                    {option.label}
                                  </button>
                                );
                              })}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>
                    {/* Budget + free filter chips */}
                    <div className="flex gap-1.5 mt-2 flex-wrap">
                      <button
                        onClick={() => setFreeOnly((prev) => !prev)}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${freeOnly
                            ? "bg-emerald-500/20 border-emerald-500 text-emerald-600 dark:text-emerald-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="Show only free models"
                      >
                        Free only
                      </button>
                      <button
                        onClick={() => setBudgetFilter(budgetFilter === 'cheap' ? null : 'cheap')}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${budgetFilter === 'cheap'
                            ? "bg-green-500/20 border-green-500 text-green-600 dark:text-green-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="< $0.50 / 1M tokens (avg)"
                      >
                        Cheap
                      </button>
                      <button
                        onClick={() => setBudgetFilter(budgetFilter === 'balanced' ? null : 'balanced')}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${budgetFilter === 'balanced'
                            ? "bg-yellow-500/20 border-yellow-500 text-yellow-600 dark:text-yellow-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="$0.50 - $5 / 1M tokens (avg)"
                      >
                        Balanced
                      </button>
                      <button
                        onClick={() => setBudgetFilter(budgetFilter === 'premium' ? null : 'premium')}
                        className={`px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${budgetFilter === 'premium'
                            ? "bg-purple-500/20 border-purple-500 text-purple-600 dark:text-purple-400"
                            : "border-[var(--border)] text-[var(--muted-foreground)] hover:bg-[var(--muted)]/50"
                          }`}
                        title="> $5 / 1M tokens (avg)"
                      >
                        Premium
                      </button>
                      {budgetFilter && (
                        <button
                          onClick={() => setBudgetFilter(null)}
                          className="px-2 py-1 rounded-md text-[10px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 overflow-hidden">
                    {filteredModels.length === 0 ? (
                      <div className="p-4 text-center text-[var(--muted)] text-sm">
                        {t("noModelsFound")}
                      </div>
                    ) : (
                      <AnimatedList
                        items={filteredModels}
                        displayScrollbar={false}
                        showGradients={false}
                        className="w-full h-auto"
                        itemClassName="!bg-transparent !p-0 !mb-2"
                        renderItem={(model) => (
                          <label
                            className={`flex items-center gap-3 p-2 rounded-md hover:bg-[var(--muted)]/50 cursor-pointer transition-colors w-full border border-[var(--border)] mb-0.5 ${selectedModels.has(model.id)
                                ? "bg-[var(--primary)]/5 border-[var(--primary)]/30"
                                : "bg-[var(--card)]"
                              }`}
                            onClick={(e) => {
                              e.preventDefault();
                              onToggle(model.id);
                            }}
                          >
                            <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${selectedModels.has(model.id) ? "border-green-500 bg-green-500/10" : "border-[var(--border)]"}`}>
                              {selectedModels.has(model.id) && (
                                <svg className="w-3 h-3 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                              )}
                            </div>
                            <div className="flex-1 min-w-0 text-left">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium truncate text-[var(--foreground)]">
                                  {model.name}
                                </span>
                                {isFreeModel(model) && (
                                  <span className="text-[10px] bg-green-500 text-white px-1.5 py-0.5 rounded font-bold shrink-0">
                                    FREE AVAILABLE
                                  </span>
                                )}
                              </div>
                              <div className="flex justify-between items-center text-xs text-[var(--muted-foreground)] mt-0.5">
                                <span
                                  className="font-mono truncate"
                                  title="Input / Output per 1M tokens"
                                >
                                  in $
                                  {(
                                    parseFloat(model.pricing.prompt) * 1000000
                                  ).toFixed(3)}{" "}
                                  / out $
                                  {(
                                    parseFloat(model.pricing.completion) * 1000000
                                  ).toFixed(3)}
                                  /M
                                </span>
                                {model.variants && model.variants.length > 0 && (
                                  <span className="truncate opacity-75 ml-2">
                                    {model.variants.filter((v: string) => v !== 'free').join(', ')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </label>
                        )}
                      />
                    )}
                  </div>
                </>
              )}
            </div>
          </ExpandableCardContent>
        </ExpandableCard>
      </Expandable>
    </div>
  );
}
