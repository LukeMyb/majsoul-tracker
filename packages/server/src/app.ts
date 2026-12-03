import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  aggregateMatches,
  aggregateExtendedStats,
  aggregateOverview,
  buildPaifuUrl,
  computeBasicDiff,
  computeExtendedDiff,
  extractPlayerLevel,
  getLevelPtSpec,
  getModeDefinition,
  isGameType,
  isValidModeId,
  MODE_IDS_BY_GAME_TYPE,
} from '@majsoul-tracker/shared';
import type {
  CompareResponse,
  ConfigResponse,
  DailyStatsRecord,
  GameType,
  MatchesResponse,
  MatchListItem,
  MatchRecord,
  MatchSeriesPoint,
  MilestonesResponse,
  ModeId,
  OverviewResponse,
  PlayerExtendedStats,
  PlayerLevel,
  SyncRunResponse,
  SyncStatusResponse,
  TrendGranularity,
  TrendPoint,
  TrendsResponse,
} from '@majsoul-tracker/shared';
import { syncGameType } from '@majsoul-tracker/collector';
import type { AmaeApiClient, AppConfig, TrackerRepository } from '@majsoul-tracker/collector';

export interface ServerDependencies {
  readonly config: AppConfig;
  readonly repo: TrackerRepository;
  readonly client: AmaeApiClient;
}

const DATE_JST_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const milestoneCreateSchema = z.object({
  gameType: z.enum(['pl3', 'pl4', 'all']),
  dateJst: z.string().regex(DATE_JST_REGEX, 'dateJst は YYYY-MM-DD 形式で指定してください'),
  title: z.string().trim().min(1, 'title は必須です').max(120),
  memo: z.string().max(2000).optional().default(''),
});

const milestoneUpdateSchema = z.object({
  gameType: z.enum(['pl3', 'pl4', 'all']).optional(),
  dateJst: z
    .string()
    .regex(DATE_JST_REGEX, 'dateJst は YYYY-MM-DD 形式で指定してください')
    .optional(),
  title: z.string().trim().min(1, 'title は空にできません').max(120).optional(),
  memo: z.string().max(2000).optional(),
});

function parseGameTypeParam(
  raw: string | undefined,
  defaultGameType: GameType,
): { ok: true; value: GameType } | { ok: false; error: string } {
  if (!raw) {
    return { ok: true, value: defaultGameType };
  }
  if (!isGameType(raw)) {
    return { ok: false, error: `不正な gameType です: "${raw}" (pl3 または pl4 を指定してください)` };
  }
  return { ok: true, value: raw };
}

function parseDateParam(
  raw: string | undefined,
  fieldName: string,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (!raw || raw.trim() === '') {
    return { ok: true, value: undefined };
  }
  const trimmed = raw.trim();
  if (!DATE_JST_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: `不正な ${fieldName} です: "${trimmed}" (YYYY-MM-DD 形式で指定してください)`,
    };
  }
  return { ok: true, value: trimmed };
}

function parseModesParam(
  raw: string | undefined,
  gameType: GameType,
): { ok: true; value: readonly ModeId[] } | { ok: false; error: string } {
  const allowed = MODE_IDS_BY_GAME_TYPE[gameType];
  if (!raw || raw.trim() === '') {
    return { ok: true, value: allowed };
  }
  const tokens = raw
    .split(/[,.]/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) {
    return { ok: true, value: allowed };
  }
  const modeIds: ModeId[] = [];
  for (const token of tokens) {
    const num = Number(token);
    if (!Number.isInteger(num) || !isValidModeId(num) || !allowed.includes(num)) {
      return {
        ok: false,
        error: `gameType=${gameType} に対して不正な modeId です: "${token}"`,
      };
    }
    if (!modeIds.includes(num)) {
      modeIds.push(num);
    }
  }
  return { ok: true, value: modeIds };
}

