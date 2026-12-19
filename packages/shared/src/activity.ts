import { aggregateExtendedStats } from './aggregation.js';
import { GAME_TYPE_META } from './constants.js';
import type { GameType } from './constants.js';
import { getJstDateParts } from './date.js';
import type { MatchRecord, PlayerExtendedStats } from './schemas.js';

export interface ActivityBucket {
  readonly key: string;
  readonly label: string;
  readonly matchCount: number;
  readonly rankCounts: readonly number[];
  readonly avgRank: number | null;
  readonly topRate: number | null;
  readonly lastRate: number | null;
  readonly lastAvoidRate: number | null;
  readonly bustCount: number;
  readonly bustRate: number | null;
  readonly totalGradingScore: number;
  readonly avgGradingScore: number | null;
  /** 試合単位の拡張スタッツ（match_stats）が紐づいた試合数 */
  readonly statsMatchCount: number;
  /** 試合単位スタッツの合計局数 */
  readonly roundCount: number;
  /** 非立直放銃率（降りられる局面での放銃率） */
  readonly nonRiichiDealInRate: number | null;
  /** 調整打点効率（打点効率 − 銃点損失） */
  readonly netPointEfficiency: number | null;
  /** 打点効率（1局あたり和了収入） */
  readonly avgPointEfficiency: number | null;
  /** 銃点損失（1局あたり放銃損失） */
  readonly dealInPointLoss: number | null;
  /** 和了率 */
  readonly winRate: number | null;
  /** 平均打点 */
  readonly avgWinScore: number | null;
  /** 平均放銃点 */
  readonly avgDealInScore: number | null;
  /** 立直率 */
  readonly riichiRate: number | null;
  /** 副露率 */
  readonly callRate: number | null;
  /** 副露後放銃率 */
  readonly callDealInRate: number | null;
}

export interface PostRankBucket extends ActivityBucket {
  readonly prevRank: number;
  /** 前戦がこの着順だった回数（データ末尾の1戦は次戦有無不明のため除外） */
  readonly totalOccurrences: number;
  /** セッション内で次戦を続行した回数（= matchCount） */
  readonly continuedCount: number;
  /** 継続率（continuedCount / totalOccurrences） */
  readonly continueRate: number | null;
}

export interface SessionMentalSummary {
  /** セッション1戦目（新規セッション開始戦） */
  readonly firstMatch: ActivityBucket;
  /** セッション2戦目以降（連戦・続行試合全体） */
  readonly continued: ActivityBucket;
  /** 前戦着順別の継続率＆次戦成績 */
  readonly byPrevRank: readonly PostRankBucket[];
  /** セッション累計収支（勝ち越し中 / 負け越し中）別の続行時成績 */
  readonly bySessionBalance: readonly ActivityBucket[];
}

export type SignificanceLevel = 'significant' | 'trend' | 'noise' | 'insufficient';
export type SignificanceTone = 'good' | 'bad' | 'neutral';
export type SignificanceComparisonMode = 'subset' | 'independent';

export interface SignificanceEvaluation {
  /** 対象 − 基準の表示用差分 */
  readonly diff: number;
  /** 標準化差 z（正が 対象 > 比較相手） */
  readonly zScore: number;
  /** 統計的有意水準: significant(|z|>=1.96) / trend(|z|>=1.645) / noise / insufficient */
  readonly level: SignificanceLevel;
  /** 色分けトーン（significant / trend のみ good または bad、それ以外は neutral） */
  readonly tone: SignificanceTone;
}

export interface ActivityKpiSummary {
  readonly totalMatches: number;
  readonly activeDays: number;
  readonly avgMatchesPerActiveDay: number | null;
  readonly maxMatchesInDay: number;
  readonly maxMatchesDate: string | null;
  readonly longestStreakDays: number;
}

export const DEFAULT_SESSION_GAP_MINUTES = 60;
const SESSION_GAP_WINDOW_MINUTES = 240;
const SESSION_GAP_PERCENTILE = 0.75;
const SESSION_GAP_MIN_SAMPLES = 10;
const SESSION_GAP_CANDIDATES = [15, 20, 30, 45, 60, 75, 90, 120] as const;

