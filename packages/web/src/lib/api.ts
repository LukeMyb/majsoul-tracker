import type {
  AnalysisBaselineMode,
  CompareResponse,
  ConfigResponse,
  GameType,
  LuckSkillResponse,
  MatchesResponse,
  Milestone,
  MilestoneGameType,
  MilestonesResponse,
  ModeId,
  OverviewResponse,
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

export function fetchConfig(): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/api/config');
}

export function fetchOverview(params: {
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  modeIds?: readonly ModeId[];
}): Promise<OverviewResponse> {
  const qs = buildSearchParams({
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
  });
  return requestJson<OverviewResponse>(`/api/overview${qs}`);
}

export function fetchCompare(params: {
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
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  modeIds?: readonly ModeId[];
  granularity: TrendGranularity;
}): Promise<TrendsResponse> {
  const qs = buildSearchParams({
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
    granularity: params.granularity,
  });
  return requestJson<TrendsResponse>(`/api/trends${qs}`);
}

export function fetchLuckSkill(params: {
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  modeIds?: readonly ModeId[];
  granularity: TrendGranularity;
  baseline: AnalysisBaselineMode;
}): Promise<LuckSkillResponse> {
  const qs = buildSearchParams({
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
    granularity: params.granularity,
    baseline: params.baseline,
  });
  return requestJson<LuckSkillResponse>(`/api/luck-skill${qs}`);
}

export function fetchMatches(params: {
  gameType: GameType;
  from?: string;
  to?: string;
  recent?: number | null;
  modeIds?: readonly ModeId[];
  limit?: number;
  offset?: number;
}): Promise<MatchesResponse> {
  const qs = buildSearchParams({
    gameType: params.gameType,
    from: params.recent ? undefined : params.from,
    to: params.recent ? undefined : params.to,
    recent: params.recent ?? undefined,
    modes: params.modeIds && params.modeIds.length > 0 ? params.modeIds.join(',') : undefined,
    limit: params.limit,
    offset: params.offset,
  });
  return requestJson<MatchesResponse>(`/api/matches${qs}`);
}

export function fetchMilestones(gameType?: GameType): Promise<MilestonesResponse> {
  const qs = buildSearchParams({ gameType });
  return requestJson<MilestonesResponse>(`/api/milestones${qs}`);
}

export function createMilestone(input: {
  gameType: MilestoneGameType;
  dateJst: string;
  title: string;
  memo?: string;
}): Promise<Milestone> {
  return requestJson<Milestone>('/api/milestones', {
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
): Promise<Milestone> {
  return requestJson<Milestone>(`/api/milestones/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function deleteMilestone(id: number): Promise<{ deleted: boolean }> {
  return requestJson<{ deleted: boolean }>(`/api/milestones/${id}`, {
    method: 'DELETE',
  });
}

export function fetchSyncStatus(): Promise<SyncStatusResponse> {
  return requestJson<SyncStatusResponse>('/api/sync/status');
}

export function runManualSync(gameType?: GameType): Promise<SyncRunResponse> {
  return requestJson<SyncRunResponse>('/api/sync/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(gameType ? { gameType } : {}),
  });
}
