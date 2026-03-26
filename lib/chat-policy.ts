import type {
  ChatPolicy,
  CouncilSettings,
  DivergeConvergeSettings,
  RedTeamSettings,
  CourtroomSettings,
  TournamentSettings,
  AutoContinueSettings,
} from "./types";
import {
  DEFAULT_POLICY,
  DEFAULT_DIVERGE_CONVERGE_SETTINGS,
  DEFAULT_RED_TEAM_SETTINGS,
  DEFAULT_COURTROOM_SETTINGS,
  DEFAULT_TOURNAMENT_SETTINGS,
  DEFAULT_AUTO_CONTINUE,
} from "./types";

const DEFAULT_COUNCIL_SETTINGS: CouncilSettings = DEFAULT_POLICY.councilSettings ?? {
  enabled: false,
  chairmanModelId: null,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeChatPolicy(policyLike?: Partial<ChatPolicy> | null): ChatPolicy {
  const incoming = isPlainObject(policyLike) ? (policyLike as Partial<ChatPolicy>) : {};
  return {
    ...DEFAULT_POLICY,
    ...incoming,
    councilSettings: {
      ...DEFAULT_COUNCIL_SETTINGS,
      ...(incoming.councilSettings ?? {}),
    } satisfies CouncilSettings,
    divergeConvergeSettings: {
      ...DEFAULT_DIVERGE_CONVERGE_SETTINGS,
      ...(incoming.divergeConvergeSettings ?? {}),
    } satisfies DivergeConvergeSettings,
    redTeamSettings: {
      ...DEFAULT_RED_TEAM_SETTINGS,
      ...(incoming.redTeamSettings ?? {}),
    } satisfies RedTeamSettings,
    courtroomSettings: {
      ...DEFAULT_COURTROOM_SETTINGS,
      ...(incoming.courtroomSettings ?? {}),
    } satisfies CourtroomSettings,
    tournamentSettings: {
      ...DEFAULT_TOURNAMENT_SETTINGS,
      ...(incoming.tournamentSettings ?? {}),
    } satisfies TournamentSettings,
    autoContinue: {
      ...DEFAULT_AUTO_CONTINUE,
      ...(incoming.autoContinue ?? {}),
    } satisfies AutoContinueSettings,
    responseLengthMode: incoming.responseLengthMode ?? DEFAULT_POLICY.responseLengthMode,
  };
}

export function parseStoredChatPolicy(raw: string | null | undefined): ChatPolicy | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainObject(parsed)) return null;
    return normalizeChatPolicy(parsed as Partial<ChatPolicy>);
  } catch {
    return null;
  }
}

export function serializeChatPolicy(policyLike?: Partial<ChatPolicy> | ChatPolicy | null): string | null {
  if (!policyLike || !isPlainObject(policyLike)) return null;
  try {
    return JSON.stringify(normalizeChatPolicy(policyLike as Partial<ChatPolicy>));
  } catch {
    return null;
  }
}
