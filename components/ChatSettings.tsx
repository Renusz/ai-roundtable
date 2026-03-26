"use client";

import { useEffect } from "react";
import type { AgentConfig, ChatPolicy } from "@/lib/types";
import { DEFAULT_AUTO_CONTINUE, DEFAULT_COURTROOM_SETTINGS, DEFAULT_DIVERGE_CONVERGE_SETTINGS, DEFAULT_RED_TEAM_SETTINGS, DEFAULT_TOURNAMENT_SETTINGS } from "@/lib/types";
import type { ProviderMode, WebUIProvider } from "@/lib/types";
import { ALL_WEBUI_PROVIDERS, getWebUIProviderDisplayName } from "@/lib/webui-orchestration";
import { ORCHESTRATION_PRESETS, detectCurrentPreset, applyPreset } from "@/lib/presets";
import { useLanguage } from "@/lib/i18n/LanguageContext";
import ElasticSlider from "@/components/ElasticSlider";

export function ChatSettings({
  policy,
  onUpdate,
  agents,
  providerMode = 'api',
  webUIProviders = ALL_WEBUI_PROVIDERS,
}: {
  policy: ChatPolicy;
  onUpdate: (updates: Partial<ChatPolicy>) => void;
  agents: AgentConfig[];
  providerMode?: ProviderMode;
  webUIProviders?: WebUIProvider[];
}) {
  const { t } = useLanguage();
  const isCouncilMode = policy.mode === 'council';
  const isStandardMode = policy.mode === 'nRoundsThenPause' || policy.mode === 'userRequiredEveryRound';
  const isTournamentApiMode = providerMode === 'api' && policy.mode === 'tournament';
  const isPipelineMode = !isStandardMode && !isCouncilMode;
  const enabledAgents = agents.filter(a => a.enabled);
  const isWebUIMode = providerMode === 'webui';
  const webUIProviderOptions = webUIProviders.length > 0 ? webUIProviders : ALL_WEBUI_PROVIDERS;
  const isWebUIStageMode = isWebUIMode && (isCouncilMode || isPipelineMode);

  // Enforce Standard-mode UI constraints:
  // - Parallel is single-round Q&A (roundLimit forced to 1)
  useEffect(() => {
    if (!isStandardMode) return;
    if (policy.mode !== 'nRoundsThenPause') return;
    if (policy.agentOrder !== 'parallel') return;
    if (policy.roundLimit === 1) return;
    onUpdate({ roundLimit: 1 });
  }, [isStandardMode, policy.mode, policy.agentOrder, policy.roundLimit, onUpdate]);

  useEffect(() => {
    if (!isTournamentApiMode) return;
    if (policy.agentOrder === 'sequential' || policy.agentOrder === 'parallel') return;
    onUpdate({ agentOrder: 'sequential' });
  }, [isTournamentApiMode, policy.agentOrder, onUpdate]);

  const presetTranslations: Record<string, { name: string; description: string }> = {
    standard: {
      name: t("modeStandardName"),
      description: t("modeStandardDesc"),
    },
    council: {
      name: t("modeCouncilName"),
      description: t("modeCouncilDesc"),
    },
    divergeConverge: {
      name: t("modeDivergeConvergeName"),
      description: t("modeDivergeConvergeDesc"),
    },
    redTeam: {
      name: t("modeRedTeamName"),
      description: t("modeRedTeamDesc"),
    },
    courtroom: {
      name: t("modeCourtroomName"),
      description: t("modeCourtroomDesc"),
    },
    tournament: {
      name: t("modeTournamentName"),
      description: t("modeTournamentDesc"),
    },
  };

  const behaviorLabel = (() => {
    if (isTournamentApiMode) {
      return policy.agentOrder === 'parallel'
        ? 'Tournament stages run in parallel'
        : 'Tournament stages run sequentially';
    }
    const R = policy.mode === 'nRoundsThenPause' ? policy.roundLimit : 1;
    switch (policy.agentOrder) {
      case 'sequential':
        return R === 1 ? t("presetRoundRobinName") : t("presetFreeDiscussionName");
      case 'parallel':
        return R === 1 ? t("presetPanelQAName") : t("behaviorMultiShotQA");
      case 'natural':
        return R === 1 ? t("behaviorNaturalSingle") : t("presetNaturalFlowName");
      case 'pooled':
        return R === 1 ? t("behaviorPooledSingle") : t("presetPooledName");
      default:
        return t("presetRoundRobinName");
    }
  })();

  const responseLengthMode = policy.responseLengthMode ?? 'global';
  const responseLengthValue = Math.min(5, Math.max(1, Math.round(policy.responseLength ?? 3)));
  const webUIResponseLengthValue = Math.min(4, Math.max(1, Math.round(policy.responseLength ?? 3)));
  const responseLengthLabels = [
    t("responseLengthVeryShort"),
    t("responseLengthShort"),
    t("responseLengthMedium"),
    t("responseLengthLong"),
    t("responseLengthVeryLong"),
  ];
  const responseLengthLabel = responseLengthLabels[responseLengthValue - 1] ?? responseLengthLabels[2];

  return (
    <div className="space-y-4">
      <div id="tour-conversation-mode">
        <label className="block text-sm font-medium mb-2">
          {t("conversationMode")}
        </label>
        {/* Preset Card Grid */}
        <div className="grid grid-cols-2 gap-2">
          {ORCHESTRATION_PRESETS
            .map(preset => {
              const isActive = detectCurrentPreset(policy) === preset.id;
              const presetCopy = presetTranslations[preset.id];
              const presetName = presetCopy?.name || preset.name;
              const presetDescription = presetCopy?.description || preset.description;
              return (
                <button
                  key={preset.id}
                  id={`tour-preset-${preset.id}`}
                  onClick={() => {
                    const newPolicy = applyPreset(preset.id, policy);
                    // Set chairman defaults for council mode
                    if (preset.id === 'council' && enabledAgents.length > 0 && !isWebUIMode) {
                      newPolicy.councilSettings = {
                        enabled: true,
                        chairmanModelId:
                          policy.councilSettings?.chairmanModelId ||
                          enabledAgents[0]?.modelId ||
                          null,
                      };
                    }
                    if (preset.id === 'council' && isWebUIMode) {
                      newPolicy.councilSettings = {
                        enabled: true,
                        chairmanModelId:
                          policy.councilSettings?.chairmanModelId ||
                          webUIProviderOptions[0] ||
                          null,
                      };
                    }
                    onUpdate(newPolicy);
                  }}
                  className={`p-2 rounded-lg border text-left transition-all relative ${isActive
                      ? "border-[var(--primary)] bg-[var(--primary)]/10"
                      : "border-[var(--border)] hover:border-[var(--primary)]/50 hover:bg-[var(--muted)]/30"
                    }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-medium ${isActive ? "text-[var(--primary)]" : ""}`}>
                      {presetName}
                    </span>
                    {isWebUIMode && (
                      <span className="text-[9px] uppercase tracking-wide text-[var(--muted-foreground)]">
                        Simulated (Web UI)
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] text-[var(--muted-foreground)] leading-tight mt-0.5">
                    {presetDescription}
                  </p>
                </button>
              );
            })}
        </div>
        {isWebUIMode && (
          <p className="text-[10px] text-[var(--muted-foreground)] mt-2">
            Web UI modes are simulated with prompt injection (no true system-role control).
          </p>
        )}
        {isWebUIMode && !isStandardMode && (
          <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
            Role assignment uses provider order: 1st=primary, then 2nd/3rd/etc for stage roles.
          </p>
        )}

        {isWebUIStageMode && (
          <div className="mt-3 p-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/20 space-y-3">
            <div className="text-xs font-medium">Web UI role assignment</div>
            <p className="text-[10px] text-[var(--muted-foreground)]">
              Pick which Web UI provider fills each role. If left blank, provider order is used.
            </p>
            {webUIProviders.length === 0 && (
              <p className="text-[10px] text-amber-500">
                Select Web UI providers above to enable role assignment.
              </p>
            )}

            {isCouncilMode && (
              <div className="space-y-2">
                <label className="block text-xs font-medium">Chairman</label>
                <select
                  value={policy.councilSettings?.chairmanModelId || ''}
                  onChange={(e) => onUpdate({
                    councilSettings: {
                      enabled: true,
                      chairmanModelId: e.target.value || null,
                    },
                  })}
                  className="input w-full text-sm"
                >
                  <option value="">Auto</option>
                  {webUIProviderOptions.map((provider) => (
                    <option key={provider} value={provider}>
                      {getWebUIProviderDisplayName(provider)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {policy.mode === 'divergeConverge' && (
              <div className="space-y-2">
                <label className="block text-xs font-medium">Synthesizer</label>
                <select
                  value={policy.divergeConvergeSettings?.synthesizerModelId || ''}
                  onChange={(e) => {
                    const base = policy.divergeConvergeSettings ?? DEFAULT_DIVERGE_CONVERGE_SETTINGS;
                    onUpdate({
                      divergeConvergeSettings: {
                        ...base,
                        synthesizerModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">Auto</option>
                  {webUIProviderOptions.map((provider) => (
                    <option key={provider} value={provider}>
                      {getWebUIProviderDisplayName(provider)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {policy.mode === 'redTeam' && (
              <div className="space-y-3">
                <div className="space-y-2">
                  <label className="block text-xs font-medium">Builder</label>
                  <select
                    value={policy.redTeamSettings?.builderModelId || ''}
                    onChange={(e) => {
                      const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                      onUpdate({
                        redTeamSettings: {
                          ...base,
                          builderModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Red Team</label>
                  <select
                    value={policy.redTeamSettings?.redTeamModelId || ''}
                    onChange={(e) => {
                      const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                      onUpdate({
                        redTeamSettings: {
                          ...base,
                          redTeamModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Judge</label>
                  <select
                    value={policy.redTeamSettings?.judgeModelId || ''}
                    onChange={(e) => {
                      const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                      onUpdate({
                        redTeamSettings: {
                          ...base,
                          judgeModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {policy.mode === 'courtroom' && (
              <div className="space-y-3">
                <div className="space-y-2">
                  <label className="block text-xs font-medium">Witness</label>
                  <select
                    value={policy.courtroomSettings?.witnessModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          witnessModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Defense</label>
                  <select
                    value={policy.courtroomSettings?.defenseModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          defenseModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Prosecution</label>
                  <select
                    value={policy.courtroomSettings?.prosecutorModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          prosecutorModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium">Judge</label>
                  <select
                    value={policy.courtroomSettings?.judgeModelId || ''}
                    onChange={(e) => {
                      const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                      onUpdate({
                        courtroomSettings: {
                          ...base,
                          judgeModelId: e.target.value || null,
                        },
                      });
                    }}
                    className="input w-full text-sm"
                  >
                    <option value="">Auto</option>
                    {webUIProviderOptions.map((provider) => (
                      <option key={provider} value={provider}>
                        {getWebUIProviderDisplayName(provider)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {policy.mode === 'tournament' && (
              <div className="space-y-2">
                <label className="block text-xs font-medium">Judge</label>
                <select
                  value={policy.tournamentSettings?.judgeModelId || ''}
                  onChange={(e) => {
                    const base = policy.tournamentSettings ?? DEFAULT_TOURNAMENT_SETTINGS;
                    onUpdate({
                      tournamentSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">Auto</option>
                  {webUIProviderOptions.map((provider) => (
                    <option key={provider} value={provider}>
                      {getWebUIProviderDisplayName(provider)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* Council Mode: Chairman Selector */}
        {isCouncilMode && !isWebUIMode && (
          <div className="mt-3 p-3 rounded-lg border border-purple-500 bg-purple-500/10 transition-all">
            <label className="block text-xs font-medium mb-1">
              {t("selectChairman")}
            </label>
            <select
              value={policy.councilSettings?.chairmanModelId || ''}
              onChange={(e) => onUpdate({
                councilSettings: {
                  enabled: true,
                  chairmanModelId: e.target.value || null,
                }
              })}
              className="input w-full text-sm"
            >
              {enabledAgents.map(agent => (
                <option key={agent.modelId} value={agent.modelId}>
                  {agent.displayName}
                </option>
              ))}
            </select>
            <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
              {t("chairmanDesc")}
            </p>

            {enabledAgents.length < 2 && (
              <p className="text-[10px] text-amber-500 mt-2 flex items-center gap-1">
                ⚠️ {t("councilNeedsAgents")}
              </p>
            )}
          </div>
        )}
      </div>

      {isPipelineMode && !isWebUIMode && (
        <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/20 space-y-3">
          <p className="text-xs text-[var(--muted-foreground)]">
            {presetTranslations[detectCurrentPreset(policy)]?.description}
          </p>

          {policy.mode === "divergeConverge" && (
            <div className="space-y-2">
              <label className="block text-xs font-medium">
                {t("selectSynthesizer")}
              </label>
              <select
                value={policy.divergeConvergeSettings?.synthesizerModelId || ""}
                onChange={(e) => {
                  const base = policy.divergeConvergeSettings ?? DEFAULT_DIVERGE_CONVERGE_SETTINGS;
                  onUpdate({
                    divergeConvergeSettings: {
                      ...base,
                      synthesizerModelId: e.target.value || null,
                    },
                  });
                }}
                className="input w-full text-sm"
              >
                <option value="">{t("auto")}</option>
                {enabledAgents.map((agent) => (
                  <option key={agent.modelId} value={agent.modelId}>
                    {agent.displayName}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-[var(--muted-foreground)]">
                {t("synthesizerDesc")}
              </p>
            </div>
          )}

          {policy.mode === "redTeam" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectBuilder")}</label>
                <select
                  value={policy.redTeamSettings?.builderModelId || ""}
                  onChange={(e) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        builderModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectRedTeam")}</label>
                <select
                  value={policy.redTeamSettings?.redTeamModelId || ""}
                  onChange={(e) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        redTeamModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectJudge")}</label>
                <select
                  value={policy.redTeamSettings?.judgeModelId || ""}
                  onChange={(e) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">
                  {t("redTeamIntensity")}: {policy.redTeamSettings?.intensity ?? 3}
                </label>
                <ElasticSlider
                  value={policy.redTeamSettings?.intensity ?? 3}
                  onChange={(v) => {
                    const base = policy.redTeamSettings ?? DEFAULT_RED_TEAM_SETTINGS;
                    onUpdate({
                      redTeamSettings: {
                        ...base,
                        intensity: Math.round(v),
                      },
                    });
                  }}
                  startingValue={3}
                  maxValue={5}
                  isStepped={true}
                  stepSize={1}
                  className="w-56 mx-auto"
                  leftIcon={<span className="text-xs font-mono">1</span>}
                  rightIcon={<span className="text-xs font-mono">5</span>}
                />
              </div>
            </div>
          )}

          {policy.mode === "courtroom" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectWitness")}</label>
                <select
                  value={policy.courtroomSettings?.witnessModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        witnessModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectDefense")}</label>
                <select
                  value={policy.courtroomSettings?.defenseModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        defenseModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectProsecutor")}</label>
                <select
                  value={policy.courtroomSettings?.prosecutorModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        prosecutorModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectJudge")}</label>
                <select
                  value={policy.courtroomSettings?.judgeModelId || ""}
                  onChange={(e) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">
                  {t("verdictStrictness")}: {policy.courtroomSettings?.strictness ?? 3}
                </label>
                <ElasticSlider
                  value={policy.courtroomSettings?.strictness ?? 3}
                  onChange={(v) => {
                    const base = policy.courtroomSettings ?? DEFAULT_COURTROOM_SETTINGS;
                    onUpdate({
                      courtroomSettings: {
                        ...base,
                        strictness: Math.round(v),
                      },
                    });
                  }}
                  startingValue={3}
                  maxValue={5}
                  isStepped={true}
                  stepSize={1}
                  className="w-56 mx-auto"
                  leftIcon={<span className="text-xs font-mono">1</span>}
                  rightIcon={<span className="text-xs font-mono">5</span>}
                />
              </div>
            </div>
          )}

          {policy.mode === "tournament" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <label className="block text-xs font-medium">{t("selectJudge")}</label>
                <select
                  value={policy.tournamentSettings?.judgeModelId || ""}
                  onChange={(e) => {
                    const base = policy.tournamentSettings ?? DEFAULT_TOURNAMENT_SETTINGS;
                    onUpdate({
                      tournamentSettings: {
                        ...base,
                        judgeModelId: e.target.value || null,
                      },
                    });
                  }}
                  className="input w-full text-sm"
                >
                  <option value="">{t("auto")}</option>
                  {enabledAgents.map((agent) => (
                    <option key={agent.modelId} value={agent.modelId}>
                      {agent.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <p className="text-xs text-[var(--muted-foreground)]">
                Flow: non-judge AIs submit ideas, the judge ranks and gives feedback, then non-judge AIs reply with a short agree/disagree follow-up.
              </p>
            </div>
          )}
        </div>
      )}

      {(isStandardMode || isTournamentApiMode) && (
        <>
          {isStandardMode && policy.mode === "nRoundsThenPause" && (
            <div>
              <label className="block text-sm font-medium mb-1">
                {t("roundsPerTrigger")}: {policy.roundLimit}
              </label>
              <div className={policy.agentOrder === 'parallel' ? "opacity-60 pointer-events-none" : ""}>
                <ElasticSlider
                  value={policy.roundLimit}
                  onChange={(v) => onUpdate({ roundLimit: Math.round(v) })}
                  startingValue={1}
                  maxValue={10}
                  isStepped={true}
                  stepSize={1}
                  className="w-56 mx-auto"
                  leftIcon={<span className="text-xs font-mono">1</span>}
                  rightIcon={<span className="text-xs font-mono">10</span>}
                />
              </div>
              {policy.agentOrder === 'parallel' && (
                <p className="text-xs text-[var(--muted-foreground)] mt-2 text-center">
                  {t("parallelSingleRoundHint")}
                </p>
              )}
            </div>
          )}

          {isStandardMode && (
            <div>
              <label className="block text-sm font-medium mb-1">
                {(policy.agentOrder === 'pooled' ? t("messagesByActiveAgent") : t("messagesPerAgent"))}: {policy.messagesPerAgentPerRound}
              </label>
              <ElasticSlider
                value={policy.messagesPerAgentPerRound}
                onChange={(v) => onUpdate({ messagesPerAgentPerRound: Math.round(v) })}
                startingValue={1}
                maxValue={5}
                isStepped={true}
                stepSize={1}
                className="w-56 mx-auto"
                leftIcon={<span className="text-xs font-mono">1</span>}
                rightIcon={<span className="text-xs font-mono">5</span>}
              />
            </div>
          )}

          <div id="tour-response-style">
            <label className="block text-sm font-medium mb-1">{t("responseStyle")}</label>
            <p className="text-xs text-[var(--muted-foreground)] mb-2">
              {isTournamentApiMode
                ? "Tournament BYOK supports sequential or parallel stage execution."
                : t("responseStyleDesc")}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                id="tour-style-sequential"
                className={`btn text-xs ${policy.agentOrder === "sequential"
                    ? "btn-primary"
                    : "btn-secondary"
                  }`}
                onClick={() => onUpdate({ agentOrder: "sequential" })}
                title={t("sequentialDesc")}
              >
                {t("sequential")}
              </button>
              <button
                id="tour-style-parallel"
                className={`btn text-xs ${policy.agentOrder === "parallel" ? "btn-primary" : "btn-secondary"
                  }`}
                onClick={() =>
                  onUpdate(
                    isTournamentApiMode
                      ? { agentOrder: "parallel" }
                      : { agentOrder: "parallel", roundLimit: 1 }
                  )
                }
                title={t("parallelDesc")}
              >
                {t("parallel")}
              </button>
              {!isTournamentApiMode && (
                <button
                  id="tour-style-natural"
                  className={`btn text-xs relative ${policy.agentOrder === "natural" ? "btn-primary" : "btn-secondary"
                    }`}
                  onClick={() => {
                    onUpdate({ agentOrder: "natural" });
                  }}
                  title={t("naturalDesc")}
                >
                  {t("natural")}
                </button>
              )}
              {!isTournamentApiMode && (
                <button
                  id="tour-style-pooled"
                  className={`btn text-xs relative ${policy.agentOrder === "pooled" ? "btn-primary" : "btn-secondary"
                    }`}
                  onClick={() => {
                    onUpdate({ agentOrder: "pooled" });
                  }}
                  title={t("pooledDesc")}
                >
                  {t("pooled")}
                </button>
              )}
            </div>
            <p className="text-xs text-[var(--muted-foreground)] mt-2">
              {t("behaviorLabel")}: <span className="font-medium text-[var(--foreground)]">{behaviorLabel}</span>
            </p>
          </div>
        </>
      )}

      {/* Temperature & Max Tokens - Only show in API mode */}
      {!isWebUIMode && (
        <>
          {/* Temperature */}
          <div id="tour-temperature">
            <label className="block text-sm font-medium mb-1">
              {t("temperature")}: {policy.temperature.toFixed(1)}
            </label>
            <ElasticSlider
              value={policy.temperature}
              onChange={(v) => onUpdate({ temperature: parseFloat(v.toFixed(1)) })}
              startingValue={0}
              maxValue={2}
              isStepped={true}
              stepSize={0.1}
              className="w-56 mx-auto"
              leftIcon={<span className="text-xs font-mono">0</span>}
              rightIcon={<span className="text-xs font-mono">2</span>}
            />
          </div>

          {/* Max tokens */}
          <div id="tour-max-tokens">
            <div className="flex items-center justify-between mb-1">
              <label className="text-sm font-medium">
                Max tokens:{" "}
                {policy.autoMaxTokens ? "Auto" : policy.maxTokensPerAgent}
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policy.autoMaxTokens}
                  onChange={(e) => onUpdate({ autoMaxTokens: e.target.checked })}
                  className="w-4 h-4 rounded"
                />
                <span className="text-xs text-[var(--muted-foreground)]">Auto</span>
              </label>
            </div>
            {!policy.autoMaxTokens && (
              <>
                <ElasticSlider
                  value={policy.maxTokensPerAgent}
                  onChange={(v) => onUpdate({ maxTokensPerAgent: Math.round(v) })}
                  startingValue={256}
                  maxValue={12288}
                  isStepped={true}
                  stepSize={256}
                  className="w-56 mx-auto"
                  fillColorFn={(v) => {
                    if (v < 4096) return "rgb(34, 197, 94)"; // Green
                    if (v < 8192) return "rgb(234, 179, 8)"; // Yellow
                    return "rgb(239, 68, 68)"; // Red
                  }}
                  leftIcon={<span className="text-xs font-mono">256</span>}
                  rightIcon={<span className="text-xs font-mono">12k</span>}
                />
                <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
                  ⚠️ More max tokens can make conversations more expensive. Increase
                  at your own risk.
                </p>
              </>
            )}
          </div>

        </>
      )}

      {/* Response length */}
      {isWebUIMode ? (
        <div>
          <label className="block text-sm font-medium mb-1">
            {t("responseLength")}
          </label>
          <p className="text-xs text-[var(--muted-foreground)] mb-2">
            Web UI mode length target injected into prompt: normal adds no length instruction.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {[
              { value: 1, label: "Extra short" },
              { value: 2, label: "Short" },
              { value: 3, label: "Normal" },
              { value: 4, label: "Long" },
            ].map((option) => (
              <button
                key={option.value}
                className={`btn text-xs ${webUIResponseLengthValue === option.value ? "btn-primary" : "btn-secondary"}`}
                onClick={() => onUpdate({ responseLengthMode: "global", responseLength: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div>
          <label className="block text-sm font-medium mb-1">
            {t("responseLength")}: {responseLengthMode === 'perAgent' ? t("responseLengthPerAgent") : responseLengthLabel}
          </label>
          <p className="text-xs text-[var(--muted-foreground)] mb-2">
            {t("responseLengthDesc")}
          </p>
          <div className="grid grid-cols-2 gap-2 mb-2">
            <button
              className={`btn text-xs ${responseLengthMode === "global" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => onUpdate({ responseLengthMode: "global" })}
            >
              {t("responseLengthAllAgents")}
            </button>
            <button
              className={`btn text-xs ${responseLengthMode === "perAgent" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => onUpdate({ responseLengthMode: "perAgent" })}
            >
              {t("responseLengthPerAgent")}
            </button>
          </div>
          {responseLengthMode === "perAgent" ? (
            <p className="text-[10px] text-[var(--muted-foreground)] text-center">
              {t("responseLengthPerAgentHint")}
            </p>
          ) : (
            <ElasticSlider
              value={responseLengthValue}
              onChange={(v) => onUpdate({ responseLength: Math.round(v) })}
              startingValue={1}
              maxValue={5}
              isStepped={true}
              stepSize={1}
              className="w-56 mx-auto"
              leftIcon={<span className="text-xs font-mono">S</span>}
              rightIcon={<span className="text-xs font-mono">L</span>}
            />
          )}
        </div>
      )}

      {/* Advanced Settings - Context Mode & Auto-Continue */}
      {!isWebUIMode && !isCouncilMode && (
        <div className="pt-3 border-t border-[var(--border)]">
          <details className="group">
            <summary className="flex items-center justify-between cursor-pointer text-sm font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors">
              <span>Advanced Settings</span>
              <svg className="w-4 h-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </summary>

            <div className="mt-3 space-y-4">
              {/* Context Mode Toggle */}
              <div>
                <label className="block text-sm font-medium mb-1">Context Mode</label>
                <p className="text-[10px] text-[var(--muted-foreground)] mb-2">
                  How agent prompts are combined in the system message
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    className={`btn text-xs flex flex-col items-center gap-1 py-2 ${(policy.contextMode || 'swap') === 'swap' ? 'btn-primary' : 'btn-secondary'
                      }`}
                    onClick={() => onUpdate({ contextMode: 'swap' })}
                    title="Only the speaking agent's prompt is in context (fewer tokens)"
                  >
                    <span>Swap</span>
                    <span className="text-[9px] opacity-70">Less tokens</span>
                  </button>
                  <button
                    className={`btn text-xs flex flex-col items-center gap-1 py-2 ${policy.contextMode === 'append' ? 'btn-primary' : 'btn-secondary'
                      }`}
                    onClick={() => onUpdate({ contextMode: 'append' })}
                    title="All agent prompts combined (agents know each other's personas)"
                  >
                    <span>Append</span>
                    <span className="text-[9px] opacity-70">More aware</span>
                  </button>
                </div>
              </div>

              {/* Auto-Continue Settings */}
              <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/20">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-medium">Auto-Continue Mode</label>
                  <label className="toggle text-xs">
                    <input
                      type="checkbox"
                      checked={policy.autoContinue?.enabled ?? false}
                      onChange={(e) => onUpdate({
                        autoContinue: {
                          ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                          enabled: e.target.checked,
                        }
                      })}
                    />
                    <span className="slider round"></span>
                  </label>
                </div>
                <p className="text-[10px] text-[var(--muted-foreground)] mb-3">
                  Agents automatically continue conversing without user input
                </p>

                {policy.autoContinue?.enabled && (
                  <div className="space-y-3 animate-fade-in">
                    {/* Delay */}
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Delay: {policy.autoContinue?.delaySeconds ?? 5}s
                      </label>
                      <input
                        type="range"
                        min="1"
                        max="30"
                        value={policy.autoContinue?.delaySeconds ?? 5}
                        onChange={(e) => onUpdate({
                          autoContinue: {
                            ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                            delaySeconds: parseInt(e.target.value),
                          }
                        })}
                        className="w-full h-1 accent-[var(--primary)]"
                      />
                      <div className="flex justify-between text-[10px] text-[var(--muted-foreground)]">
                        <span>1s</span>
                        <span>30s</span>
                      </div>
                    </div>

                    {/* Max Rounds (unless endless) */}
                    {!policy.autoContinue?.endless && (
                      <div>
                        <label className="block text-xs font-medium mb-1">
                          Max Rounds: {policy.autoContinue?.maxRounds ?? 10}
                        </label>
                        <input
                          type="range"
                          min="1"
                          max="50"
                          value={policy.autoContinue?.maxRounds ?? 10}
                          onChange={(e) => onUpdate({
                            autoContinue: {
                              ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                              maxRounds: parseInt(e.target.value),
                            }
                          })}
                          className="w-full h-1 accent-[var(--primary)]"
                        />
                        <div className="flex justify-between text-[10px] text-[var(--muted-foreground)]">
                          <span>1</span>
                          <span>50</span>
                        </div>
                      </div>
                    )}

                    {/* Endless Toggle */}
                    <div className="flex items-center justify-between p-2 rounded border border-amber-500/30 bg-amber-500/10">
                      <div>
                        <span className="text-xs font-medium text-amber-600 dark:text-amber-400">Endless Mode</span>
                        <p className="text-[9px] text-amber-600/80 dark:text-amber-400/80">
                          No round limit - continue forever
                        </p>
                      </div>
                      <label className="toggle text-xs">
                        <input
                          type="checkbox"
                          checked={policy.autoContinue?.endless ?? false}
                          onChange={(e) => {
                            // Warning text is visible in UI, no need for confirm dialog
                            onUpdate({
                              autoContinue: {
                                ...(policy.autoContinue || DEFAULT_AUTO_CONTINUE),
                                endless: e.target.checked,
                              }
                            });
                          }}
                        />
                        <span className="slider round"></span>
                      </label>
                    </div>

                    {policy.autoContinue?.endless && (
                      <p className="text-[10px] text-red-500 flex items-center gap-1">
                        ⚠️ Endless mode active! Monitor your API credits carefully.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
