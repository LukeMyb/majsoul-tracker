import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  aggregateActivity,
  aggregateMatches,
  aggregateExtendedStats,
  aggregateExtendedStatsForAnalysis,
  aggregateOverview,
  buildPaifuUrl,
  buildRoomBaseline,
  buildSelfBaseline,
  computeBasicDiff,
  computeExtendedDiff,
  computeLuckSkillSnapshot,
  daysAgoJst,
  detectStyleShifts,
  extractPlayerLevel,
  formatLevelLabel,
  getLevelPtSpec,
  getModeDefinition,
  getNextLevel,
  getPrevLevel,
  isGameType,
  isValidModeId,
  MODE_IDS_BY_GAME_TYPE,
  NEUTRAL_SCORE_THRESHOLD,
  parseAmaeLevelStatistics,
  scaleExtendedStats,
} from '@majsoul-tracker/shared';
import type {
  AnalysisBaselineMode,
  CompareResponse,
  ConfigResponse,
  CurrentRankStatus,
  DailyStatsRecord,
  GameType,
  LevelDistributionSnapshot,
  LevelStatisticsResponse,
  LuckSkillBucketMode,
  LuckSkillResponse,
  LuckSkillTrendPoint,
  MatchesResponse,
  MatchListItem,
  MatchRankEvent,
  MatchRecord,
  MatchSeriesPoint,
  MatchStatsRecord,
  MilestonesResponse,
  ModeId,
  OverviewResponse,
  PlayerExtendedStats,
  PlayerLevel,
  PlayersResponse,
  StyleShiftDailyInput,
  StyleShiftsResponse,
  SyncRunResponse,
  SyncStatusResponse,
  TrendGranularity,
  TrendPoint,
  TrendsResponse,
} from '@majsoul-tracker/shared';
import { isValidPlayerId } from '@majsoul-tracker/collector';
import type {
  AmaeApiClient,
  AppConfig,
  PlayerDbManager,
  TrackerRepository,
} from '@majsoul-tracker/collector';
import { copyPngToSystemClipboard, isPngBuffer } from './clipboard.js';
import {
  isValidDateDir,
  resolveDownloadsDir,
  saveExportFile,
  validateExportFilename,
} from './exportStorage.js';
import type { ExportFormat } from './exportStorage.js';
import { JobManager } from './jobManager.js';

export interface ServerDependencies {
  readonly config: AppConfig;
  readonly dbManager: PlayerDbManager;
  readonly client: AmaeApiClient;
  readonly copyImageToClipboard?: (png: Buffer) => Promise<void>;
  readonly downloadsDir?: string;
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

const playerCreateSchema = z.object({
  playerId: z.coerce
    .number()
    .int('playerId は正の整数で指定してください')
    .refine((v) => isValidPlayerId(v), 'playerId は正の整数で指定してください'),
  name: z.string().trim().max(80).optional(),
  memo: z.string().max(500).optional(),
});

const playerUpdateSchema = z.object({
  name: z.string().trim().max(80).optional(),
  memo: z.string().max(500).optional(),
});

const backfillRequestSchema = z.object({
  from: z
    .string()
    .regex(DATE_JST_REGEX, 'from は YYYY-MM-DD 形式で指定してください')
    .optional(),
  recentDays: z.coerce.number().int().min(1).max(3650).optional(),
  gameTypes: z.array(z.enum(['pl3', 'pl4'])).min(1).optional(),
  force: z.boolean().optional(),
});

function parsePlayerIdParam(
  raw: string | undefined,
  defaultPlayerId: number,
  dbManager: PlayerDbManager,
  fieldName = 'playerId',
): { ok: true; value: number } | { ok: false; status: 400 | 404; error: string } {
  if (!raw || raw.trim() === '') {
    return { ok: true, value: defaultPlayerId };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      status: 400,
      error: `不正な ${fieldName} です: "${raw}"（正の整数を指定してください）`,
    };
  }
  const num = Number(trimmed);
  if (!isValidPlayerId(num)) {
    return {
      ok: false,
      status: 400,
      error: `不正な ${fieldName} です: "${raw}"（正の整数を指定してください）`,
    };
  }
  if (!dbManager.hasPlayer(num)) {
    return {
      ok: false,
      status: 404,
      error: `プレイヤーID ${num} のデータベースが見つかりません`,
    };
  }
  return { ok: true, value: num };
}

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

function parseIntRangeParam(
  raw: string | undefined,
  fieldName: string,
  minValue: number,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  if (!raw || raw.trim() === '') {
    return { ok: true, value: undefined };
  }
  const num = Number(raw.trim());
  if (!Number.isInteger(num) || num < minValue) {
    return {
      ok: false,
      error: `不正な ${fieldName} です: "${raw}" (${minValue} 以上の整数を指定してください)`,
    };
  }
  return { ok: true, value: num };
}

interface PeriodQueryParams {
  readonly gameType: GameType;
  readonly modeIds: readonly ModeId[];
  readonly from?: string;
  readonly to?: string;
  readonly recent?: number;
  readonly skip?: number;
  readonly includeRawJson?: boolean;
}

interface ExtendedStatEntry {
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly stats: PlayerExtendedStats;
}

interface ResolvedPeriodData {
  readonly ascMatches: MatchRecord[];
  readonly dailyStats: DailyStatsRecord[];
  readonly extendedStatEntries: ExtendedStatEntry[];
  readonly extendedStatsList: PlayerExtendedStats[];
  readonly resolvedFrom: string | null;
  readonly resolvedTo: string | null;
  readonly hasPartialDayScaling: boolean;
}