export type SessionGapMode = 'auto' | 'fallback' | 'manual';

export interface SessionGapResolution {
  readonly minutes: number;
  readonly mode: SessionGapMode;
  readonly sampleCount: number;
}

export interface ActivitySummary {
  readonly summary: ActivityKpiSummary;
  /** 対象期間全体の基準スタッツ（平常時との差分・基準線表示用） */
  readonly overall: ActivityBucket;
  /** 連戦セッション判定の最大間隔（分） */
  readonly sessionGapMinutes: number;
  /** 閾値の決定方式（auto: 期間データから自動判定 / fallback: サンプル少のため既定値 / manual: 明示指定） */
  readonly sessionGapMode: SessionGapMode;
  /** 月曜始まり（月・火・水・木・金・土・日） */
  readonly byWeekday: readonly ActivityBucket[];
  /** JST 0時〜23時 */
  readonly byHour: readonly ActivityBucket[];
  /** 深夜(0-5) / 朝(6-11) / 昼(12-17) / 夜(18-23) */
  readonly byTimeSlot: readonly ActivityBucket[];
  /** セッション内の連続対局数別（1戦目〜5戦目・6戦目+） */
  readonly byDailyGameOrder: readonly ActivityBucket[];
  /** セッション内の連続対局数別・集約版（1戦目〜3戦目・4戦目+） */
  readonly bySessionOrderCompact: readonly ActivityBucket[];
  /** セッション・メンタル分析（1戦目vs連戦、前戦着順別＆累計収支別の続行成績） */
  readonly sessionMental: SessionMentalSummary;
}

export interface AggregateActivityOptions {
  /** 前の対局終了から次の対局開始までの間隔がこの分数以内なら連戦としてカウント（未指定時は期間データから自動判定） */
  readonly sessionGapMinutes?: number;
  /** 試合UUID -> 試合単位の拡張スタッツ（match_stats） */
  readonly matchStatsByUuid?: ReadonlyMap<string, PlayerExtendedStats>;
}

const WEEKDAY_SPECS: readonly {
  readonly key: string;
  readonly label: string;
  readonly jsDay: number;
}[] = [
  { key: 'mon', label: '月', jsDay: 1 },
  { key: 'tue', label: '火', jsDay: 2 },
  { key: 'wed', label: '水', jsDay: 3 },
  { key: 'thu', label: '木', jsDay: 4 },
  { key: 'fri', label: '金', jsDay: 5 },
  { key: 'sat', label: '土', jsDay: 6 },
  { key: 'sun', label: '日', jsDay: 0 },
];

const TIME_SLOT_SPECS: readonly {
  readonly key: string;
  readonly label: string;
}[] = [
  { key: 'late_night', label: '深夜 (0-5時)' },
  { key: 'morning', label: '朝 (6-11時)' },
  { key: 'afternoon', label: '昼 (12-17時)' },
  { key: 'evening', label: '夜 (18-23時)' },
];

const DAILY_ORDER_MAX_SINGLE = 5;
const DAILY_ORDER_SPECS: readonly {
  readonly key: string;
  readonly label: string;
}[] = [
  { key: '1', label: '1戦目' },
  { key: '2', label: '2戦目' },
  { key: '3', label: '3戦目' },
  { key: '4', label: '4戦目' },
  { key: '5', label: '5戦目' },
  { key: '6+', label: '6戦目+' },
];

const COMPACT_ORDER_MAX_SINGLE = 3;
const COMPACT_ORDER_SPECS: readonly {
  readonly key: string;
  readonly label: string;
}[] = [
  { key: '1', label: '1戦目' },
  { key: '2', label: '2戦目' },
  { key: '3', label: '3戦目' },
  { key: '4+', label: '4戦目+' },
];

/** 1局あたり調整打点効率の経験標準偏差（z検定の標準誤差算出用） */
const NET_EFFICIENCY_ROUND_SD: Readonly<Record<GameType, number>> = {
  pl3: 7600,
  pl4: 4600,
};

