"use client";

import { Expandable, ExpandableCard, ExpandableCardContent, ExpandableCardHeader, ExpandableTrigger } from "@/components/ui/expandable";
import type { AgentConfig, OpenRouterModel } from "@/lib/types";
import { useLanguage } from "@/lib/i18n/LanguageContext";

export function AgentPanel({
  agents,
  models,
  onUpdate,
  onRemove,
  onForceSpeak,
  responseLengthMode,
}: {
  agents: AgentConfig[];
  models: OpenRouterModel[];
  onUpdate: (index: number, updates: Partial<AgentConfig>) => void;
  onRemove: (index: number) => void;
  onForceSpeak?: (modelId: string) => void; // Force-trigger a muted agent
  responseLengthMode?: 'global' | 'perAgent';
}) {
  const { t } = useLanguage();
  const responseLengthLabels = [
    t("responseLengthVeryShort"),
    t("responseLengthShort"),
    t("responseLengthMedium"),
    t("responseLengthLong"),
    t("responseLengthVeryLong"),
  ];
  if (agents.length === 0) {
    return (
      <div className="text-center text-[var(--muted-foreground)] py-4 text-sm">
        {t("selectModelsDesc")}
      </div>
    );
  }

  const getModelVariants = (modelId: string): string[] => {
    const model = models.find((m) => m.id === modelId);
    return model?.variants || [];
  };

  const getModelPricing = (
    modelId: string
  ): { prompt: string; completion: string } | null => {
    const model = models.find((m) => m.id === modelId);
    return model?.pricing || null;
  };

  return (
    <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2">
      {agents.map((agent, index) => {
        const variants = getModelVariants(agent.modelId);
        const hasOnlyFreeVariant = variants.length === 1 && variants[0] === "free";
        const pricing = getModelPricing(agent.modelId);

        return (
          <div
            key={`${agent.modelId}-${index}`}
            className="p-3 bg-[var(--muted)]/20 border border-[var(--border)] rounded-lg animate-fade-in"
          >
            <div className="flex items-center gap-2 mb-3">
              <input
                type="color"
                value={agent.color}
                onChange={(e) => onUpdate(index, { color: e.target.value })}
                className="w-6 h-6 rounded cursor-pointer border-0 p-0"
              />
              <input
                type="text"
                value={agent.displayName}
                onChange={(e) =>
                  onUpdate(index, { displayName: e.target.value })
                }
                className="bg-transparent border-none font-medium text-sm focus:ring-0 p-0 flex-1 min-w-0"
                placeholder="Display name"
              />
              <label className="toggle text-xs">
                <input
                  type="checkbox"
                  checked={agent.enabled}
                  onChange={(e) =>
                    onUpdate(index, { enabled: e.target.checked })
                  }
                />
                <span className="slider round"></span>
              </label>
              <button
                className="p-1 hover:bg-[var(--destructive)]/10 text-[var(--destructive)] rounded transition-colors"
                onClick={() => onRemove(index)}
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium text-[var(--muted-foreground)]">
                    Model
                  </span>
                  <div className="flex items-center gap-2">
                    {pricing && (
                      <span
                        className="font-mono text-[10px] text-green-500"
                        title="Input / Output per 1M tokens"
                      >
                        in ${(parseFloat(pricing.prompt) * 1000000).toFixed(2)}{" "}
                        / out $
                        {(parseFloat(pricing.completion) * 1000000).toFixed(2)}
                        /M
                      </span>
                    )}
                    {agent.variant && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--primary)]/10 text-[var(--primary)]">
                        {agent.variant}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-xs bg-[var(--background)] px-2 py-1.5 rounded border border-[var(--border)] truncate opacity-80">
                  {agent.modelId}
                </div>
              </div>

              {variants.length > 0 && (
                <div>
                  <label className="text-xs font-medium text-[var(--muted-foreground)] block mb-1">
                    Variant
                  </label>
                  <select
                    value={agent.variant || ""}
                    onChange={(e) =>
                      onUpdate(index, { variant: e.target.value || null })
                    }
                    disabled={
                      agent.modelId.includes("gemini-2.0-flash") ||
                      agent.modelId.includes("kimi-k2") ||
                      models.find(m => m.id === agent.modelId)?.name.includes("Kimi K2") ||
                      hasOnlyFreeVariant
                    }
                    className="input w-full text-xs py-1 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <option value="">Standard</option>
                    {variants.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs font-medium text-[var(--muted-foreground)] block mb-1">
                  {t("systemPrompt")}
                </label>
                <textarea
                  value={agent.systemPrompt}
                  onChange={(e) =>
                    onUpdate(index, { systemPrompt: e.target.value })
                  }
                  className="input w-full text-xs h-16 resize-none"
                  placeholder={t("agentInstructions")}
                />
              </div>

              {responseLengthMode === 'perAgent' && (
                <div>
                  <label className="text-xs font-medium text-[var(--muted-foreground)] block mb-1">
                    {t("responseLength")}: {responseLengthLabels[(agent.responseLength ?? 3) - 1] || responseLengthLabels[2]}
                  </label>
                  <input
                    type="range"
                    min="1"
                    max="5"
                    value={agent.responseLength ?? 3}
                    onChange={(e) => onUpdate(index, { responseLength: parseInt(e.target.value, 10) })}
                    className="w-full h-1 accent-[var(--primary)]"
                  />
                  <div className="flex justify-between text-[10px] text-[var(--muted-foreground)]">
                    <span>S</span>
                    <span>L</span>
                  </div>
                </div>
              )}

              {/* SillyTavern-inspired: Talkativeness & Mute */}
              <div className="flex items-center gap-3 pt-2 border-t border-[var(--border)]">
                {/* Mute toggle */}
                <button
                  onClick={() => onUpdate(index, { muted: !agent.muted })}
                  className={`p-1.5 rounded transition-colors ${agent.muted
                      ? "bg-red-500/20 text-red-500"
                      : "text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
                    }`}
                  title={agent.muted ? "Unmute agent" : "Mute agent (won't auto-reply)"}
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    {agent.muted ? (
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                    ) : (
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                    )}
                  </svg>
                </button>

                {/* Force Speak button - only for muted agents */}
                {agent.muted && onForceSpeak && (
                  <button
                    onClick={() => onForceSpeak(agent.modelId)}
                    className="p-1.5 rounded transition-colors bg-green-500/20 text-green-600 dark:text-green-400 hover:bg-green-500/30"
                    title="Force this agent to speak once (bypasses mute)"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </button>
                )}

                {/* Talkativeness slider */}
                <div className="flex-1 flex items-center gap-2">
                  <span className="text-[10px] text-[var(--muted-foreground)] whitespace-nowrap" title="How likely to speak when not mentioned (Natural order mode)">
                    Talkativeness
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={agent.talkativeness ?? 50}
                    onChange={(e) => onUpdate(index, { talkativeness: parseInt(e.target.value) })}
                    className="flex-1 h-1 accent-[var(--primary)]"
                    title={`${agent.talkativeness ?? 50}% - ${(agent.talkativeness ?? 50) < 30 ? 'Shy' : (agent.talkativeness ?? 50) > 70 ? 'Chatty' : 'Balanced'}`}
                  />
                  <span className="text-[10px] text-[var(--muted-foreground)] w-8 text-right">
                    {agent.talkativeness ?? 50}%
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AgentsCollapsible({
  agents,
  models,
  onUpdate,
  onRemove,
  onForceSpeak,
  responseLengthMode,
}: {
  agents: AgentConfig[];
  models: OpenRouterModel[];
  onUpdate: (index: number, updates: Partial<AgentConfig>) => void;
  onRemove: (index: number) => void;
  onForceSpeak?: (modelId: string) => void;
  responseLengthMode?: 'global' | 'perAgent';
}) {
  const { t } = useLanguage();

  return (
    <div className="w-full">
      <Expandable
        transitionDuration={0.4}
        easeType="easeInOut"
      >
        <ExpandableCard
          collapsedSize={{ width: undefined, height: 44 }}
          expandedSize={{ width: undefined, height: undefined }}
          className="w-full"
        >
          <ExpandableCardHeader className="p-0">
            <ExpandableTrigger className="flex items-center justify-between p-2 bg-[var(--muted)]/30 rounded-lg cursor-pointer hover:bg-[var(--muted)]/50 transition-colors w-full">
              <span className="font-medium text-sm">{t("agents")} ({agents.length})</span>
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

          <ExpandableCardContent className="p-0 flex flex-col overflow-hidden">
            <div className="pt-2">
              <AgentPanel
                agents={agents}
                models={models}
                onUpdate={onUpdate}
                onRemove={onRemove}
                onForceSpeak={onForceSpeak}
                responseLengthMode={responseLengthMode}
              />
            </div>
          </ExpandableCardContent>
        </ExpandableCard>
      </Expandable>
    </div>
  );
}