function resolvePeriodData(
  repo: TrackerRepository,
  params: PeriodQueryParams,
): ResolvedPeriodData {
  const { gameType, modeIds, from, to, recent, skip, includeRawJson = false } = params;

  if (recent !== undefined || skip !== undefined) {
    const offset = skip ?? 0;
    const descMatches =
      recent !== undefined
        ? repo.queryMatches(
            { gameType, modeIds },
            { order: 'desc', limit: recent, offset, includeRawJson },
          )
        : repo
            .queryMatches({ gameType, modeIds }, { order: 'desc', includeRawJson })
            .slice(offset);

    const ascMatches = [...descMatches].reverse();
    if (ascMatches.length === 0) {
      return {
        ascMatches: [],
        dailyStats: [],
        extendedStatEntries: [],
        extendedStatsList: [],
        resolvedFrom: null,
        resolvedTo: null,
        hasPartialDayScaling: false,
      };
    }

    const minDate = ascMatches[0]!.dateJst;
    const maxDate = ascMatches[ascMatches.length - 1]!.dateJst;
    const rawDailyStats = repo.queryDailyStats({
      gameType,
      modeIds,
      from: minDate,
      to: maxDate,
    });

    const dailyByKey = new Map<string, DailyStatsRecord>();
    for (const d of rawDailyStats) {
      dailyByKey.set(`${d.dateJst}#${d.modeId}`, d);
    }

    const selectedMatchesByKey = new Map<string, MatchRecord[]>();
    for (const m of ascMatches) {
      const key = `${m.dateJst}#${m.modeId}`;
      const list = selectedMatchesByKey.get(key);
      if (list) {
        list.push(m);
      } else {
        selectedMatchesByKey.set(key, [m]);
      }
    }

    // 同日同卓の一部のみ抽出された日（または daily_stats 未存在の日）だけ match_stats を一括参照
    const partialDayUuids: string[] = [];
    for (const [key, groupMatches] of selectedMatchesByKey.entries()) {
      const daily = dailyByKey.get(key);
      const isFullDay = daily !== undefined && daily.matchCount > 0 && groupMatches.length >= daily.matchCount;
      if (!isFullDay) {
        for (const m of groupMatches) {
          partialDayUuids.push(m.uuid);
        }
      }
    }
    const matchStatsByUuid =
      partialDayUuids.length > 0
        ? repo.queryMatchStatsByUuids(partialDayUuids)
        : new Map<string, MatchStatsRecord>();

    const sortedKeys = [...selectedMatchesByKey.keys()].sort((a, b) => a.localeCompare(b));
    const dailyStats: DailyStatsRecord[] = [];
    const extendedStatEntries: ExtendedStatEntry[] = [];
    let hasPartialDayScaling = false;

    for (const key of sortedKeys) {
      const groupMatches = selectedMatchesByKey.get(key)!;
      const daily = dailyByKey.get(key);
      const isFullDay = daily !== undefined && daily.matchCount > 0 && groupMatches.length >= daily.matchCount;

      if (isFullDay) {
        dailyStats.push(daily);
        extendedStatEntries.push({
          dateJst: daily.dateJst,
          modeId: daily.modeId,
          stats: daily.extendedStats,
        });
        continue;
      }

      const allMatchStatsAvailable = groupMatches.every((m) => matchStatsByUuid.has(m.uuid));
      if (allMatchStatsAvailable) {
        if (daily) {
          dailyStats.push(daily);
        }
        for (const m of groupMatches) {
          const ms = matchStatsByUuid.get(m.uuid)!;
          extendedStatEntries.push({
            dateJst: m.dateJst,
            modeId: m.modeId,
            stats: ms.extendedStats,
          });
        }
        continue;
      }

      if (daily) {
        dailyStats.push(daily);
        if (daily.matchCount > 0 && groupMatches.length < daily.matchCount) {
          hasPartialDayScaling = true;
          const ratio = groupMatches.length / daily.matchCount;
          extendedStatEntries.push({
            dateJst: daily.dateJst,
            modeId: daily.modeId,
            stats: scaleExtendedStats(daily.extendedStats, ratio, { minCount: 1 }),
          });
        } else {
          extendedStatEntries.push({
            dateJst: daily.dateJst,
            modeId: daily.modeId,
            stats: daily.extendedStats,
          });
        }
      }
    }

    return {
      ascMatches,
      dailyStats,
      extendedStatEntries,
      extendedStatsList: extendedStatEntries.map((e) => e.stats),
      resolvedFrom: minDate,
      resolvedTo: maxDate,
      hasPartialDayScaling,
    };
  }

  const filter = { gameType, from, to, modeIds };
  const ascMatches = repo.queryMatches(filter, { order: 'asc', includeRawJson });
  const dailyStats = repo.queryDailyStats(filter);
  const extendedStatEntries: ExtendedStatEntry[] = dailyStats.map((d) => ({
    dateJst: d.dateJst,
    modeId: d.modeId,
    stats: d.extendedStats,
  }));
  return {
    ascMatches,
    dailyStats,
    extendedStatEntries,
    extendedStatsList: extendedStatEntries.map((e) => e.stats),
    resolvedFrom: from ?? null,
    resolvedTo: to ?? null,
    hasPartialDayScaling: false,
  };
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

function resolveAutoMatchStep(totalMatches: number): number {
  if (totalMatches <= 5) return 1;
  if (totalMatches <= 15) return 3;
  if (totalMatches <= 30) return 5;
  if (totalMatches <= 120) return 10;
  if (totalMatches <= 300) return 20;
  if (totalMatches <= 700) return 50;
  return 100;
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

const RANK_PT_EPSILON = 1e-6;

interface ResolvedMatchRankPt {
  readonly beforeLevel: number;
  readonly level: number;
  readonly beforePt: number;
  readonly afterPt: number;
  readonly maxPt: number;
  readonly stackedBasePt: number;
  readonly effectiveDelta: number;
}

function clampPt(value: number, maxPt: number): number {
  return Math.max(0, Math.min(maxPt, value));
}

function applyPostMatchRankTransition(params: {
  readonly beforeLevel: number;
  readonly rawAfterPt: number;
  readonly allowPromotion: boolean;
  readonly allowDemotion: boolean;
}): {
  readonly level: number;
  readonly afterPt: number;
  readonly maxPt: number;
  readonly stackedBasePt: number;
} | null {
  const spec = getLevelPtSpec(params.beforeLevel);
  if (!spec) {
    return null;
  }

  if (params.allowPromotion && params.rawAfterPt >= spec.maxPt - RANK_PT_EPSILON) {
    const nextLevel = getNextLevel(params.beforeLevel);
    const nextSpec = getLevelPtSpec(nextLevel);
    if (nextLevel !== null && nextSpec) {
      return {
        level: nextLevel,
        afterPt: nextSpec.initPt,
        maxPt: nextSpec.maxPt,
        stackedBasePt: nextSpec.stackedBasePt,
      };
    }
  }

  if (params.allowDemotion && params.rawAfterPt < -RANK_PT_EPSILON) {
    const prevLevel = getPrevLevel(params.beforeLevel);
    const prevSpec = getLevelPtSpec(prevLevel);
    if (prevLevel !== null && prevSpec) {
      return {
        level: prevLevel,
        afterPt: prevSpec.initPt,
        maxPt: prevSpec.maxPt,
        stackedBasePt: prevSpec.stackedBasePt,
      };
    }
  }

  return {
    level: params.beforeLevel,
    afterPt: clampPt(params.rawAfterPt, spec.maxPt),
    maxPt: spec.maxPt,
    stackedBasePt: spec.stackedBasePt,
  };
}

/**
 * 同一 gameType の全卓対局履歴と全 daily_stats のアンカー情報から、
 * 各対局（uuid）時点の正確な段位内pt（対局前・対局後）を算出する。
 *
 * - daily_stats.stats.level は (dateJst, modeId) の matchCount 番目の対局時点の
 *   (対局前pt=score, 今回増減=delta) を保持しているため、これを基準点（アンカー）として扱う。
 * - 卓フィルタで他卓の対局が除外されても、全卓タイムライン上で算出することで
 *   他卓での増減や降段・再昇段によるズレ・上限張り付きを防ぐ。
 * - アンカー間に牌譜屋未収録卓（銀の間など）の対局が挟まって積算が一致しない場合は、
 *   区間内で最も時間間隔が大きい箇所で前後アンカーから順算／逆算を切り替える。
 */
function resolveRankPtTimeline(
  timelineMatches: readonly MatchRecord[],
  playerId: number,
  timelineDailyStats: readonly DailyStatsRecord[],
): Map<string, ResolvedMatchRankPt> {
  const result = new Map<string, ResolvedMatchRankPt>();
  const n = timelineMatches.length;
  if (n === 0) {
    return result;
  }

  const levels = timelineMatches.map((m) => extractPlayerLevel(m.rawJson, playerId));
  const dailyStatByKey = new Map<string, DailyStatsRecord>();
  for (const d of timelineDailyStats) {
    dailyStatByKey.set(`${d.dateJst}#${d.modeId}`, d);
  }

  // 各 (dateJst, modeId) の matchCount 番目の対局が daily_stats.stats.level と整合する場合にアンカー登録
  const seenByDayMode = new Map<string, number>();
  const anchors = new Map<number, number>();
  for (let i = 0; i < n; i += 1) {
    const m = timelineMatches[i]!;
    const key = `${m.dateJst}#${m.modeId}`;
    const seen = (seenByDayMode.get(key) ?? 0) + 1;
    seenByDayMode.set(key, seen);

    const daily = dailyStatByKey.get(key);
    const dailyLevel: PlayerLevel | undefined = daily?.stats.level;
    if (!daily || !dailyLevel || daily.matchCount <= 0 || seen !== daily.matchCount) {
      continue;
    }

    const lv = levels[i] ?? null;
    if (lv !== null && lv === dailyLevel.id && Math.abs(m.gradingScore - dailyLevel.delta) <= RANK_PT_EPSILON) {
      anchors.set(i, dailyLevel.score);
    }
  }

  const beforePts: Array<number | null> = Array.from({ length: n }, () => null);
  const afterPts: Array<number | null> = Array.from({ length: n }, () => null);

  let idx = 0;
  let prevNonNullLevel: number | null = null;

  while (idx < n) {
    const level = levels[idx] ?? null;
    const spec = getLevelPtSpec(level);
    if (level === null || !spec) {
      idx += 1;
      continue;
    }

    const runStart = idx;
    while (idx < n && levels[idx] === level) {
      idx += 1;
    }
    const runEnd = idx - 1;
    let nextLevelIdx = runEnd + 1;
    while (nextLevelIdx < n && levels[nextLevelIdx] === null) {
      nextLevelIdx += 1;
    }
    const nextRunLevel = nextLevelIdx < n ? levels[nextLevelIdx]! : null;
    const hasPrevTransition = prevNonNullLevel !== null && prevNonNullLevel !== level;
    prevNonNullLevel = level;

    const { initPt, maxPt, stackedBasePt } = spec;
    const runAnchors: number[] = [];
    for (let k = runStart; k <= runEnd; k += 1) {
      if (anchors.has(k)) {
        runAnchors.push(k);
      }
    }

    const propagateForward = (startIdx: number, endIdx: number, startBeforePt: number): void => {
      let cur = clampPt(startBeforePt, maxPt);
      for (let k = startIdx; k <= endIdx; k += 1) {
        beforePts[k] = cur;
        const nxt = clampPt(cur + timelineMatches[k]!.gradingScore, maxPt);
        afterPts[k] = nxt;
        cur = nxt;
      }
    };

    const propagateBackward = (startIdx: number, endIdx: number, endBeforePt: number): void => {
      const clampedEndBefore = clampPt(endBeforePt, maxPt);
      beforePts[endIdx] = clampedEndBefore;
      afterPts[endIdx] = clampPt(clampedEndBefore + timelineMatches[endIdx]!.gradingScore, maxPt);
      let curAfter = clampedEndBefore;
      for (let k = endIdx - 1; k >= startIdx; k -= 1) {
        const prevBefore = clampPt(curAfter - timelineMatches[k]!.gradingScore, maxPt);
        beforePts[k] = prevBefore;
        afterPts[k] = clampPt(prevBefore + timelineMatches[k]!.gradingScore, maxPt);
        curAfter = prevBefore;
      }
    };

    const findLargestGapSplit = (leftIdx: number, rightIdx: number): number => {
      let bestSplit = rightIdx;
      let bestGap = -Infinity;
      for (let k = leftIdx + 1; k <= rightIdx; k += 1) {
        const gap = timelineMatches[k]!.startTime - timelineMatches[k - 1]!.endTime;
        if (gap > bestGap) {
          bestGap = gap;
          bestSplit = k;
        }
      }
      return bestSplit;
    };

    if (runAnchors.length === 0) {
      propagateForward(runStart, runEnd, initPt);
    } else {
      // 1) 区間先頭 〜 最初のアンカー
      const firstAnchor = runAnchors[0]!;
      const firstAnchorBefore = anchors.get(firstAnchor)!;
      if (firstAnchor === runStart) {
        propagateBackward(firstAnchor, firstAnchor, firstAnchorBefore);
      } else if (hasPrevTransition) {
        let sim = clampPt(initPt, maxPt);
        for (let k = runStart; k < firstAnchor; k += 1) {
          sim = clampPt(sim + timelineMatches[k]!.gradingScore, maxPt);
        }
        if (Math.abs(sim - firstAnchorBefore) <= RANK_PT_EPSILON) {
          propagateForward(runStart, firstAnchor, initPt);
        } else {
          const split = findLargestGapSplit(runStart, firstAnchor);
          if (split > runStart) {
            propagateForward(runStart, split - 1, initPt);
          }
          propagateBackward(split, firstAnchor, firstAnchorBefore);
        }
      } else {
        propagateBackward(runStart, firstAnchor, firstAnchorBefore);
      }

      // 2) 連続するアンカー間
      for (let s = 0; s < runAnchors.length - 1; s += 1) {
        const a1 = runAnchors[s]!;
        const a2 = runAnchors[s + 1]!;
        const a2Before = anchors.get(a2)!;
        const startAfterA1 = afterPts[a1]!;

        let sim = startAfterA1;
        for (let k = a1 + 1; k < a2; k += 1) {
          sim = clampPt(sim + timelineMatches[k]!.gradingScore, maxPt);
        }

        if (Math.abs(sim - a2Before) <= RANK_PT_EPSILON) {
          propagateForward(a1 + 1, a2, startAfterA1);
        } else {
          const split = findLargestGapSplit(a1, a2);
          if (split > a1 + 1) {
            propagateForward(a1 + 1, split - 1, startAfterA1);
          }
          propagateBackward(split, a2, a2Before);
        }
      }

      // 3) 最後のアンカー 〜 区間末尾（daily_stats 未同期・遅延分）
      const lastAnchor = runAnchors[runAnchors.length - 1]!;
      if (lastAnchor < runEnd) {
        propagateForward(lastAnchor + 1, runEnd, afterPts[lastAnchor]!);
      }
    }

    for (let k = runStart; k <= runEnd; k += 1) {
      const b = beforePts[k];
      const a = afterPts[k];
      if (b !== null && a !== null) {
        const rawAfterPt = b + timelineMatches[k]!.gradingScore;
        const effectiveDelta = a - b;
        const isRunEnd = k === runEnd;
        const isAnchored = anchors.has(k);
        const allowPromotion =
          (isRunEnd && (nextRunLevel === null || nextRunLevel > level || isAnchored)) ||
          (!isRunEnd && isAnchored);
        const allowDemotion =
          (isRunEnd && (nextRunLevel === null || nextRunLevel < level || isAnchored)) ||
          (!isRunEnd && isAnchored);
        const post = applyPostMatchRankTransition({
          beforeLevel: level,
          rawAfterPt,
          allowPromotion,
          allowDemotion,
        });
        result.set(timelineMatches[k]!.uuid, {
          beforeLevel: level,
          level: post?.level ?? level,
          beforePt: b,
          afterPt: post?.afterPt ?? a,
          maxPt: post?.maxPt ?? maxPt,
          stackedBasePt: post?.stackedBasePt ?? stackedBasePt,
          effectiveDelta,
        });
      }
    }
  }

  return result;
}

function buildMatchSeries(
  ascMatches: readonly MatchRecord[],
  playerId: number,
  timelineMatches: readonly MatchRecord[] = ascMatches,
  timelineDailyStats: readonly DailyStatsRecord[] = [],
  precomputedRankPtByUuid?: ReadonlyMap<string, ResolvedMatchRankPt>,
): MatchSeriesPoint[] {
  const points: MatchSeriesPoint[] = [];
  let rankSum20 = 0;
  let rankSum50 = 0;
  let rankSum100 = 0;
  let cumulativeGradingScore = 0;
  let adjustedCumulative = 0;

  const rankPtByUuid =
    precomputedRankPtByUuid ?? resolveRankPtTimeline(timelineMatches, playerId, timelineDailyStats);

  for (let i = 0; i < ascMatches.length; i += 1) {
    const m = ascMatches[i]!;
    const rankPt = rankPtByUuid.get(m.uuid);
    const level = rankPt?.level ?? extractPlayerLevel(m.rawJson, playerId);

    rankSum20 += m.rank;
    rankSum50 += m.rank;
    rankSum100 += m.rank;
    cumulativeGradingScore += m.gradingScore;

    if (i >= 20) rankSum20 -= ascMatches[i - 20]!.rank;
    if (i >= 50) rankSum50 -= ascMatches[i - 50]!.rank;
    if (i >= 100) rankSum100 -= ascMatches[i - 100]!.rank;

    let levelPt: number | null = null;
    let levelMaxPt: number | null = null;
    let rankProgressPt: number | null = null;

    if (rankPt) {
      adjustedCumulative += rankPt.effectiveDelta;
      levelPt = Math.round(rankPt.afterPt);
      levelMaxPt = rankPt.maxPt;
      rankProgressPt = rankPt.stackedBasePt + levelPt;
    } else {
      adjustedCumulative += m.gradingScore;
    }

    const adjustedCumulativeGradingScore = Math.round(adjustedCumulative);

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
      rankProgressPt,
      ma20: i + 1 >= 20 ? rankSum20 / 20 : null,
      ma50: i + 1 >= 50 ? rankSum50 / 50 : null,
      ma100: i + 1 >= 100 ? rankSum100 / 100 : null,
    });
  }

  return points;
}

