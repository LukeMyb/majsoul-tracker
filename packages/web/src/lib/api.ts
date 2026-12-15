import type {
  AnalysisBaselineMode,
  CollectorJobSnapshot,
  CompareResponse,
  ConfigResponse,
  CurrentJobResponse,
  GameType,
  LevelStatisticsResponse,
  LuckSkillBucketMode,
  LuckSkillResponse,
  MatchesResponse,
  Milestone,
  MilestoneGameType,
  MilestonesResponse,
  ModeId,
  OverviewResponse,
  PlayersResponse,
  PlayerSummary,
  StyleShiftsResponse,
  SyncRunResponse,
  SyncStatusResponse,
  TrendGranularity,
  TrendsResponse,
} from '@majsoul-tracker/shared';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let errorMsg = `HTTP ${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) errorMsg = body.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(errorMsg);
  }
  return (await res.json()) as T;
}

function buildSearchParams(entries: Record<string, string | number | undefined | null>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function fetchPlayers(): Promise<PlayersResponse> {
  return requestJson<PlayersResponse>('/api/players');
}

export function createPlayer(input: {
  playerId: number;
  name?: string;
  memo?: string;
}): Promise<PlayerSummary> {
  return requestJson<PlayerSummary>('/api/players', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function updatePlayer(
  playerId: number,
  input: { name?: string; memo?: string },
): Promise<PlayerSummary> {
  return requestJson<PlayerSummary>(`/api/players/${playerId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function deletePlayer(playerId: number): Promise<{ deleted: boolean }> {
  return requestJson<{ deleted: boolean }>(`/api/players/${playerId}`, {
    method: 'DELETE',
  });
}

export function fetchConfig(playerId?: number | null): Promise<ConfigResponse> {
  const qs = buildSearchParams({ playerId: playerId ?? undefined });
  return requestJson<ConfigResponse>(`/api/config${qs}`);
}

export function fetchLevelStatistics(gameType: GameType): Promise<LevelStatisticsResponse> {
  const qs = buildSearchParams({ gameType });
  return requestJson<LevelStatisticsResponse>(`/api/level-statistics${qs}`);
}

export function fetchOverview(params: {
  playerId?: number | null;
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  skip?: number | null;
  modeIds?: readonly ModeId[];
}): Promise<OverviewResponse> {
  const qs = buildSearchParams({
    playerId: params.playerId ?? undefined,
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    skip: params.recent && params.skip && params.skip > 0 ? params.skip : undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
  });
  return requestJson<OverviewResponse>(`/api/overview${qs}`);
}

export function fetchCompare(params: {
  playerId?: number | null;
  playerIdA?: number | null;
  playerIdB?: number | null;
  gameType: GameType;
  fromA?: string;
  toA?: string;
  recentA?: number | null;
  skipA?: number | null;
  fromB?: string;
  toB?: string;
  recentB?: number | null;
  skipB?: number | null;
  modeIds?: readonly ModeId[];
}): Promise<CompareResponse> {
  const qs = buildSearchParams({
    playerId: params.playerId ?? undefined,
    playerIdA: params.playerIdA ?? undefined,
    playerIdB: params.playerIdB ?? undefined,
    gameType: params.gameType,
    fromA: params.fromA,
    toA: params.toA,
    recentA: params.recentA ?? undefined,
    skipA: params.skipA ?? undefined,
    fromB: params.fromB,
    toB: params.toB,
    recentB: params.recentB ?? undefined,
    skipB: params.skipB ?? undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
  });
  return requestJson<CompareResponse>(`/api/compare${qs}`);
}

export function fetchTrends(params: {
  playerId?: number | null;
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  skip?: number | null;
  modeIds?: readonly ModeId[];
  granularity: TrendGranularity;
}): Promise<TrendsResponse> {
  const qs = buildSearchParams({
    playerId: params.playerId ?? undefined,
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    skip: params.recent && params.skip && params.skip > 0 ? params.skip : undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
    granularity: params.granularity,
  });
  return requestJson<TrendsResponse>(`/api/trends${qs}`);
}

export function fetchLuckSkill(params: {
  playerId?: number | null;
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  skip?: number | null;
  modeIds?: readonly ModeId[];
  granularity: TrendGranularity;
  bucketMode?: LuckSkillBucketMode;
  matchStep?: number | null;
  baseline: AnalysisBaselineMode;
}): Promise<LuckSkillResponse> {
  const qs = buildSearchParams({
    playerId: params.playerId ?? undefined,
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    skip: params.recent && params.skip && params.skip > 0 ? params.skip : undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
    granularity: params.granularity,
    bucketMode: params.bucketMode,
    matchStep:
      params.bucketMode === 'match' && params.matchStep && params.matchStep > 0
        ? params.matchStep
        : undefined,
    baseline: params.baseline,
  });
  return requestJson<LuckSkillResponse>(`/api/luck-skill${qs}`);
}

export function fetchStyleShifts(params: {
  playerId?: number | null;
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  skip?: number | null;
  modeIds?: readonly ModeId[];
}): Promise<StyleShiftsResponse> {
  const qs = buildSearchParams({
    playerId: params.playerId ?? undefined,
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    skip: params.recent && params.skip && params.skip > 0 ? params.skip : undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
  });
  return requestJson<StyleShiftsResponse>(`/api/style-shifts${qs}`);
}

export function fetchMatches(params: {
  playerId?: number | null;
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  skip?: number | null;
  modeIds?: readonly ModeId[];
  limit?: number;
  offset?: number;
}): Promise<MatchesResponse> {
  const qs = buildSearchParams({
    playerId: params.playerId ?? undefined,
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    skip: params.recent && params.skip && params.skip > 0 ? params.skip : undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
    limit: params.limit,
    offset: params.offset,
  });
  return requestJson<MatchesResponse>(`/api/matches${qs}`);
}

export function fetchMilestones(
  gameType?: GameType,
  playerId?: number | null,
): Promise<MilestonesResponse> {
  const qs = buildSearchParams({ gameType, playerId: playerId ?? undefined });
  return requestJson<MilestonesResponse>(`/api/milestones${qs}`);
}

export function createMilestone(
  input: {
    gameType: MilestoneGameType;
    dateJst: string;
    title: string;
    memo?: string;
  },
  playerId?: number | null,
): Promise<Milestone> {
  const qs = buildSearchParams({ playerId: playerId ?? undefined });
  return requestJson<Milestone>(`/api/milestones${qs}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function updateMilestone(
  id: number,
  input: {
    gameType?: MilestoneGameType;
    dateJst?: string;
    title?: string;
    memo?: string;
  },
  playerId?: number | null,
): Promise<Milestone> {
  const qs = buildSearchParams({ playerId: playerId ?? undefined });
  return requestJson<Milestone>(`/api/milestones/${id}${qs}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function deleteMilestone(
  id: number,
  playerId?: number | null,
): Promise<{ deleted: boolean }> {
  const qs = buildSearchParams({ playerId: playerId ?? undefined });
  return requestJson<{ deleted: boolean }>(`/api/milestones/${id}${qs}`, {
    method: 'DELETE',
  });
}

export function fetchSyncStatus(playerId?: number | null): Promise<SyncStatusResponse> {
  const qs = buildSearchParams({ playerId: playerId ?? undefined });
  return requestJson<SyncStatusResponse>(`/api/sync/status${qs}`);
}

export function runManualSync(
  gameType?: GameType,
  playerId?: number | null,
): Promise<SyncRunResponse> {
  const payload: { gameType?: GameType; playerId?: number } = {};
  if (gameType) payload.gameType = gameType;
  if (playerId !== undefined && playerId !== null) payload.playerId = playerId;
  return requestJson<SyncRunResponse>('/api/sync/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function startPlayerBackfill(
  playerId: number,
  input: {
    from?: string;
    recentDays?: number;
    gameTypes?: readonly GameType[];
    force?: boolean;
  },
): Promise<CollectorJobSnapshot> {
  return requestJson<CollectorJobSnapshot>(`/api/players/${playerId}/backfill`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function fetchCurrentJob(): Promise<CurrentJobResponse> {
  return requestJson<CurrentJobResponse>('/api/jobs/current');
}

export function cancelCurrentJob(): Promise<CollectorJobSnapshot> {
  return requestJson<CollectorJobSnapshot>('/api/jobs/current/cancel', {
    method: 'POST',
  });
}
