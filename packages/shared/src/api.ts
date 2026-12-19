import { diffNullable } from './aggregation.js';
import type { ActivitySummary } from './activity.js';
import type { BasicStatsSummary, ExtendedStatsSummary, OverviewStats } from './aggregation.js';
import type { GameType, ModeId } from './constants.js';
import type { LevelDistributionSnapshot } from './levelDistribution.js';
import type { RankPerformanceSummary } from './rankPerformance.js';
import type { MatchRecord, Milestone, SyncLog } from './schemas.js';
import type { StyleShiftSuggestion } from './styleShift.js';

export type TrendGranularity = 'day' | 'week' | 'month';

export interface GameTypeDateRange {
  readonly minDate: string | null;
  readonly maxDate: string | null;
  readonly matchCount: number;
}

export interface CurrentRankStatus {
  readonly level: number;
  readonly levelLabel: string;
  readonly currentPt: number;
  readonly maxPt: number;
  readonly remainingPt: number;
  readonly progress: number;
  readonly isKonten: boolean;
  readonly dateJst: string;
}

export interface ConfigResponse {
  readonly defaultGameType: GameType;
  readonly enabledGameTypes: readonly GameType[];
  readonly playerId: number;
  readonly dateRanges: Readonly<Record<GameType, GameTypeDateRange>>;
  readonly currentRanks: Readonly<Record<GameType, CurrentRankStatus | null>>;
  readonly playedModes: Readonly<Record<GameType, readonly ModeId[]>>;
}

export interface PlayerSummary {
  readonly playerId: number;
  readonly isSelf: boolean;
  readonly name: string;
  readonly memo: string;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  readonly dateRanges: Readonly<Record<GameType, GameTypeDateRange>>;
  readonly latestSyncAt: string | null;
  readonly dbSizeBytes: number;
}

export interface PlayersResponse {
  readonly selfPlayerId: number;
  readonly players: readonly PlayerSummary[];
}

export interface LevelStatisticsResponse {
  readonly gameType: GameType;
  readonly snapshot: LevelDistributionSnapshot | null;
}

export interface OverviewResponse {
  readonly gameType: GameType;
  readonly from: string | null;
  readonly to: string | null;
  readonly modeIds: readonly ModeId[];
  readonly basic: BasicStatsSummary;
  readonly extended: ExtendedStatsSummary;
  readonly rankPerformance: RankPerformanceSummary;
  /** 試合数指定で同日の一部対局のみ抽出されたため、詳細スタッツが日次集計からの按分推定を含むか */
  readonly isPartialDayEstimated?: boolean;
}

export interface BasicStatsDiff {
  readonly matchCount: number;
  readonly rankRates: readonly (number | null)[];
  readonly avgRank: number | null;
  readonly topRate: number | null;
  readonly rentaiRate: number | null;
  readonly lastAvoidRate: number | null;
  readonly bustRate: number | null;
  readonly avgScore: number | null;
  readonly maxScore: number | null;
  readonly minScore: number | null;
  readonly totalGradingScore: number;
}

export type ExtendedStatsDiff = {
  readonly [K in keyof ExtendedStatsSummary]: number | null;
};

export interface CompareResponse {
  readonly gameType: GameType;
  readonly modeIds: readonly ModeId[];
  readonly periodA: {
    readonly from: string | null;
    readonly to: string | null;
    readonly overview: OverviewStats;
  };
  readonly periodB: {
    readonly from: string | null;
    readonly to: string | null;
    readonly overview: OverviewStats;
  };
  readonly diff: {
    readonly basic: BasicStatsDiff;
    readonly extended: ExtendedStatsDiff;
  };
}

export interface TrendPoint {
  readonly bucket: string;
  readonly matchCount: number;
  readonly roundCount: number;
  readonly rankCounts: readonly number[];
  readonly totalGradingScore: number;
  readonly avgRank: number | null;
  readonly topRate: number | null;
  readonly rentaiRate: number | null;
  readonly lastAvoidRate: number | null;
  readonly winRate: number | null;
  readonly dealInRate: number | null;
  readonly riichiRate: number | null;
  readonly callRate: number | null;
  readonly avgWinScore: number | null;
  readonly avgDealInScore: number | null;
  readonly netPointEfficiency: number | null;
}

export interface TrendsResponse {
  readonly gameType: GameType;
  readonly from: string | null;
  readonly to: string | null;
  readonly modeIds: readonly ModeId[];
  readonly granularity: TrendGranularity;
  readonly points: readonly TrendPoint[];
  readonly activity: ActivitySummary;
}

export interface MatchListItem extends MatchRecord {
  readonly modeLabel: string;
  readonly modeShortLabel: string;
  readonly paifuUrl: string;
}