function extractRankEvents(params: {
  readonly timelineMatches: readonly MatchRecord[];
  readonly filteredMatches: readonly MatchRecord[];
  readonly playerId: number;
  readonly rankPtByUuid?: ReadonlyMap<string, ResolvedMatchRankPt>;
  readonly fromDate?: string;
  readonly toDate?: string;
  readonly isCountRange: boolean;
  readonly hasSkip: boolean;
}): MatchRankEvent[] {
  const {
    timelineMatches,
    filteredMatches,
    playerId,
    rankPtByUuid,
    fromDate,
    toDate,
    isCountRange,
    hasSkip,
  } = params;
  if (filteredMatches.length === 0 || timelineMatches.length === 0) {
    return [];
  }

  const firstVisible = filteredMatches[0]!;
  const lastVisible = filteredMatches[filteredMatches.length - 1]!;
  const filteredUuidSet = new Set(filteredMatches.map((m) => m.uuid));

  const pushIfInRange = (m: MatchRecord, fromLevel: number, toLevel: number): void => {
    const inLowerBound = isCountRange
      ? m.startTime >= firstVisible.startTime
      : fromDate !== undefined
        ? m.dateJst >= fromDate
        : m.startTime >= firstVisible.startTime;
    const inUpperBound = isCountRange
      ? !hasSkip || m.startTime <= lastVisible.startTime
      : toDate === undefined || m.dateJst <= toDate;

    if (inLowerBound && inUpperBound) {
      events.push({
        dateJst: m.dateJst,
        startTime: m.startTime,
        matchUuid: m.uuid,
        modeId: m.modeId,
        fromLevel,
        toLevel,
        isPromotion: toLevel > fromLevel,
        inFilteredMatches: filteredUuidSet.has(m.uuid),
      });
    }
  };

  const events: MatchRankEvent[] = [];
  let prevAfterLevel: number | null = null;

  for (const m of timelineMatches) {
    const resolved = rankPtByUuid?.get(m.uuid);
    const beforeLevel = resolved?.beforeLevel ?? extractPlayerLevel(m.rawJson, playerId);
    const afterLevel = resolved?.level ?? beforeLevel;
    if (beforeLevel === null && afterLevel === null) {
      continue;
    }

    if (prevAfterLevel !== null && beforeLevel !== null && beforeLevel !== prevAfterLevel) {
      pushIfInRange(m, prevAfterLevel, beforeLevel);
    }

    if (beforeLevel !== null && afterLevel !== null && afterLevel !== beforeLevel) {
      pushIfInRange(m, beforeLevel, afterLevel);
    }

    prevAfterLevel = afterLevel ?? beforeLevel;
  }

  return events;
}

interface RankAnchor {
  readonly match: MatchRecord;
  readonly levelId: number;
  readonly scoreBeforeMatch: number;
}