/** 1戦あたり順位の理論標準偏差 sqrt((k^2 - 1) / 12) */
const AVG_RANK_MATCH_SD: Readonly<Record<GameType, number>> = {
  pl3: Math.sqrt(8 / 12),
  pl4: Math.sqrt(15 / 12),
};

const Z_THRESHOLD_SIGNIFICANT = 1.96; // p < 0.05 (両側)
const Z_THRESHOLD_TREND = 1.645; // p < 0.10 (両側)

function finalizeSignificance(
  diff: number,
  zScore: number,
  direction: 1 | -1,
  insufficient: boolean,
): SignificanceEvaluation {
  if (insufficient || !Number.isFinite(zScore)) {
    return { diff, zScore: 0, level: 'insufficient', tone: 'neutral' };
  }
  const absZ = Math.abs(zScore);
  const level: SignificanceLevel =
    absZ >= Z_THRESHOLD_SIGNIFICANT
      ? 'significant'
      : absZ >= Z_THRESHOLD_TREND
        ? 'trend'
        : 'noise';
  if (level === 'noise') {
    return { diff, zScore, level, tone: 'neutral' };
  }
  const signed = direction * diff;
  return {
    diff,
    zScore,
    level,
    tone: signed > 0 ? 'good' : signed < 0 ? 'bad' : 'neutral',
  };
}

/**
 * 率系指標（非立直放銃率・和了率・ラス率など）の統計的有意差を 2標本 z 検定で評価する。
 *
 * - mode === 'subset': actual が reference の部分集合のとき、補集合（reference − actual）と比較する。
 * - mode === 'independent': 1戦目 vs 2戦目以降のように互いに独立な 2 群を直接比較する。
 * - 小サンプル誤爆を防ぐため、分母数・試合数（指定時）・二項正規近似の期待度数（n*p, n*(1-p) >= minExpectedCount）をすべて確認する。
 */
export function evaluateRateSignificance(params: {
  readonly actual: number | null;
  readonly actualN: number;
  readonly reference: number | null;
  readonly referenceN: number;
  readonly mode: SignificanceComparisonMode;
  readonly direction: 1 | -1;
  readonly minSampleN?: number;
  readonly actualMatches?: number;
  readonly referenceMatches?: number;
  readonly minMatches?: number;
  readonly minExpectedCount?: number;
}): SignificanceEvaluation | null {
  const {
    actual,
    actualN,
    reference,
    referenceN,
    mode,
    direction,
    minSampleN = 80,
    actualMatches,
    referenceMatches,
    minMatches = 0,
    minExpectedCount = 5,
  } = params;
  if (
    actual === null ||
    reference === null ||
    !Number.isFinite(actual) ||
    !Number.isFinite(reference)
  ) {
    return null;
  }
  const diff = actual - reference;
  if (actualN < minSampleN || referenceN <= 0) {
    return finalizeSignificance(diff, 0, direction, true);
  }

  if (minMatches > 0 && actualMatches !== undefined && referenceMatches !== undefined) {
    const compMatches = mode === 'subset' ? referenceMatches - actualMatches : referenceMatches;
    if (actualMatches < minMatches || compMatches < minMatches) {
      return finalizeSignificance(diff, 0, direction, true);
    }
  }

  let compRate: number;
  let compN: number;
  let pooledRate: number;

  if (mode === 'subset') {
    compN = referenceN - actualN;
    if (compN < minSampleN) {
      return finalizeSignificance(diff, 0, direction, true);
    }
    compRate = Math.max(0, Math.min(1, (reference * referenceN - actual * actualN) / compN));
    pooledRate = Math.max(0, Math.min(1, reference));
  } else {
    compN = referenceN;
    if (compN < minSampleN) {
      return finalizeSignificance(diff, 0, direction, true);
    }
    compRate = Math.max(0, Math.min(1, reference));
    pooledRate = Math.max(
      0,
      Math.min(1, (actual * actualN + compRate * compN) / (actualN + compN)),
    );
  }

  if (minExpectedCount > 0) {
    const minExp = Math.min(
      actualN * pooledRate,
      actualN * (1 - pooledRate),
      compN * pooledRate,
      compN * (1 - pooledRate),
    );
    if (minExp < minExpectedCount) {
      return finalizeSignificance(diff, 0, direction, true);
    }
  }

  const variance = pooledRate * (1 - pooledRate) * (1 / actualN + 1 / compN);
  if (variance <= 0) {
    return finalizeSignificance(diff, 0, direction, false);
  }
  const zScore = (actual - compRate) / Math.sqrt(variance);
  return finalizeSignificance(diff, zScore, direction, false);
}