function getBucketKey(dateJst: string, granularity: TrendGranularity): string {
  if (granularity === 'day') {
    return dateJst;
  }
  if (granularity === 'month') {
    return dateJst.slice(0, 7);
  }
  // week: 月曜始まりの週開始日 (YYYY-MM-DD)
  const parts = dateJst.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  d.setUTCDate(d.getUTCDate() + diffToMonday);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function buildMatchSeries(
  ascMatches: readonly MatchRecord[],
  playerId: number,
  dailyStats: readonly DailyStatsRecord[] = [],
): MatchSeriesPoint[] {
  const points: MatchSeriesPoint[] = [];
  let rankSum20 = 0;
  let rankSum50 = 0;
  let rankSum100 = 0;
  let cumulativeGradingScore = 0;

  // 各対局の段位IDを事前抽出
  const levels = ascMatches.map((m) => extractPlayerLevel(m.rawJson, playerId));

  // (dateJst, modeId) ごとの日別スタッツ段位情報と、その日の最終対局インデックスを構築
  const dailyLevelByKey = new Map<string, PlayerLevel>();
  for (const d of dailyStats) {
    if (d.stats.level) {
      dailyLevelByKey.set(`${d.dateJst}#${d.modeId}`, d.stats.level);
    }
  }
  const lastIndexByKey = new Map<string, number>();
  for (let i = 0; i < ascMatches.length; i += 1) {
    const m = ascMatches[i]!;
    lastIndexByKey.set(`${m.dateJst}#${m.modeId}`, i);
  }

  // 先頭対局の開始時点の段位内ptを日別スタッツから逆算（取得できない場合は段位初期pt）
  let inRankPt: number | null = null;
  let prevLevel: number | null = null;
  let startAbsPt: number | null = null;

  if (ascMatches.length > 0) {
    const firstMatch = ascMatches[0]!;
    const firstLevel = levels[0] ?? null;
    const firstSpec = getLevelPtSpec(firstLevel);
    if (firstLevel !== null && firstSpec) {
      const firstKey = `${firstMatch.dateJst}#${firstMatch.modeId}`;
      const firstDailyLevel = dailyLevelByKey.get(firstKey);
      let initialPt = firstSpec.initPt;

      if (firstDailyLevel && firstDailyLevel.id === firstLevel) {
        const lastIdx = lastIndexByKey.get(firstKey) ?? 0;
        let sameLevelAll = true;
        let sumGrading = 0;
        for (let j = 0; j <= lastIdx; j += 1) {
          const mj = ascMatches[j]!;
          if (`${mj.dateJst}#${mj.modeId}` !== firstKey) continue;
          if (levels[j] !== firstLevel) {
            sameLevelAll = false;
            break;
          }
          sumGrading += mj.gradingScore;
        }
        if (sameLevelAll) {
          const endOfDayPt = firstDailyLevel.score + firstDailyLevel.delta;
          initialPt = Math.max(0, Math.min(firstSpec.maxPt, endOfDayPt - sumGrading));
        }
      }

      inRankPt = initialPt;
      startAbsPt = firstSpec.originPt + initialPt;
    }
  }

  let lastAdjustedCum = 0;

  for (let i = 0; i < ascMatches.length; i += 1) {
    const m = ascMatches[i]!;
    const level = levels[i] ?? null;
    const spec = getLevelPtSpec(level);

    rankSum20 += m.rank;
    rankSum50 += m.rank;
    rankSum100 += m.rank;
    cumulativeGradingScore += m.gradingScore;

    if (i >= 20) rankSum20 -= ascMatches[i - 20]!.rank;
    if (i >= 50) rankSum50 -= ascMatches[i - 50]!.rank;
    if (i >= 100) rankSum100 -= ascMatches[i - 100]!.rank;

    let levelPt: number | null = null;
    let levelMaxPt: number | null = null;
    let adjustedCumulativeGradingScore = cumulativeGradingScore;

    if (level !== null && spec) {
      const levelChanged = prevLevel !== null && level !== prevLevel;
      if (inRankPt === null || levelChanged) {
        inRankPt = spec.initPt;
      }
      if (startAbsPt === null) {
        startAbsPt = spec.originPt + inRankPt;
      }

      inRankPt += m.gradingScore;

      const key = `${m.dateJst}#${m.modeId}`;
      if (lastIndexByKey.get(key) === i) {
        const dailyLevel = dailyLevelByKey.get(key);
        if (dailyLevel && dailyLevel.id === level) {
          inRankPt = dailyLevel.score + dailyLevel.delta;
        }
      }

      const clampedPt = Math.max(0, Math.min(spec.maxPt, Math.round(inRankPt)));
      levelPt = clampedPt;
      levelMaxPt = spec.maxPt;
      adjustedCumulativeGradingScore = Math.round(spec.originPt + clampedPt - startAbsPt);
      lastAdjustedCum = adjustedCumulativeGradingScore;
      prevLevel = level;
    } else if (startAbsPt !== null) {
      lastAdjustedCum += m.gradingScore;
      adjustedCumulativeGradingScore = Math.round(lastAdjustedCum);
    }

    points.push({
      index: i + 1,
      uuid: m.uuid,
      startTime: m.startTime,
      dateJst: m.dateJst,
      modeId: m.modeId,
      rank: m.rank,
      score: m.score,
      gradingScore: m.gradingScore,
      cumulativeGradingScore,
      adjustedCumulativeGradingScore,
      level,
      levelPt,
      levelMaxPt,
      ma20: i + 1 >= 20 ? rankSum20 / 20 : null,
      ma50: i + 1 >= 50 ? rankSum50 / 50 : null,
      ma100: i + 1 >= 100 ? rankSum100 / 100 : null,
    });
  }

  return points;
}

export function createApp(deps: ServerDependencies): Hono {
  const { config, repo, client } = deps;
  const app = new Hono();
  let isSyncRunning = false;

  app.use('/api/*', cors());

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/config', (c) => {
    const response: ConfigResponse = {
      defaultGameType: config.defaultGameType,
      enabledGameTypes: config.enabledGameTypes,
      playerId: config.playerId,
      dateRanges: {
        pl4: repo.getDateRange('pl4'),
        pl3: repo.getDateRange('pl3'),
      },
    };
    return c.json(response);
  });

  app.get('/api/overview', (c) => {
    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);

    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const filter = {
      gameType: gt.value,
      from: from.value,
      to: to.value,
      modeIds: modes.value,
    };

    const matches = repo.queryMatches(filter, { order: 'asc' });
    const dailyStats = repo.queryDailyStats(filter);
    const overview = aggregateOverview(
      gt.value,
      matches,
      dailyStats.map((d) => d.extendedStats),
    );

    const response: OverviewResponse = {
      gameType: gt.value,
      from: from.value ?? null,
      to: to.value ?? null,
      modeIds: modes.value,
      basic: overview.basic,
      extended: overview.extended,
    };
    return c.json(response);
  });

  app.get('/api/compare', (c) => {
    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const fromA = parseDateParam(c.req.query('fromA'), 'fromA');
    if (!fromA.ok) return c.json({ error: fromA.error }, 400);
    const toA = parseDateParam(c.req.query('toA'), 'toA');
    if (!toA.ok) return c.json({ error: toA.error }, 400);

    const fromB = parseDateParam(c.req.query('fromB'), 'fromB');
    if (!fromB.ok) return c.json({ error: fromB.error }, 400);
    const toB = parseDateParam(c.req.query('toB'), 'toB');
    if (!toB.ok) return c.json({ error: toB.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const filterA = { gameType: gt.value, from: fromA.value, to: toA.value, modeIds: modes.value };
    const filterB = { gameType: gt.value, from: fromB.value, to: toB.value, modeIds: modes.value };

    const overviewA = aggregateOverview(
      gt.value,
      repo.queryMatches(filterA, { order: 'asc' }),
      repo.queryDailyStats(filterA).map((d) => d.extendedStats),
    );
    const overviewB = aggregateOverview(
      gt.value,
      repo.queryMatches(filterB, { order: 'asc' }),
      repo.queryDailyStats(filterB).map((d) => d.extendedStats),
    );

    const response: CompareResponse = {
      gameType: gt.value,
      modeIds: modes.value,
      periodA: { from: fromA.value ?? null, to: toA.value ?? null, overview: overviewA },
      periodB: { from: fromB.value ?? null, to: toB.value ?? null, overview: overviewB },
      diff: {
        basic: computeBasicDiff(overviewA.basic, overviewB.basic),
        extended: computeExtendedDiff(overviewA.extended, overviewB.extended),
      },
    };
    return c.json(response);
  });

  app.get('/api/trends', (c) => {
    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);
    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const rawGranularity = c.req.query('granularity') ?? 'day';
    if (rawGranularity !== 'day' && rawGranularity !== 'week' && rawGranularity !== 'month') {
      return c.json(
        { error: `不正な granularity です: "${rawGranularity}" (day | week | month)` },
        400,
      );
    }
    const granularity: TrendGranularity = rawGranularity;

    const filter = { gameType: gt.value, from: from.value, to: to.value, modeIds: modes.value };
    const matches = repo.queryMatches(filter, { order: 'asc' });
    const dailyStats = repo.queryDailyStats(filter);

    const bucketMap = new Map<
      string,
      { matches: MatchRecord[]; stats: PlayerExtendedStats[] }
    >();

    for (const m of matches) {
      const key = getBucketKey(m.dateJst, granularity);
      let entry = bucketMap.get(key);
      if (!entry) {
        entry = { matches: [], stats: [] };
        bucketMap.set(key, entry);
      }
      entry.matches.push(m);
    }

    for (const d of dailyStats) {
      const key = getBucketKey(d.dateJst, granularity);
      let entry = bucketMap.get(key);
      if (!entry) {
        entry = { matches: [], stats: [] };
        bucketMap.set(key, entry);
      }
      entry.stats.push(d.extendedStats);
    }

    const sortedKeys = [...bucketMap.keys()].sort((a, b) => a.localeCompare(b));
    const points: TrendPoint[] = sortedKeys.map((bucket) => {
      const entry = bucketMap.get(bucket)!;
      const basic = aggregateMatches(gt.value, entry.matches);
      const ext = aggregateExtendedStats(entry.stats);
      return {
        bucket,
        matchCount: basic.matchCount,
        roundCount: ext.roundCount,
        avgRank: basic.avgRank,
        topRate: basic.topRate,
        rentaiRate: basic.rentaiRate,
        lastAvoidRate: basic.lastAvoidRate,
        winRate: ext.winRate,
        dealInRate: ext.dealInRate,
        riichiRate: ext.riichiRate,
        callRate: ext.callRate,
        avgWinScore: ext.avgWinScore,
        avgDealInScore: ext.avgDealInScore,
        netPointEfficiency: ext.netPointEfficiency,
      };
    });

    const response: TrendsResponse = {
      gameType: gt.value,
      from: from.value ?? null,
      to: to.value ?? null,
      modeIds: modes.value,
      granularity,
      points,
    };
    return c.json(response);
  });

  app.get('/api/matches', (c) => {
    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);
    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const rawLimit = Number(c.req.query('limit') ?? 50);
    const rawOffset = Number(c.req.query('offset') ?? 0);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 50;
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const filter = { gameType: gt.value, from: from.value, to: to.value, modeIds: modes.value };
    const total = repo.countMatches(filter);
    const pagedDesc = repo.queryMatches(filter, { order: 'desc', limit, offset });
    const allAsc = repo.queryMatches(filter, { order: 'asc', includeRawJson: true });
    const dailyStats = repo.queryDailyStats(filter);

    const items: MatchListItem[] = pagedDesc.map((m) => {
      const def = getModeDefinition(m.modeId);
      return {
        ...m,
        modeLabel: def?.label ?? `Mode ${m.modeId}`,
        modeShortLabel: def?.shortLabel ?? `M${m.modeId}`,
        paifuUrl: buildPaifuUrl(m.uuid),
      };
    });

    const response: MatchesResponse = {
      gameType: gt.value,
      from: from.value ?? null,
      to: to.value ?? null,
      modeIds: modes.value,
      total,
      limit,
      offset,
      items,
      series: buildMatchSeries(allAsc, config.playerId, dailyStats),
    };
    return c.json(response);
  });

  // --- milestones CRUD ---

  app.get('/api/milestones', (c) => {
    const rawGameType = c.req.query('gameType');
    let gameType: GameType | undefined;
    if (rawGameType !== undefined && rawGameType !== '') {
      if (!isGameType(rawGameType)) {
        return c.json({ error: `不正な gameType です: "${rawGameType}"` }, 400);
      }
      gameType = rawGameType;
    }
    const items = repo.listMilestones(gameType);
    const response: MilestonesResponse = { items };
    return c.json(response);
  });

  app.post('/api/milestones', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'JSON ボディの解析に失敗しました' }, 400);
    }
    const parsed = milestoneCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues.map((i) => i.message).join(', ') }, 400);
    }
    const created = repo.createMilestone(parsed.data);
    return c.json(created, 201);
  });

  app.put('/api/milestones/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: '不正な ID です' }, 400);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'JSON ボディの解析に失敗しました' }, 400);
    }
    const parsed = milestoneUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues.map((i) => i.message).join(', ') }, 400);
    }
    const updated = repo.updateMilestone(id, parsed.data);
    if (!updated) {
      return c.json({ error: '指定されたマイルストーンが見つかりません' }, 404);
    }
    return c.json(updated);
  });

  app.delete('/api/milestones/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: '不正な ID です' }, 400);
    }
    const deleted = repo.deleteMilestone(id);
    if (!deleted) {
      return c.json({ error: '指定されたマイルストーンが見つかりません' }, 404);
    }
    return c.json({ deleted: true });
  });

  // --- sync status / manual run ---

  app.get('/api/sync/status', (c) => {
    const response: SyncStatusResponse = {
      isRunning: isSyncRunning,
      latestByGameType: {
        pl4: repo.getLatestSyncLog('pl4'),
        pl3: repo.getLatestSyncLog('pl3'),
      },
      recentLogs: repo.listSyncLogs(20),
    };
    return c.json(response);
  });

  app.post('/api/sync/run', async (c) => {
    if (isSyncRunning) {
      return c.json({ error: '現在同期処理を実行中です。完了までお待ちください。' }, 409);
    }

    let targetGameTypes: readonly GameType[] = config.enabledGameTypes;
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        const body = (await c.req.json()) as { gameType?: string };
        if (body.gameType) {
          if (!isGameType(body.gameType)) {
            return c.json({ error: `不正な gameType です: "${body.gameType}"` }, 400);
          }
          targetGameTypes = [body.gameType];
        }
      } catch {
        // 空ボディは無視してデフォルトを使用
      }
    }

    isSyncRunning = true;
    try {
      const results = [];
      for (const gameType of targetGameTypes) {
        const result = await syncGameType(repo, client, config.playerId, gameType);
        results.push(result);
        if (result.status === 'rate_limited') {
          break;
        }
      }
      const response: SyncRunResponse = { results };
      return c.json(response);
    } finally {
      isSyncRunning = false;
    }
  });

  return app;
}