function findLatestValidRankAnchor(
  repo: TrackerRepository,
  gameType: GameType,
  playerId: number,
  dailyStats: readonly DailyStatsRecord[],
): RankAnchor | null {
  const byDate = new Map<string, DailyStatsRecord[]>();
  for (const d of dailyStats) {
    if (!d.stats.level || d.matchCount <= 0) {
      continue;
    }
    const list = byDate.get(d.dateJst);
    if (list) {
      list.push(d);
    } else {
      byDate.set(d.dateJst, [d]);
    }
  }

  const datesDesc = [...byDate.keys()].sort((a, b) => b.localeCompare(a));

  for (const dateJst of datesDesc) {
    const candidates = byDate.get(dateJst);
    if (!candidates || candidates.length === 0) continue;

    const dayMatches = repo.queryMatches(
      { gameType, from: dateJst, to: dateJst },
      { order: 'asc', includeRawJson: true },
    );
    if (dayMatches.length === 0) continue;

    let bestAnchor: RankAnchor | null = null;
    for (const d of candidates) {
      const level = d.stats.level;
      if (!level) continue;

      let modeSeen = 0;
      let anchorMatch: MatchRecord | null = null;
      for (const m of dayMatches) {
        if (m.modeId === d.modeId) {
          modeSeen += 1;
          if (modeSeen === d.matchCount) {
            anchorMatch = m;
            break;
          }
        }
      }
      if (!anchorMatch) continue;
      if (Math.abs(anchorMatch.gradingScore - level.delta) > 1e-6) continue;

      const matchLevel = extractPlayerLevel(anchorMatch.rawJson, playerId);
      if (matchLevel !== null && matchLevel !== level.id) continue;

      if (!bestAnchor || anchorMatch.startTime > bestAnchor.match.startTime) {
        bestAnchor = {
          match: anchorMatch,
          levelId: level.id,
          scoreBeforeMatch: level.score,
        };
      }
    }

    if (bestAnchor) {
      return bestAnchor;
    }
  }

  return null;
}

function resolveCurrentRankStatus(
  repo: TrackerRepository,
  gameType: GameType,
  playerId: number,
): CurrentRankStatus | null {
  const latestMatch = repo.queryMatches(
    { gameType },
    { order: 'desc', limit: 1, includeRawJson: true },
  )[0];
  const dailyStats = repo.queryDailyStats({ gameType });

  let levelId: number | null = null;
  let currentPtRaw: number | null = null;
  let dateJst = latestMatch?.dateJst ?? '';

  const anchor = latestMatch
    ? findLatestValidRankAnchor(repo, gameType, playerId, dailyStats)
    : null;

  if (anchor) {
    const tailMatches = repo.queryMatches(
      { gameType, from: anchor.match.dateJst },
      { order: 'asc', includeRawJson: true },
    );
    const anchorIdx = tailMatches.findIndex((m) => m.uuid === anchor.match.uuid);

    if (anchorIdx !== -1) {
      let curLevel = anchor.levelId;
      let curPt = anchor.scoreBeforeMatch;

      const tailLevels = tailMatches.map((m) => extractPlayerLevel(m.rawJson, playerId));
      for (let i = anchorIdx; i < tailMatches.length; i += 1) {
        const m = tailMatches[i]!;
        if (i > anchorIdx) {
          const matchLevel = tailLevels[i] ?? null;
          if (matchLevel !== null && matchLevel !== curLevel) {
            curLevel = matchLevel;
            const nextSpec = getLevelPtSpec(curLevel);
            curPt = nextSpec ? nextSpec.initPt : 0;
          }
        }

        let nextMatchLevel: number | null = null;
        for (let j = i + 1; j < tailMatches.length; j += 1) {
          const lv = tailLevels[j] ?? null;
          if (lv !== null) {
            nextMatchLevel = lv;
            break;
          }
        }

        const rawPt = curPt + m.gradingScore;
        const post = applyPostMatchRankTransition({
          beforeLevel: curLevel,
          rawAfterPt: rawPt,
          allowPromotion: nextMatchLevel === null || nextMatchLevel > curLevel,
          allowDemotion: nextMatchLevel === null || nextMatchLevel < curLevel,
        });
        if (post) {
          curLevel = post.level;
          curPt = post.afterPt;
        } else {
          curPt = rawPt;
        }
      }

      levelId = curLevel;
      currentPtRaw = curPt;
      dateJst = tailMatches[tailMatches.length - 1]!.dateJst;
    }
  }

  if (levelId === null) {
    let chosenDaily: DailyStatsRecord | null = null;
    if (latestMatch) {
      for (let i = dailyStats.length - 1; i >= 0; i -= 1) {
        const d = dailyStats[i]!;
        if (d.dateJst === latestMatch.dateJst && d.modeId === latestMatch.modeId && d.stats.level) {
          chosenDaily = d;
          break;
        }
      }
    }
    if (!chosenDaily) {
      for (let i = dailyStats.length - 1; i >= 0; i -= 1) {
        const d = dailyStats[i]!;
        if (d.stats.level) {
          chosenDaily = d;
          break;
        }
      }
    }

    levelId = chosenDaily?.stats.level?.id ?? null;
    currentPtRaw = chosenDaily?.stats.level
      ? chosenDaily.stats.level.score + chosenDaily.stats.level.delta
      : null;
    dateJst = latestMatch?.dateJst ?? chosenDaily?.dateJst ?? '';

    if (latestMatch?.rawJson) {
      const matchLevel = extractPlayerLevel(latestMatch.rawJson, playerId);
      if (matchLevel !== null && levelId === null) {
        levelId = matchLevel;
      }
    }

    if (levelId !== null && currentPtRaw !== null) {
      const post = applyPostMatchRankTransition({
        beforeLevel: levelId,
        rawAfterPt: currentPtRaw,
        allowPromotion: true,
        allowDemotion: true,
      });
      if (post) {
        levelId = post.level;
        currentPtRaw = post.afterPt;
      }
    }
  }

  if (levelId === null) return null;
  const levelLabel = formatLevelLabel(levelId);
  const spec = getLevelPtSpec(levelId);
  if (!levelLabel || !spec) return null;

  const tier = Math.floor((levelId % 1000) / 100);
  const isKonten = tier >= 6;
  const maxPt = spec.maxPt;
  const currentPt =
    currentPtRaw !== null
      ? Math.max(0, Math.min(maxPt, Math.round(currentPtRaw)))
      : spec.initPt;
  const remainingPt = Math.max(0, maxPt - currentPt);
  const progress = maxPt > 0 ? Math.max(0, Math.min(1, currentPt / maxPt)) : 0;

  return {
    level: levelId,
    levelLabel,
    currentPt,
    maxPt,
    remainingPt,
    progress,
    isKonten,
    dateJst,
  };
}