/**
 * 連続量指標（調整打点効率・平均順位）の統計的有意差を既知の1単位標準偏差を用いた 2標本 z 検定で評価する。
 */
function evaluateMeanSignificance(params: {
  readonly actual: number | null;
  readonly actualN: number;
  readonly reference: number | null;
  readonly referenceN: number;
  readonly mode: SignificanceComparisonMode;
  readonly direction: 1 | -1;
  readonly unitSd: number;
  readonly minSampleN: number;
  readonly actualMatches?: number;
  readonly referenceMatches?: number;
  readonly minMatches?: number;
}): SignificanceEvaluation | null {
  const {
    actual,
    actualN,
    reference,
    referenceN,
    mode,
    direction,
    unitSd,
    minSampleN,
    actualMatches,
    referenceMatches,
    minMatches = 0,
  } = params;
  if (
    actual === null ||
    reference === null ||
    !Number.isFinite(actual) ||
    !Number.isFinite(reference)
  ) {
    return null;
  }
  const diff = actual - reference;
  if (actualN < minSampleN || referenceN <= 0) {
    return finalizeSignificance(diff, 0, direction, true);
  }

  if (minMatches > 0 && actualMatches !== undefined && referenceMatches !== undefined) {
    const compMatches = mode === 'subset' ? referenceMatches - actualMatches : referenceMatches;
    if (actualMatches < minMatches || compMatches < minMatches) {
      return finalizeSignificance(diff, 0, direction, true);
    }
  }

  let compMean: number;
  let compN: number;
  if (mode === 'subset') {
    compN = referenceN - actualN;
    if (compN < minSampleN) {
      return finalizeSignificance(diff, 0, direction, true);
    }
    compMean = (reference * referenceN - actual * actualN) / compN;
  } else {
    compN = referenceN;
    if (compN < minSampleN) {
      return finalizeSignificance(diff, 0, direction, true);
    }
    compMean = reference;
  }

  const se = unitSd * Math.sqrt(1 / actualN + 1 / compN);
  if (se <= 0) {
    return finalizeSignificance(diff, 0, direction, false);
  }
  const zScore = (actual - compMean) / se;
  return finalizeSignificance(diff, zScore, direction, false);
}

export function evaluateEfficiencySignificance(params: {
  readonly gameType: GameType;
  readonly actual: number | null;
  readonly actualRounds: number;
  readonly reference: number | null;
  readonly referenceRounds: number;
  readonly mode: SignificanceComparisonMode;
  readonly minRounds?: number;
  readonly actualMatches?: number;
  readonly referenceMatches?: number;
  readonly minMatches?: number;
}): SignificanceEvaluation | null {
  return evaluateMeanSignificance({
    actual: params.actual,
    actualN: params.actualRounds,
    reference: params.reference,
    referenceN: params.referenceRounds,
    mode: params.mode,
    direction: 1,
    unitSd: NET_EFFICIENCY_ROUND_SD[params.gameType],
    minSampleN: params.minRounds ?? 80,
    actualMatches: params.actualMatches,
    referenceMatches: params.referenceMatches,
    minMatches: params.minMatches ?? 0,
  });
}

export function evaluateAvgRankSignificance(params: {
  readonly gameType: GameType;
  readonly actual: number | null;
  readonly actualMatches: number;
  readonly reference: number | null;
  readonly referenceMatches: number;
  readonly mode: SignificanceComparisonMode;
  readonly minMatches?: number;
}): SignificanceEvaluation | null {
  return evaluateMeanSignificance({
    actual: params.actual,
    actualN: params.actualMatches,
    reference: params.reference,
    referenceN: params.referenceMatches,
    mode: params.mode,
    direction: -1,
    unitSd: AVG_RANK_MATCH_SD[params.gameType],
    minSampleN: params.minMatches ?? 10,
  });
}