export interface MatchSeriesPoint {
  readonly index: number;
  readonly uuid: string;
  readonly startTime: number;
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly rank: number;
  readonly score: number;
  readonly gradingScore: number;
  readonly cumulativeGradingScore: number;
  readonly adjustedCumulativeGradingScore: number;
  readonly level: number | null;
  readonly levelPt: number | null;
  readonly levelMaxPt: number | null;
  readonly rankProgressPt: number | null;
  readonly ma20: number | null;
  readonly ma50: number | null;
  readonly ma100: number | null;
}

export interface MatchRankEvent {
  readonly dateJst: string;
  readonly startTime: number;
  readonly matchUuid: string;
  readonly modeId: ModeId;
  readonly fromLevel: number;
  readonly toLevel: number;
  readonly isPromotion: boolean;
  /** 現在の卓フィルタにこの対局が含まれているか（false は除外卓で発生した昇降段） */
  readonly inFilteredMatches: boolean;
}

export interface MatchesResponse {
  readonly gameType: GameType;
  readonly from: string | null;
  readonly to: string | null;
  readonly modeIds: readonly ModeId[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly items: readonly MatchListItem[];
  readonly series: readonly MatchSeriesPoint[];
  readonly rankEvents?: readonly MatchRankEvent[];
}

export interface MilestonesResponse {
  readonly items: readonly Milestone[];
}

export interface SyncStatusResponse {
  readonly isRunning: boolean;
  readonly latestByGameType: Readonly<Record<GameType, SyncLog | null>>;
  readonly recentLogs: readonly SyncLog[];
}

export interface SyncRunItemResult {
  readonly gameType: GameType;
  readonly status: 'success' | 'no_update' | 'rate_limited' | 'error' | 'cancelled';
  readonly newMatchesCount: number;
  readonly updatedDaysCount: number;
  readonly skippedDaysCount: number;
  readonly message: string;
}

export interface SyncRunResponse {
  readonly results: readonly SyncRunItemResult[];
}

export type CollectorJobType = 'sync' | 'backfill';
export type CollectorJobStatus =
  | 'running'
  | 'completed'
  | 'cancelled'
  | 'rate_limited'
  | 'error';

export interface CollectorJobProgress {
  readonly gameType: GameType;
  readonly phase: 'records' | 'daily_stats' | 'match_stats' | 'done';
  readonly fetchedMatches: number;
  readonly newMatches: number;
  readonly processedDays: number;
  readonly totalDays: number;
  readonly skippedDays: number;
  readonly message: string;
}

export interface CollectorJobSnapshot {
  readonly id: string;
  readonly type: CollectorJobType;
  readonly playerId: number;
  readonly gameTypes: readonly GameType[];
  readonly fromDateJst: string | null;
  readonly status: CollectorJobStatus;
  readonly cancelRequested: boolean;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly progress: CollectorJobProgress | null;
  readonly results: readonly SyncRunItemResult[];
  readonly errorMessage: string | null;
}

export interface CurrentJobResponse {
  readonly active: CollectorJobSnapshot | null;
  readonly lastFinished: CollectorJobSnapshot | null;
}

export interface StyleShiftsResponse {
  readonly gameType: GameType;
  readonly from: string | null;
  readonly to: string | null;
  readonly modeIds: readonly ModeId[];
  readonly totalMatches: number;
  readonly totalRounds: number;
  readonly sufficientData: boolean;
  readonly suggestions: readonly StyleShiftSuggestion[];
}

export interface ExportSaveResponse {
  readonly filename: string;
  readonly dateDir: string;
  readonly relativePath: string;
  readonly savedPath: string;
  readonly sizeBytes: number;
}

export function buildPaifuUrl(uuid: string): string {
  return `https://game.mahjongsoul.com/?paifu=${encodeURIComponent(uuid)}`;
}

export function computeBasicDiff(a: BasicStatsSummary, b: BasicStatsSummary): BasicStatsDiff {
  const rankRates = a.rankRates.map((rateA, idx) =>
    diffNullable(rateA ?? null, b.rankRates[idx] ?? null),
  );
  return {
    matchCount: b.matchCount - a.matchCount,
    rankRates,
    avgRank: diffNullable(a.avgRank, b.avgRank),
    topRate: diffNullable(a.topRate, b.topRate),
    rentaiRate: diffNullable(a.rentaiRate, b.rentaiRate),
    lastAvoidRate: diffNullable(a.lastAvoidRate, b.lastAvoidRate),
    bustRate: diffNullable(a.bustRate, b.bustRate),
    avgScore: diffNullable(a.avgScore, b.avgScore),
    maxScore: diffNullable(a.maxScore, b.maxScore),
    minScore: diffNullable(a.minScore, b.minScore),
    totalGradingScore: b.totalGradingScore - a.totalGradingScore,
  };
}

export function computeExtendedDiff(
  a: ExtendedStatsSummary,
  b: ExtendedStatsSummary,
): ExtendedStatsDiff {
  const result = {} as Record<keyof ExtendedStatsSummary, number | null>;
  const keys = Object.keys(a) as (keyof ExtendedStatsSummary)[];
  for (const key of keys) {
    result[key] = diffNullable(a[key], b[key]);
  }
  return result;
}