export function createApp(deps: ServerDependencies): Hono {
  const {
    config,
    dbManager,
    client,
    copyImageToClipboard = copyPngToSystemClipboard,
    downloadsDir: overrideDownloadsDir,
  } = deps;
  const downloadsDir = resolveDownloadsDir(config, overrideDownloadsDir);
  const app = new Hono();
  const jobManager = new JobManager(dbManager, client);

  const LEVEL_STATS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const levelStatsCache = new Map<
    GameType,
    { readonly snapshot: LevelDistributionSnapshot; readonly cachedAt: number }
  >();
  const levelStatsInflight = new Map<GameType, Promise<LevelDistributionSnapshot | null>>();

  async function getLevelDistribution(
    gameType: GameType,
  ): Promise<LevelDistributionSnapshot | null> {
    const now = Date.now();
    const cached = levelStatsCache.get(gameType);
    if (cached && now - cached.cachedAt < LEVEL_STATS_CACHE_TTL_MS) {
      return cached.snapshot;
    }

    const existing = levelStatsInflight.get(gameType);
    if (existing) {
      return existing;
    }

    const promise = (async (): Promise<LevelDistributionSnapshot | null> => {
      try {
        const res = await client.fetchLevelStatistics(gameType);
        if (!res.ok || !res.data) {
          return cached?.snapshot ?? null;
        }
        const parsed = parseAmaeLevelStatistics(gameType, res.data, new Date().toISOString());
        if (!parsed) {
          return cached?.snapshot ?? null;
        }
        levelStatsCache.set(gameType, { snapshot: parsed, cachedAt: Date.now() });
        return parsed;
      } catch {
        return cached?.snapshot ?? null;
      } finally {
        levelStatsInflight.delete(gameType);
      }
    })();

    levelStatsInflight.set(gameType, promise);
    return promise;
  }

  app.use('/api/*', cors());

  app.get('/api/health', (c) => c.json({ ok: true }));

  // --- players CRUD ---

  app.get('/api/players', (c) => {
    const response: PlayersResponse = {
      selfPlayerId: dbManager.getSelfPlayerId(),
      players: dbManager.listPlayers(),
    };
    return c.json(response);
  });

  app.post('/api/players', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'JSON ボディの解析に失敗しました' }, 400);
    }
    const parsed = playerCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues.map((i) => i.message).join(', ') }, 400);
    }
    const { playerId, name, memo } = parsed.data;
    if (dbManager.isSelfPlayer(playerId)) {
      return c.json({ error: '自分自身のプレイヤーIDは既に登録されています' }, 409);
    }
    if (dbManager.hasPlayer(playerId)) {
      return c.json({ error: `プレイヤーID ${playerId} は既に登録されています` }, 409);
    }
    const created = dbManager.ensurePlayer({ playerId, name, memo });
    return c.json(created, 201);
  });

  app.patch('/api/players/:playerId', async (c) => {
    const pid = parsePlayerIdParam(
      c.req.param('playerId'),
      config.playerId,
      dbManager,
      'playerId',
    );
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'JSON ボディの解析に失敗しました' }, 400);
    }
    const parsed = playerUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues.map((i) => i.message).join(', ') }, 400);
    }
    const updated = dbManager.updatePlayerMeta(pid.value, parsed.data);
    if (!updated) {
      return c.json({ error: `プレイヤーID ${pid.value} のデータベースが見つかりません` }, 404);
    }
    return c.json(updated);
  });

  app.delete('/api/players/:playerId', (c) => {
    const rawId = c.req.param('playerId');
    if (!/^\d+$/.test(rawId) || !isValidPlayerId(Number(rawId))) {
      return c.json({ error: `不正な playerId です: "${rawId}"` }, 400);
    }
    const targetId = Number(rawId);
    if (dbManager.isSelfPlayer(targetId)) {
      return c.json({ error: '自分自身のデータベースは削除できません' }, 400);
    }
    if (jobManager.getRunningPlayerId() === targetId) {
      return c.json({ error: '同期または取得処理を実行中のプレイヤーは削除できません。完了または中断後にお試しください。' }, 409);
    }
    const deleted = dbManager.deletePlayer(targetId);
    if (!deleted) {
      return c.json({ error: `プレイヤーID ${targetId} のデータベースが見つかりません` }, 404);
    }
    return c.json({ deleted: true });
  });

  app.post('/api/players/:playerId/backfill', async (c) => {
    const pid = parsePlayerIdParam(
      c.req.param('playerId'),
      config.playerId,
      dbManager,
      'playerId',
    );
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    if (jobManager.isRunning()) {
      return c.json({ error: '現在別の同期または取得処理を実行中です。完了までお待ちください。' }, 409);
    }

    let rawBody: unknown = {};
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        rawBody = await c.req.json();
      } catch {
        return c.json({ error: 'JSON ボディの解析に失敗しました' }, 400);
      }
    }

    const parsed = backfillRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues.map((i) => i.message).join(', ') }, 400);
    }

    const { from, recentDays, gameTypes, force } = parsed.data;
    const fromDateJst =
      from ?? (recentDays !== undefined ? daysAgoJst(recentDays - 1) : undefined);
    const targetGameTypes: readonly GameType[] = gameTypes
      ? [...new Set(gameTypes)]
      : config.enabledGameTypes;

    const snapshot = jobManager.startBackfill({
      playerId: pid.value,
      gameTypes: targetGameTypes,
      fromDateJst,
      force,
    });
    return c.json(snapshot, 202);
  });

  // --- jobs status / cancel ---

  app.get('/api/jobs/current', (c) => c.json(jobManager.getStatus()));

  app.post('/api/jobs/current/cancel', (c) => {
    const cancelled = jobManager.cancelCurrentJob();
    if (!cancelled) {
      return c.json({ error: '現在実行中のジョブはありません' }, 404);
    }
    return c.json(cancelled);
  });

  app.get('/api/config', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const { dateRanges, currentRanks, playedModes } = dbManager.withPlayerRepo(
      pid.value,
      (repo) => ({
        dateRanges: {
          pl4: repo.getDateRange('pl4'),
          pl3: repo.getDateRange('pl3'),
        },
        currentRanks: {
          pl4: resolveCurrentRankStatus(repo, 'pl4', pid.value),
          pl3: resolveCurrentRankStatus(repo, 'pl3', pid.value),
        },
        playedModes: {
          pl4: repo.getPlayedModeIds('pl4'),
          pl3: repo.getPlayedModeIds('pl3'),
        },
      }),
    );

    const response: ConfigResponse = {
      defaultGameType: config.defaultGameType,
      enabledGameTypes: config.enabledGameTypes,
      playerId: pid.value,
      dateRanges,
      currentRanks,
      playedModes,
    };
    return c.json(response);
  });

  app.get('/api/level-statistics', async (c) => {
    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const snapshot = await getLevelDistribution(gt.value);
    const response: LevelStatisticsResponse = {
      gameType: gt.value,
      snapshot,
    };
    return c.json(response);
  });

  app.get('/api/overview', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);

    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);

    const recent = parseIntRangeParam(c.req.query('recent'), 'recent', 1);
    if (!recent.ok) return c.json({ error: recent.error }, 400);

    const skip = parseIntRangeParam(c.req.query('skip'), 'skip', 0);
    if (!skip.ok) return c.json({ error: skip.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const { resolved, latestLevel } = dbManager.withPlayerRepo(pid.value, (repo) => {
      const data = resolvePeriodData(repo, {
        gameType: gt.value,
        from: from.value,
        to: to.value,
        recent: recent.value,
        skip: skip.value,
        modeIds: modes.value,
      });
      let lv: number | null = null;
      if (data.ascMatches.length > 0) {
        const latestRow =
          recent.value !== undefined || skip.value !== undefined
            ? repo.queryMatches(
                { gameType: gt.value, modeIds: modes.value },
                { order: 'desc', limit: 1, offset: skip.value ?? 0, includeRawJson: true },
              )[0]
            : repo.queryMatches(
                { gameType: gt.value, modeIds: modes.value, from: from.value, to: to.value },
                { order: 'desc', limit: 1, includeRawJson: true },
              )[0];
        if (latestRow?.rawJson) {
          lv = extractPlayerLevel(latestRow.rawJson, pid.value);
        }
      }
      return { resolved: data, latestLevel: lv };
    });
    const overview = aggregateOverview(
      gt.value,
      resolved.ascMatches,
      resolved.extendedStatsList,
      latestLevel,
    );

    const response: OverviewResponse = {
      gameType: gt.value,
      from: resolved.resolvedFrom,
      to: resolved.resolvedTo,
      modeIds: modes.value,
      basic: overview.basic,
      extended: overview.extended,
      rankPerformance: overview.rankPerformance,
      isPartialDayEstimated: resolved.hasPartialDayScaling,
    };
    return c.json(response);
  });

  app.get('/api/compare', (c) => {
    const basePid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!basePid.ok) return c.json({ error: basePid.error }, basePid.status);

    const pidA = parsePlayerIdParam(
      c.req.query('playerIdA'),
      basePid.value,
      dbManager,
      'playerIdA',
    );
    if (!pidA.ok) return c.json({ error: pidA.error }, pidA.status);

    const pidB = parsePlayerIdParam(
      c.req.query('playerIdB'),
      basePid.value,
      dbManager,
      'playerIdB',
    );
    if (!pidB.ok) return c.json({ error: pidB.error }, pidB.status);

    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const fromA = parseDateParam(c.req.query('fromA'), 'fromA');
    if (!fromA.ok) return c.json({ error: fromA.error }, 400);
    const toA = parseDateParam(c.req.query('toA'), 'toA');
    if (!toA.ok) return c.json({ error: toA.error }, 400);
    const recentA = parseIntRangeParam(c.req.query('recentA'), 'recentA', 1);
    if (!recentA.ok) return c.json({ error: recentA.error }, 400);
    const skipA = parseIntRangeParam(c.req.query('skipA'), 'skipA', 0);
    if (!skipA.ok) return c.json({ error: skipA.error }, 400);

    const fromB = parseDateParam(c.req.query('fromB'), 'fromB');
    if (!fromB.ok) return c.json({ error: fromB.error }, 400);
    const toB = parseDateParam(c.req.query('toB'), 'toB');
    if (!toB.ok) return c.json({ error: toB.error }, 400);
    const recentB = parseIntRangeParam(c.req.query('recentB'), 'recentB', 1);
    if (!recentB.ok) return c.json({ error: recentB.error }, 400);
    const skipB = parseIntRangeParam(c.req.query('skipB'), 'skipB', 0);
    if (!skipB.ok) return c.json({ error: skipB.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const { resolved: resolvedA, latestLevel: latestLevelA } = dbManager.withPlayerRepo(
      pidA.value,
      (repo) => {
        const data = resolvePeriodData(repo, {
          gameType: gt.value,
          from: fromA.value,
          to: toA.value,
          recent: recentA.value,
          skip: skipA.value,
          modeIds: modes.value,
        });
        let lv: number | null = null;
        if (data.ascMatches.length > 0) {
          const latestRow =
            recentA.value !== undefined || skipA.value !== undefined
              ? repo.queryMatches(
                  { gameType: gt.value, modeIds: modes.value },
                  { order: 'desc', limit: 1, offset: skipA.value ?? 0, includeRawJson: true },
                )[0]
              : repo.queryMatches(
                  { gameType: gt.value, modeIds: modes.value, from: fromA.value, to: toA.value },
                  { order: 'desc', limit: 1, includeRawJson: true },
                )[0];
          if (latestRow?.rawJson) {
            lv = extractPlayerLevel(latestRow.rawJson, pidA.value);
          }
        }
        return { resolved: data, latestLevel: lv };
      },
    );
    const { resolved: resolvedB, latestLevel: latestLevelB } = dbManager.withPlayerRepo(
      pidB.value,
      (repo) => {
        const data = resolvePeriodData(repo, {
          gameType: gt.value,
          from: fromB.value,
          to: toB.value,
          recent: recentB.value,
          skip: skipB.value,
          modeIds: modes.value,
        });
        let lv: number | null = null;
        if (data.ascMatches.length > 0) {
          const latestRow =
            recentB.value !== undefined || skipB.value !== undefined
              ? repo.queryMatches(
                  { gameType: gt.value, modeIds: modes.value },
                  { order: 'desc', limit: 1, offset: skipB.value ?? 0, includeRawJson: true },
                )[0]
              : repo.queryMatches(
                  { gameType: gt.value, modeIds: modes.value, from: fromB.value, to: toB.value },
                  { order: 'desc', limit: 1, includeRawJson: true },
                )[0];
          if (latestRow?.rawJson) {
            lv = extractPlayerLevel(latestRow.rawJson, pidB.value);
          }
        }
        return { resolved: data, latestLevel: lv };
      },
    );

    const overviewA = aggregateOverview(
      gt.value,
      resolvedA.ascMatches,
      resolvedA.extendedStatsList,
      latestLevelA,
    );
    const overviewB = aggregateOverview(
      gt.value,
      resolvedB.ascMatches,
      resolvedB.extendedStatsList,
      latestLevelB,
    );

    const response: CompareResponse = {
      gameType: gt.value,
      modeIds: modes.value,
      periodA: {
        from: resolvedA.resolvedFrom,
        to: resolvedA.resolvedTo,
        overview: overviewA,
      },
      periodB: {
        from: resolvedB.resolvedFrom,
        to: resolvedB.resolvedTo,
        overview: overviewB,
      },
      diff: {
        basic: computeBasicDiff(overviewA.basic, overviewB.basic),
        extended: computeExtendedDiff(overviewA.extended, overviewB.extended),
      },
    };
    return c.json(response);
  });

  app.get('/api/trends', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);
    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);
    const recent = parseIntRangeParam(c.req.query('recent'), 'recent', 1);
    if (!recent.ok) return c.json({ error: recent.error }, 400);
    const skip = parseIntRangeParam(c.req.query('skip'), 'skip', 0);
    if (!skip.ok) return c.json({ error: skip.error }, 400);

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

    const { resolved, activityMatchStatsByUuid } = dbManager.withPlayerRepo(pid.value, (repo) => {
      const resData = resolvePeriodData(repo, {
        gameType: gt.value,
        from: from.value,
        to: to.value,
        recent: recent.value,
        skip: skip.value,
        modeIds: modes.value,
      });

      const matchStatsMap = new Map<string, PlayerExtendedStats>();
      if (resData.ascMatches.length > 0) {
        const fetched = repo.queryMatchStatsByUuids(resData.ascMatches.map((m) => m.uuid));
        for (const [uuid, rec] of fetched.entries()) {
          matchStatsMap.set(uuid, rec.extendedStats);
        }

        // match_stats 未取得の試合でも、同日同卓が1戦のみ＆daily_statsが1戦分なら補完する
        const dailyByKey = new Map<string, DailyStatsRecord>();
        for (const d of resData.dailyStats) {
          dailyByKey.set(`${d.dateJst}#${d.modeId}`, d);
        }
        const matchCountByKey = new Map<string, number>();
        for (const m of resData.ascMatches) {
          const key = `${m.dateJst}#${m.modeId}`;
          matchCountByKey.set(key, (matchCountByKey.get(key) ?? 0) + 1);
        }
        for (const m of resData.ascMatches) {
          if (matchStatsMap.has(m.uuid)) continue;
          const key = `${m.dateJst}#${m.modeId}`;
          const daily = dailyByKey.get(key);
          if (
            daily &&
            daily.matchCount === 1 &&
            daily.roundCount > 0 &&
            (matchCountByKey.get(key) ?? 0) === 1
          ) {
            matchStatsMap.set(m.uuid, daily.extendedStats);
          }
        }
      }

      return { resolved: resData, activityMatchStatsByUuid: matchStatsMap };
    });

    const bucketMap = new Map<
      string,
      { matches: MatchRecord[]; stats: PlayerExtendedStats[] }
    >();

    for (const m of resolved.ascMatches) {
      const key = getBucketKey(m.dateJst, granularity);
      let entry = bucketMap.get(key);
      if (!entry) {
        entry = { matches: [], stats: [] };
        bucketMap.set(key, entry);
      }
      entry.matches.push(m);
    }

    for (const statEntry of resolved.extendedStatEntries) {
      const key = getBucketKey(statEntry.dateJst, granularity);
      let entry = bucketMap.get(key);
      if (!entry) {
        entry = { matches: [], stats: [] };
        bucketMap.set(key, entry);
      }
      entry.stats.push(statEntry.stats);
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
        rankCounts: basic.rankCounts,
        totalGradingScore: basic.totalGradingScore,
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

    const activity = aggregateActivity(gt.value, resolved.ascMatches, {
      matchStatsByUuid: activityMatchStatsByUuid,
    });

    const response: TrendsResponse = {
      gameType: gt.value,
      from: resolved.resolvedFrom,
      to: resolved.resolvedTo,
      modeIds: modes.value,
      granularity,
      points,
      activity,
    };
    return c.json(response);
  });

  app.get('/api/luck-skill', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);
    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);
    const recent = parseIntRangeParam(c.req.query('recent'), 'recent', 1);
    if (!recent.ok) return c.json({ error: recent.error }, 400);
    const skip = parseIntRangeParam(c.req.query('skip'), 'skip', 0);
    if (!skip.ok) return c.json({ error: skip.error }, 400);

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

    const rawBucketMode = c.req.query('bucketMode') ?? 'date';
    if (rawBucketMode !== 'date' && rawBucketMode !== 'match') {
      return c.json(
        { error: `不正な bucketMode です: "${rawBucketMode}" (date | match)` },
        400,
      );
    }
    const bucketMode: LuckSkillBucketMode = rawBucketMode;

    const matchStep = parseIntRangeParam(c.req.query('matchStep'), 'matchStep', 1);
    if (!matchStep.ok) return c.json({ error: matchStep.error }, 400);

    const rawBaseline = c.req.query('baseline') ?? 'room';
    if (rawBaseline !== 'room' && rawBaseline !== 'self') {
      return c.json(
        { error: `不正な baseline です: "${rawBaseline}" (room | self)` },
        400,
      );
    }
    const baselineMode: AnalysisBaselineMode = rawBaseline;

    const { resolved, allResolved, chunkMatchStatsByUuid } = dbManager.withPlayerRepo(
      pid.value,
      (repo) => {
        const resData = resolvePeriodData(repo, {
          gameType: gt.value,
          from: from.value,
          to: to.value,
          recent: recent.value,
          skip: skip.value,
          modeIds: modes.value,
        });
        const allResData =
          baselineMode === 'self'
            ? resolvePeriodData(repo, {
                gameType: gt.value,
                modeIds: modes.value,
              })
            : null;
        const matchStatsMap =
          bucketMode === 'match' && resData.ascMatches.length > 0
            ? repo.queryMatchStatsByUuids(resData.ascMatches.map((m) => m.uuid))
            : new Map<string, MatchStatsRecord>();
        return {
          resolved: resData,
          allResolved: allResData,
          chunkMatchStatsByUuid: matchStatsMap,
        };
      },
    );

    const buildModeWeights = (
      entries: readonly ExtendedStatEntry[],
      matches: readonly MatchRecord[],
    ): Map<ModeId, number> => {
      const weights = new Map<ModeId, number>();
      let total = 0;
      for (const entry of entries) {
        const c = entry.stats.count;
        if (Number.isFinite(c) && c > 0) {
          weights.set(entry.modeId, (weights.get(entry.modeId) ?? 0) + c);
          total += c;
        }
      }
      if (total === 0) {
        for (const m of matches) {
          weights.set(m.modeId, (weights.get(m.modeId) ?? 0) + 1);
        }
      }
      return weights;
    };

    const summaryModeWeights = buildModeWeights(
      resolved.extendedStatEntries,
      resolved.ascMatches,
    );

    let baseline = buildRoomBaseline(gt.value, modes.value, summaryModeWeights);
    let effectiveBaselineMode: AnalysisBaselineMode = 'room';
    let baselineMatchCount = 0;
    let baselineRoundCount = 0;

    if (baselineMode === 'self' && allResolved) {
      const allBasic = aggregateMatches(gt.value, allResolved.ascMatches);
      const allExt = aggregateExtendedStatsForAnalysis(allResolved.extendedStatsList);
      baselineMatchCount = allBasic.matchCount;
      baselineRoundCount = allExt.roundCount;
      if (allExt.roundCount > 0) {
        const allModeWeights = buildModeWeights(
          allResolved.extendedStatEntries,
          allResolved.ascMatches,
        );
        baseline = buildSelfBaseline(gt.value, modes.value, allBasic, allExt, allModeWeights);
        effectiveBaselineMode = 'self';
      }
    }

    const summaryBasic = aggregateMatches(gt.value, resolved.ascMatches);
    const summaryExt = aggregateExtendedStatsForAnalysis(resolved.extendedStatsList);
    const summary = computeLuckSkillSnapshot(gt.value, summaryBasic, summaryExt, baseline);

    let effectiveMatchStep: number | null = null;
    let points: LuckSkillTrendPoint[] = [];

    if (bucketMode === 'match') {
      effectiveMatchStep = matchStep.value ?? resolveAutoMatchStep(resolved.ascMatches.length);
      const dailyByKey = new Map<string, DailyStatsRecord>();
      for (const d of resolved.dailyStats) {
        dailyByKey.set(`${d.dateJst}#${d.modeId}`, d);
      }
      const selectedTotalByKey = new Map<string, number>();
      for (const m of resolved.ascMatches) {
        const key = `${m.dateJst}#${m.modeId}`;
        selectedTotalByKey.set(key, (selectedTotalByKey.get(key) ?? 0) + 1);
      }

      for (let offset = 0; offset < resolved.ascMatches.length; offset += effectiveMatchStep) {
        const chunk = resolved.ascMatches.slice(offset, offset + effectiveMatchStep);
        const startMatchIndex = offset + 1;
        const endMatchIndex = offset + chunk.length;
        const chunkMatchesByKey = new Map<string, MatchRecord[]>();
        for (const m of chunk) {
          const key = `${m.dateJst}#${m.modeId}`;
          const list = chunkMatchesByKey.get(key);
          if (list) {
            list.push(m);
          } else {
            chunkMatchesByKey.set(key, [m]);
          }
        }

        const chunkExtStats: PlayerExtendedStats[] = [];
        const chunkModeWeights = new Map<ModeId, number>();
        let chunkRoundWeightTotal = 0;
        for (const [key, keyMatches] of chunkMatchesByKey.entries()) {
          const d = dailyByKey.get(key);
          const denom = Math.max(d?.matchCount ?? 0, selectedTotalByKey.get(key) ?? 0);
          const isFullDay = d !== undefined && d.extendedStats.count > 0 && denom > 0 && keyMatches.length >= denom;
          if (isFullDay) {
            chunkExtStats.push(d.extendedStats);
            chunkModeWeights.set(
              d.modeId,
              (chunkModeWeights.get(d.modeId) ?? 0) + d.extendedStats.count,
            );
            chunkRoundWeightTotal += d.extendedStats.count;
            continue;
          }

          if (keyMatches.every((m) => chunkMatchStatsByUuid.has(m.uuid))) {
            for (const m of keyMatches) {
              const ms = chunkMatchStatsByUuid.get(m.uuid)!;
              chunkExtStats.push(ms.extendedStats);
              if (ms.extendedStats.count > 0) {
                chunkModeWeights.set(
                  m.modeId,
                  (chunkModeWeights.get(m.modeId) ?? 0) + ms.extendedStats.count,
                );
                chunkRoundWeightTotal += ms.extendedStats.count;
              }
            }
            continue;
          }

          if (!d || d.extendedStats.count <= 0 || denom <= 0) continue;
          const ratio = keyMatches.length / denom;
          const scaled = scaleExtendedStats(d.extendedStats, ratio, { minCount: 1 });
          chunkExtStats.push(scaled);
          chunkModeWeights.set(d.modeId, (chunkModeWeights.get(d.modeId) ?? 0) + scaled.count);
          chunkRoundWeightTotal += scaled.count;
        }
        if (chunkRoundWeightTotal === 0) {
          for (const m of chunk) {
            chunkModeWeights.set(m.modeId, (chunkModeWeights.get(m.modeId) ?? 0) + 1);
          }
        }

        const basic = aggregateMatches(gt.value, chunk);
        const ext = aggregateExtendedStatsForAnalysis(chunkExtStats);
        const hasStats = ext.roundCount > 0 || basic.matchCount > 0;
        const pointBaseline =
          effectiveBaselineMode === 'room'
            ? buildRoomBaseline(gt.value, modes.value, chunkModeWeights)
            : baseline;
        const snap = hasStats
          ? computeLuckSkillSnapshot(gt.value, basic, ext, pointBaseline)
          : null;
        points.push({
          bucket: `${endMatchIndex}戦`,
          matchCount: basic.matchCount,
          roundCount: ext.roundCount,
          skillScore: snap ? snap.skillScore : null,
          luckScore: snap ? snap.luckScore : null,
          avgRank: basic.avgRank,
          netPointEfficiency: ext.netPointEfficiency,
          startMatchIndex,
          endMatchIndex,
          startDateJst: chunk[0]!.dateJst,
          endDateJst: chunk[chunk.length - 1]!.dateJst,
        });
      }
    } else {
      const bucketMap = new Map<
        string,
        { matches: MatchRecord[]; statEntries: ExtendedStatEntry[] }
      >();

      for (const m of resolved.ascMatches) {
        const key = getBucketKey(m.dateJst, granularity);
        let entry = bucketMap.get(key);
        if (!entry) {
          entry = { matches: [], statEntries: [] };
          bucketMap.set(key, entry);
        }
        entry.matches.push(m);
      }

      for (const statEntry of resolved.extendedStatEntries) {
        const key = getBucketKey(statEntry.dateJst, granularity);
        let entry = bucketMap.get(key);
        if (!entry) {
          entry = { matches: [], statEntries: [] };
          bucketMap.set(key, entry);
        }
        entry.statEntries.push(statEntry);
      }

      const sortedKeys = [...bucketMap.keys()].sort((a, b) => a.localeCompare(b));
      points = sortedKeys.map((bucket) => {
        const entry = bucketMap.get(bucket)!;
        const basic = aggregateMatches(gt.value, entry.matches);
        const ext = aggregateExtendedStatsForAnalysis(entry.statEntries.map((s) => s.stats));
        const hasStats = ext.roundCount > 0 || basic.matchCount > 0;
        const pointBaseline =
          effectiveBaselineMode === 'room'
            ? buildRoomBaseline(
                gt.value,
                modes.value,
                buildModeWeights(entry.statEntries, entry.matches),
              )
            : baseline;
        const snap = hasStats
          ? computeLuckSkillSnapshot(gt.value, basic, ext, pointBaseline)
          : null;
        return {
          bucket,
          matchCount: basic.matchCount,
          roundCount: ext.roundCount,
          skillScore: snap ? snap.skillScore : null,
          luckScore: snap ? snap.luckScore : null,
          avgRank: basic.avgRank,
          netPointEfficiency: ext.netPointEfficiency,
        };
      });
    }

    const response: LuckSkillResponse = {
      gameType: gt.value,
      from: resolved.resolvedFrom,
      to: resolved.resolvedTo,
      modeIds: modes.value,
      baselineMode,
      effectiveBaselineMode,
      baselineMatchCount,
      baselineRoundCount,
      granularity,
      bucketMode,
      matchStep: effectiveMatchStep,
      neutralThreshold: NEUTRAL_SCORE_THRESHOLD,
      summary,
      points,
    };
    return c.json(response);
  });

  app.get('/api/style-shifts', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);
    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);
    const recent = parseIntRangeParam(c.req.query('recent'), 'recent', 1);
    if (!recent.ok) return c.json({ error: recent.error }, 400);
    const skip = parseIntRangeParam(c.req.query('skip'), 'skip', 0);
    if (!skip.ok) return c.json({ error: skip.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const resolved = dbManager.withPlayerRepo(pid.value, (repo) =>
      resolvePeriodData(repo, {
        gameType: gt.value,
        from: from.value,
        to: to.value,
        recent: recent.value,
        skip: skip.value,
        modeIds: modes.value,
      }),
    );

    const dayMap = new Map<
      string,
      { matchCount: number; extendedStatsList: PlayerExtendedStats[] }
    >();

    for (const m of resolved.ascMatches) {
      let entry = dayMap.get(m.dateJst);
      if (!entry) {
        entry = { matchCount: 0, extendedStatsList: [] };
        dayMap.set(m.dateJst, entry);
      }
      entry.matchCount += 1;
    }

    for (const statEntry of resolved.extendedStatEntries) {
      let entry = dayMap.get(statEntry.dateJst);
      if (!entry) {
        entry = { matchCount: 0, extendedStatsList: [] };
        dayMap.set(statEntry.dateJst, entry);
      }
      entry.extendedStatsList.push(statEntry.stats);
    }

    const dailyInputs: StyleShiftDailyInput[] = [...dayMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateJst, entry]) => ({
        dateJst,
        matchCount: entry.matchCount,
        extendedStatsList: entry.extendedStatsList,
      }));

    const detected = detectStyleShifts(gt.value, dailyInputs);
    const response: StyleShiftsResponse = {
      gameType: gt.value,
      from: resolved.resolvedFrom,
      to: resolved.resolvedTo,
      modeIds: modes.value,
      totalMatches: detected.totalMatches,
      totalRounds: detected.totalRounds,
      sufficientData: detected.sufficientData,
      suggestions: detected.suggestions,
    };
    return c.json(response);
  });

  app.get('/api/matches', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const gt = parseGameTypeParam(c.req.query('gameType'), config.defaultGameType);
    if (!gt.ok) return c.json({ error: gt.error }, 400);

    const from = parseDateParam(c.req.query('from'), 'from');
    if (!from.ok) return c.json({ error: from.error }, 400);
    const to = parseDateParam(c.req.query('to'), 'to');
    if (!to.ok) return c.json({ error: to.error }, 400);
    const recent = parseIntRangeParam(c.req.query('recent'), 'recent', 1);
    if (!recent.ok) return c.json({ error: recent.error }, 400);
    const skip = parseIntRangeParam(c.req.query('skip'), 'skip', 0);
    if (!skip.ok) return c.json({ error: skip.error }, 400);

    const modes = parseModesParam(c.req.query('modes'), gt.value);
    if (!modes.ok) return c.json({ error: modes.error }, 400);

    const rawLimit = Number(c.req.query('limit') ?? 50);
    const rawOffset = Number(c.req.query('offset') ?? 0);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 50;
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const { resolved, timelineMatches, timelineDailyStats } = dbManager.withPlayerRepo(
      pid.value,
      (repo) => {
        const resolvedData = resolvePeriodData(repo, {
          gameType: gt.value,
          from: from.value,
          to: to.value,
          recent: recent.value,
          skip: skip.value,
          modeIds: modes.value,
          includeRawJson: true,
        });
        const lastMatch = resolvedData.ascMatches[resolvedData.ascMatches.length - 1];
        if (!lastMatch) {
          return { resolved: resolvedData, timelineMatches: [], timelineDailyStats: [] };
        }
        const isAllModes = modes.value.length === MODE_IDS_BY_GAME_TYPE[gt.value].length;
        const isTimelineAlreadyFull =
          isAllModes &&
          from.value === undefined &&
          recent.value === undefined &&
          skip.value === undefined;
        if (isTimelineAlreadyFull) {
          return {
            resolved: resolvedData,
            timelineMatches: resolvedData.ascMatches,
            timelineDailyStats: resolvedData.dailyStats,
          };
        }
        const isCountRange = recent.value !== undefined || skip.value !== undefined;
        const hasSkip = (skip.value ?? 0) > 0;
        const timelineTo = isCountRange
          ? hasSkip
            ? lastMatch.dateJst
            : undefined
          : to.value;
        const allMatches = repo.queryMatches(
          { gameType: gt.value, to: timelineTo },
          { order: 'asc', includeRawJson: true },
        );
        const allDailyStats = repo.queryDailyStats({
          gameType: gt.value,
          to: timelineTo,
        });
        return {
          resolved: resolvedData,
          timelineMatches: allMatches,
          timelineDailyStats: allDailyStats,
        };
      },
    );

    const total = resolved.ascMatches.length;
    const pagedDesc = [...resolved.ascMatches].reverse().slice(offset, offset + limit);

    const items: MatchListItem[] = pagedDesc.map((m) => {
      const def = getModeDefinition(m.modeId);
      const { rawJson: _rawJson, ...rest } = m;
      return {
        ...rest,
        modeLabel: def?.label ?? `Mode ${m.modeId}`,
        modeShortLabel: def?.shortLabel ?? `M${m.modeId}`,
        paifuUrl: buildPaifuUrl(m.uuid),
      };
    });

    const isCountRange = recent.value !== undefined || skip.value !== undefined;
    const hasSkip = (skip.value ?? 0) > 0;
    const rankPtByUuid = resolveRankPtTimeline(timelineMatches, pid.value, timelineDailyStats);
    const rankEvents = extractRankEvents({
      timelineMatches,
      filteredMatches: resolved.ascMatches,
      playerId: pid.value,
      rankPtByUuid,
      fromDate: from.value,
      toDate: to.value,
      isCountRange,
      hasSkip,
    });

    const response: MatchesResponse = {
      gameType: gt.value,
      from: resolved.resolvedFrom,
      to: resolved.resolvedTo,
      modeIds: modes.value,
      total,
      limit,
      offset,
      items,
      series: buildMatchSeries(
        resolved.ascMatches,
        pid.value,
        timelineMatches,
        timelineDailyStats,
        rankPtByUuid,
      ),
      rankEvents,
    };
    return c.json(response);
  });

  // --- milestones CRUD ---

  app.get('/api/milestones', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const rawGameType = c.req.query('gameType');
    let gameType: GameType | undefined;
    if (rawGameType !== undefined && rawGameType !== '') {
      if (!isGameType(rawGameType)) {
        return c.json({ error: `不正な gameType です: "${rawGameType}"` }, 400);
      }
      gameType = rawGameType;
    }
    const items = dbManager.withPlayerRepo(pid.value, (repo) => repo.listMilestones(gameType));
    const response: MilestonesResponse = { items };
    return c.json(response);
  });

  app.post('/api/milestones', async (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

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
    const created = dbManager.withPlayerRepo(pid.value, (repo) =>
      repo.createMilestone(parsed.data),
    );
    return c.json(created, 201);
  });

  app.put('/api/milestones/:id', async (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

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
    const updated = dbManager.withPlayerRepo(pid.value, (repo) =>
      repo.updateMilestone(id, parsed.data),
    );
    if (!updated) {
      return c.json({ error: '指定されたマイルストーンが見つかりません' }, 404);
    }
    return c.json(updated);
  });

  app.delete('/api/milestones/:id', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: '不正な ID です' }, 400);
    }
    const deleted = dbManager.withPlayerRepo(pid.value, (repo) => repo.deleteMilestone(id));
    if (!deleted) {
      return c.json({ error: '指定されたマイルストーンが見つかりません' }, 404);
    }
    return c.json({ deleted: true });
  });

  // --- sync status / manual run ---

  app.get('/api/sync/status', (c) => {
    const pid = parsePlayerIdParam(c.req.query('playerId'), config.playerId, dbManager);
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const statusData = dbManager.withPlayerRepo(pid.value, (repo) => ({
      latestByGameType: {
        pl4: repo.getLatestSyncLog('pl4'),
        pl3: repo.getLatestSyncLog('pl3'),
      },
      recentLogs: repo.listSyncLogs(20),
    }));

    const response: SyncStatusResponse = {
      isRunning: jobManager.isRunning(),
      ...statusData,
    };
    return c.json(response);
  });

  app.post('/api/sync/run', async (c) => {
    if (jobManager.isRunning()) {
      return c.json({ error: '現在同期または取得処理を実行中です。完了までお待ちください。' }, 409);
    }

    let targetGameTypes: readonly GameType[] = config.enabledGameTypes;
    let bodyPlayerId: string | undefined;
    const contentType = c.req.header('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        const body = (await c.req.json()) as { gameType?: string; playerId?: number | string };
        if (body.gameType) {
          if (!isGameType(body.gameType)) {
            return c.json({ error: `不正な gameType です: "${body.gameType}"` }, 400);
          }
          targetGameTypes = [body.gameType];
        }
        if (body.playerId !== undefined && body.playerId !== null) {
          bodyPlayerId = String(body.playerId);
        }
      } catch {
        // 空ボディは無視してデフォルトを使用
      }
    }

    const pid = parsePlayerIdParam(
      bodyPlayerId ?? c.req.query('playerId'),
      config.playerId,
      dbManager,
    );
    if (!pid.ok) return c.json({ error: pid.error }, pid.status);

    const results = await jobManager.runSync(pid.value, targetGameTypes);
    const response: SyncRunResponse = { results };
    return c.json(response);
  });

  // --- clipboard fallback (for non-secure HTTP origins such as Tailscale/LAN IP) ---

  const MAX_CLIPBOARD_IMAGE_BYTES = 25 * 1024 * 1024;

  app.post('/api/clipboard/image', async (c) => {
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    if (!contentType.includes('image/png')) {
      return c.json({ error: 'Content-Type は image/png を指定してください' }, 415);
    }

    const arrayBuffer = await c.req.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      return c.json({ error: '画像データが空です' }, 400);
    }
    if (arrayBuffer.byteLength > MAX_CLIPBOARD_IMAGE_BYTES) {
      return c.json({ error: '画像サイズが大きすぎます（上限 25MB）' }, 413);
    }

    const pngBuffer = Buffer.from(arrayBuffer);
    if (!isPngBuffer(pngBuffer)) {
      return c.json({ error: '有効な PNG 画像データではありません' }, 400);
    }

    try {
      await copyImageToClipboard(pngBuffer);
      return c.json({ copied: true });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: `クリップボードへのコピーに失敗しました: ${message}` }, 500);
    }
  });

  // --- export file save (auto-organized under data/downloads/YYYY-MM-DD/) ---

  const MAX_EXPORT_FILE_BYTES = 25 * 1024 * 1024;

  app.post('/api/exports', async (c) => {
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    let format: ExportFormat;
    if (contentType.includes('image/png')) {
      format = 'png';
    } else if (contentType.includes('text/html')) {
      format = 'html';
    } else {
      return c.json(
        { error: 'Content-Type は image/png または text/html を指定してください' },
        415,
      );
    }

    const rawFilename = c.req.query('filename') ?? '';
    const safeFilename = validateExportFilename(rawFilename, format);
    if (!safeFilename) {
      return c.json(
        { error: `不正なファイル名です: "${rawFilename}" (.${format} 形式で指定してください)` },
        400,
      );
    }

    const rawDate = c.req.query('date');
    const dateDir = rawDate && rawDate.trim() !== '' ? rawDate.trim() : undefined;
    if (dateDir !== undefined && !isValidDateDir(dateDir)) {
      return c.json(
        { error: `不正な date です: "${dateDir}" (YYYY-MM-DD 形式で指定してください)` },
        400,
      );
    }

    const arrayBuffer = await c.req.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      return c.json({ error: 'ファイルデータが空です' }, 400);
    }
    if (arrayBuffer.byteLength > MAX_EXPORT_FILE_BYTES) {
      return c.json({ error: 'ファイルサイズが大きすぎます（上限 25MB）' }, 413);
    }

    const buffer = Buffer.from(arrayBuffer);
    if (format === 'png' && !isPngBuffer(buffer)) {
      return c.json({ error: '有効な PNG 画像データではありません' }, 400);
    }

    try {
      const result = await saveExportFile({
        downloadsDir,
        workspaceRoot: config.workspaceRoot,
        filename: safeFilename,
        format,
        data: buffer,
        dateDir,
      });
      return c.json(result, 201);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: `エクスポートファイルの保存に失敗しました: ${message}` }, 500);
    }
  });

  return app;
}