interface MutableBucket {
  readonly key: string;
  readonly label: string;
  matchCount: number;
  rankSum: number;
  readonly rankCounts: number[];
  bustCount: number;
  totalGradingScore: number;
  readonly statsList: PlayerExtendedStats[];
}

function createMutableBucket(key: string, label: string, playerCount: number): MutableBucket {
  return {
    key,
    label,
    matchCount: 0,
    rankSum: 0,
    rankCounts: Array.from({ length: playerCount }, () => 0),
    bustCount: 0,
    totalGradingScore: 0,
    statsList: [],
  };
}

function addMatchToBucket(
  bucket: MutableBucket,
  match: MatchRecord,
  playerCount: number,
  matchStats?: PlayerExtendedStats,
): void {
  bucket.matchCount += 1;
  bucket.rankSum += match.rank;
  bucket.totalGradingScore += match.gradingScore;
  if (match.score < 0) {
    bucket.bustCount += 1;
  }
  if (match.rank >= 1 && match.rank <= playerCount) {
    bucket.rankCounts[match.rank - 1] = (bucket.rankCounts[match.rank - 1] ?? 0) + 1;
  }
  if (matchStats && Number.isFinite(matchStats.count) && matchStats.count > 0) {
    bucket.statsList.push(matchStats);
  }
}

function computeBucketNonRiichiDealInRate(
  dealInRate: number | null,
  dealInWhileRiichiRate: number | null,
): number | null {
  if (dealInRate === null || !Number.isFinite(dealInRate)) {
    return null;
  }
  if (dealInRate <= 0) {
    return 0;
  }
  if (dealInWhileRiichiRate === null || !Number.isFinite(dealInWhileRiichiRate)) {
    return dealInRate;
  }
  return Math.max(0, dealInRate * (1 - dealInWhileRiichiRate));
}

function finalizeBucket(bucket: MutableBucket, playerCount: number): ActivityBucket {
  const n = bucket.matchCount;
  if (n === 0) {
    return {
      key: bucket.key,
      label: bucket.label,
      matchCount: 0,
      rankCounts: bucket.rankCounts,
      avgRank: null,
      topRate: null,
      lastRate: null,
      lastAvoidRate: null,
      bustCount: 0,
      bustRate: null,
      totalGradingScore: 0,
      avgGradingScore: null,
      statsMatchCount: 0,
      roundCount: 0,
      nonRiichiDealInRate: null,
      netPointEfficiency: null,
      avgPointEfficiency: null,
      dealInPointLoss: null,
      winRate: null,
      avgWinScore: null,
      avgDealInScore: null,
      riichiRate: null,
      callRate: null,
      callDealInRate: null,
    };
  }
  const topCount = bucket.rankCounts[0] ?? 0;
  const lastCount = bucket.rankCounts[playerCount - 1] ?? 0;
  const statsMatchCount = bucket.statsList.length;
  const ext = statsMatchCount > 0 ? aggregateExtendedStats(bucket.statsList) : null;
  const nonRiichiDealInRate = ext
    ? computeBucketNonRiichiDealInRate(ext.dealInRate, ext.dealInWhileRiichiRate)
    : null;

  return {
    key: bucket.key,
    label: bucket.label,
    matchCount: n,
    rankCounts: bucket.rankCounts,
    avgRank: bucket.rankSum / n,
    topRate: topCount / n,
    lastRate: lastCount / n,
    lastAvoidRate: (n - lastCount) / n,
    bustCount: bucket.bustCount,
    bustRate: bucket.bustCount / n,
    totalGradingScore: bucket.totalGradingScore,
    avgGradingScore: bucket.totalGradingScore / n,
    statsMatchCount,
    roundCount: ext?.roundCount ?? 0,
    nonRiichiDealInRate,
    netPointEfficiency: ext?.netPointEfficiency ?? null,
    avgPointEfficiency: ext?.avgPointEfficiency ?? null,
    dealInPointLoss: ext?.dealInPointLoss ?? null,
    winRate: ext?.winRate ?? null,
    avgWinScore: ext?.avgWinScore ?? null,
    avgDealInScore: ext?.avgDealInScore ?? null,
    riichiRate: ext?.riichiRate ?? null,
    callRate: ext?.callRate ?? null,
    callDealInRate: ext?.callDealInRate ?? null,
  };
}

function getTimeSlotIndex(hour: number): number {
  if (hour < 6) return 0;
  if (hour < 12) return 1;
  if (hour < 18) return 2;
  return 3;
}

function parseDateToUtcDayNumber(dateJst: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateJst);
  if (!match) return null;
  const utcMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.floor(utcMs / (24 * 60 * 60 * 1000));
}

function computeLongestStreakDays(sortedUniqueDates: readonly string[]): number {
  if (sortedUniqueDates.length === 0) return 0;
  let longest = 1;
  let current = 1;
  let prevDayNum = parseDateToUtcDayNumber(sortedUniqueDates[0]!);

  for (let i = 1; i < sortedUniqueDates.length; i += 1) {
    const dayNum = parseDateToUtcDayNumber(sortedUniqueDates[i]!);
    if (dayNum !== null && prevDayNum !== null && dayNum === prevDayNum + 1) {
      current += 1;
      if (current > longest) longest = current;
    } else {
      current = 1;
    }
    prevDayNum = dayNum;
  }
  return longest;
}

function toUnixMs(ts: number): number {
  return ts < 1e12 ? ts * 1000 : ts;
}

function computePercentile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = (sortedAsc.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.min(lo + 1, sortedAsc.length - 1);
  const frac = idx - lo;
  return (sortedAsc[lo] ?? 0) * (1 - frac) + (sortedAsc[hi] ?? 0) * frac;
}

function snapSessionGapMinutes(rawMinutes: number): number {
  let best: number = SESSION_GAP_CANDIDATES[0];
  let bestDiff = Math.abs(best - rawMinutes);
  for (let i = 1; i < SESSION_GAP_CANDIDATES.length; i += 1) {
    const candidate = SESSION_GAP_CANDIDATES[i]!;
    const diff = Math.abs(candidate - rawMinutes);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best;
}

/**
 * 対局一覧（startTime 昇順）の対局間隔分布から、連戦セッション判定の閾値（分）をルールベースで決定する。
 *
 * - 前局終了〜次局開始が 4時間（240分）以内の間隔を対象に 75パーセンタイルを算出し、
 *   [15, 20, 30, 45, 60, 75, 90, 120] 分へスナップする。
 * - 対象サンプルが 10 件未満の場合は既定値（60分）にフォールバックする。
 */
export function estimateSessionGap(
  sortedMatches: readonly MatchRecord[],
): SessionGapResolution {
  const withinWindowGaps: number[] = [];
  let prevEndMs: number | null = null;

  for (const m of sortedMatches) {
    const startMs = toUnixMs(m.startTime);
    const endMs = Math.max(startMs, toUnixMs(m.endTime));
    if (prevEndMs !== null) {
      const gapMin = (startMs - prevEndMs) / (60 * 1000);
      if (gapMin >= 0 && gapMin <= SESSION_GAP_WINDOW_MINUTES) {
        withinWindowGaps.push(gapMin);
      }
    }
    prevEndMs = endMs;
  }

  if (withinWindowGaps.length < SESSION_GAP_MIN_SAMPLES) {
    return {
      minutes: DEFAULT_SESSION_GAP_MINUTES,
      mode: 'fallback',
      sampleCount: withinWindowGaps.length,
    };
  }

  withinWindowGaps.sort((a, b) => a - b);
  const p75 = computePercentile(withinWindowGaps, SESSION_GAP_PERCENTILE);
  return {
    minutes: snapSessionGapMinutes(p75),
    mode: 'auto',
    sampleCount: withinWindowGaps.length,
  };
}

/**
 * 対局一覧（startTime 昇順推奨）から稼働・コンディション分析用の集計を生成する。
 */
export function aggregateActivity(
  gameType: GameType,
  matches: readonly MatchRecord[],
  options: AggregateActivityOptions = {},
): ActivitySummary {
  const { playerCount } = GAME_TYPE_META[gameType];

  const sortedMatches = [...matches].sort(
    (a, b) => a.startTime - b.startTime || a.uuid.localeCompare(b.uuid),
  );

  const gapResolution: SessionGapResolution =
    options.sessionGapMinutes !== undefined && options.sessionGapMinutes > 0
      ? {
          minutes: options.sessionGapMinutes,
          mode: 'manual',
          sampleCount: Math.max(0, sortedMatches.length - 1),
        }
      : estimateSessionGap(sortedMatches);
  const sessionGapMinutes = gapResolution.minutes;
  const sessionGapMs = sessionGapMinutes * 60 * 1000;

  const matchStatsByUuid = options.matchStatsByUuid;
  const overallBucket = createMutableBucket('overall', '全体平均', playerCount);

  const weekdayBuckets = WEEKDAY_SPECS.map((s) =>
    createMutableBucket(s.key, s.label, playerCount),
  );
  // jsDay (0=Sun..6=Sat) -> weekdayBuckets index (0=Mon..6=Sun)
  const weekdayIndexByJsDay = new Map<number, number>(
    WEEKDAY_SPECS.map((s, idx) => [s.jsDay, idx]),
  );

  const hourBuckets = Array.from({ length: 24 }, (_, hour) =>
    createMutableBucket(String(hour).padStart(2, '0'), `${hour}時`, playerCount),
  );

  const timeSlotBuckets = TIME_SLOT_SPECS.map((s) =>
    createMutableBucket(s.key, s.label, playerCount),
  );

  const dailyOrderBuckets = DAILY_ORDER_SPECS.map((s) =>
    createMutableBucket(s.key, s.label, playerCount),
  );

  const compactOrderBuckets = COMPACT_ORDER_SPECS.map((s) =>
    createMutableBucket(s.key, s.label, playerCount),
  );

  const firstMatchBucket = createMutableBucket('first', '1戦目（新規）', playerCount);
  const continuedBucket = createMutableBucket('continued', '2戦目以降（連戦）', playerCount);

  const prevRankBuckets = Array.from({ length: playerCount }, (_, idx) =>
    createMutableBucket(`prev_${idx + 1}`, `${idx + 1}着後`, playerCount),
  );
  const prevRankOccurrences = Array.from({ length: playerCount }, () => 0);

  const sessionPlusBucket = createMutableBucket('plus', '勝ち越し中の続行 (+pt)', playerCount);
  const sessionMinusBucket = createMutableBucket('minus', '負け越し中の続行 (-pt)', playerCount);

  const dailyMatchCounts = new Map<string, number>();
  let prevEndMs: number | null = null;
  let prevRank: number | null = null;
  let sessionOrder = 0;
  let sessionPt = 0;

  for (const m of sortedMatches) {
    const matchStats = matchStatsByUuid?.get(m.uuid);
    addMatchToBucket(overallBucket, m, playerCount, matchStats);

    const jst = getJstDateParts(m.startTime);
    const weekdayIdx = weekdayIndexByJsDay.get(jst.dayOfWeek) ?? 0;
    addMatchToBucket(weekdayBuckets[weekdayIdx]!, m, playerCount, matchStats);

    const hourBucket = hourBuckets[jst.hour];
    if (hourBucket) {
      addMatchToBucket(hourBucket, m, playerCount, matchStats);
    }

    const slotIdx = getTimeSlotIndex(jst.hour);
    addMatchToBucket(timeSlotBuckets[slotIdx]!, m, playerCount, matchStats);

    // 稼働日ごとの対局数カウント
    const dayKey = m.dateJst || jst.dateJst;
    dailyMatchCounts.set(dayKey, (dailyMatchCounts.get(dayKey) ?? 0) + 1);

    // 連続対局数（前局終了から sessionGapMinutes 分以内なら連戦継続、日付跨ぎも継続）
    const startMs = toUnixMs(m.startTime);
    const endMs = Math.max(startMs, toUnixMs(m.endTime));
    const isContinued = prevEndMs !== null && startMs - prevEndMs <= sessionGapMs;

    if (prevRank !== null && prevRank >= 1 && prevRank <= playerCount) {
      prevRankOccurrences[prevRank - 1] = (prevRankOccurrences[prevRank - 1] ?? 0) + 1;
      if (isContinued) {
        addMatchToBucket(prevRankBuckets[prevRank - 1]!, m, playerCount, matchStats);
      }
    }

    if (isContinued) {
      addMatchToBucket(continuedBucket, m, playerCount, matchStats);
      if (sessionPt > 0) {
        addMatchToBucket(sessionPlusBucket, m, playerCount, matchStats);
      } else if (sessionPt < 0) {
        addMatchToBucket(sessionMinusBucket, m, playerCount, matchStats);
      }
      sessionOrder += 1;
      sessionPt += m.gradingScore;
    } else {
      addMatchToBucket(firstMatchBucket, m, playerCount, matchStats);
      sessionOrder = 1;
      sessionPt = m.gradingScore;
    }
    prevEndMs = endMs;
    prevRank = m.rank;

    const orderBucketIdx =
      sessionOrder <= DAILY_ORDER_MAX_SINGLE ? sessionOrder - 1 : DAILY_ORDER_MAX_SINGLE;
    addMatchToBucket(dailyOrderBuckets[orderBucketIdx]!, m, playerCount, matchStats);

    const compactOrderIdx =
      sessionOrder <= COMPACT_ORDER_MAX_SINGLE ? sessionOrder - 1 : COMPACT_ORDER_MAX_SINGLE;
    addMatchToBucket(compactOrderBuckets[compactOrderIdx]!, m, playerCount, matchStats);
  }

  const sortedDates = [...dailyMatchCounts.keys()].sort((a, b) => a.localeCompare(b));
  const activeDays = sortedDates.length;
  let maxMatchesInDay = 0;
  let maxMatchesDate: string | null = null;
  for (const date of sortedDates) {
    const count = dailyMatchCounts.get(date) ?? 0;
    if (count > maxMatchesInDay || (count === maxMatchesInDay && maxMatchesDate !== null && date > maxMatchesDate)) {
      maxMatchesInDay = count;
      maxMatchesDate = date;
    }
  }

  const totalMatches = sortedMatches.length;

  return {
    summary: {
      totalMatches,
      activeDays,
      avgMatchesPerActiveDay: activeDays > 0 ? totalMatches / activeDays : null,
      maxMatchesInDay,
      maxMatchesDate,
      longestStreakDays: computeLongestStreakDays(sortedDates),
    },
    overall: finalizeBucket(overallBucket, playerCount),
    sessionGapMinutes,
    sessionGapMode: gapResolution.mode,
    byWeekday: weekdayBuckets.map((b) => finalizeBucket(b, playerCount)),
    byHour: hourBuckets.map((b) => finalizeBucket(b, playerCount)),
    byTimeSlot: timeSlotBuckets.map((b) => finalizeBucket(b, playerCount)),
    byDailyGameOrder: dailyOrderBuckets.map((b) => finalizeBucket(b, playerCount)),
    bySessionOrderCompact: compactOrderBuckets.map((b) => finalizeBucket(b, playerCount)),
    sessionMental: {
      firstMatch: finalizeBucket(firstMatchBucket, playerCount),
      continued: finalizeBucket(continuedBucket, playerCount),
      byPrevRank: prevRankBuckets.map((b, idx) => {
        const finalized = finalizeBucket(b, playerCount);
        const totalOccurrences = prevRankOccurrences[idx] ?? 0;
        const continuedCount = finalized.matchCount;
        return {
          ...finalized,
          prevRank: idx + 1,
          totalOccurrences,
          continuedCount,
          continueRate: totalOccurrences > 0 ? continuedCount / totalOccurrences : null,
        };
      }),
      bySessionBalance: [
        finalizeBucket(sessionPlusBucket, playerCount),
        finalizeBucket(sessionMinusBucket, playerCount),
      ],
    },
  };
}
