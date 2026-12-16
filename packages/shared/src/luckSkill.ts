import { GAME_TYPE_META, getModeDefinition } from './constants.js';
import type { GameType, ModeId } from './constants.js';
import { aggregateExtendedStats } from './aggregation.js';
import type { BasicStatsSummary, ExtendedStatsSummary } from './aggregation.js';
import type { TrendGranularity } from './api.js';
import type { PlayerExtendedStats } from './schemas.js';

export type AnalysisBaselineMode = 'room' | 'self';

export type LuckSkillBucketMode = 'date' | 'match';

export type AnalysisQuadrant =
  | 'neutral'
  | 'dominant'
  | 'unlucky_strong'
  | 'lucky_weak'
  | 'slump';

export type AnalysisConfidence = 'low' | 'medium' | 'high';

export type ContributionFormat =
  | 'percent'
  | 'decimal2'
  | 'signedInteger'
  | 'integer'
  | 'rank';

export interface MetricContribution {
  readonly id: string;
  readonly axis: 'skill' | 'luck';
  readonly label: string;
  readonly actual: number;
  readonly baseline: number;
  readonly format: ContributionFormat;
  readonly effectSize: number;
  readonly shrinkage: number;
  readonly weight: number;
  readonly contribution: number;
  readonly sampleSize: number;
}

export interface LuckSkillSnapshot {
  readonly matchCount: number;
  readonly roundCount: number;
  readonly skillScore: number;
  readonly luckScore: number;
  readonly quadrant: AnalysisQuadrant;
  readonly confidence: AnalysisConfidence;
  readonly expectedAvgRank: number | null;
  readonly actualAvgRank: number | null;
  readonly rankLuckDelta: number | null;
  readonly nonRiichiDealInRate: number | null;
  readonly netPointEfficiency: number | null;
  readonly skillFactors: readonly MetricContribution[];
  readonly luckFactors: readonly MetricContribution[];
}

export interface LuckSkillTrendPoint {
  readonly bucket: string;
  readonly matchCount: number;
  readonly roundCount: number;
  readonly skillScore: number | null;
  readonly luckScore: number | null;
  readonly avgRank: number | null;
  readonly netPointEfficiency: number | null;
  /** 試合数バケット時の開始戦目（1始まり） */
  readonly startMatchIndex?: number;
  /** 試合数バケット時の終了戦目（1始まり） */
  readonly endMatchIndex?: number;
  /** バケット内の開始日 (YYYY-MM-DD, JST) */
  readonly startDateJst?: string;
  /** バケット内の終了日 (YYYY-MM-DD, JST) */
  readonly endDateJst?: string;
}

export interface LuckSkillResponse {
  readonly gameType: GameType;
  readonly from: string | null;
  readonly to: string | null;
  readonly modeIds: readonly ModeId[];
  readonly baselineMode: AnalysisBaselineMode;
  readonly effectiveBaselineMode: AnalysisBaselineMode;
  readonly baselineMatchCount: number;
  readonly baselineRoundCount: number;
  readonly granularity: TrendGranularity;
  readonly bucketMode: LuckSkillBucketMode;
  readonly matchStep: number | null;
  readonly neutralThreshold: number;
  readonly summary: LuckSkillSnapshot;
  readonly points: readonly LuckSkillTrendPoint[];
}

export interface AnalysisExtendedStats extends ExtendedStatsSummary {
  /** 日次 null を 0 として集約した 痛い親かぶり損失指数（痛い親かぶり率 × 痛い親かぶり平均点数） */
  readonly blownLossIndex: number | null;
}

export const NEUTRAL_SCORE_THRESHOLD = 15;

export interface LuckSkillBaseline {
  readonly avgRank: number;
  readonly winRate: number;
  readonly dealInRate: number;
  readonly nonRiichiDealInRate: number;
  readonly callDealInRate: number;
  readonly avgDealInScore: number;
  readonly riichiGoodShape2Rate: number;
  readonly firstRiichiRate: number;
  readonly drawTenpaiRate: number;
  readonly callWinRate: number;
  readonly netPointEfficiency: number;
  readonly avgStartingShanten: number;
  readonly uraDoraRate: number;
  readonly ippatsuRate: number;
  readonly riichiNonInstantDealInRate: number;
  readonly chasedRiichiRate: number;
  readonly riichiWinRate: number;
  readonly blownLossIndex: number;
}

export type ModeWeightInput =
  | ReadonlyMap<ModeId, number>
  | Readonly<Partial<Record<ModeId, number>>>;

/**
 * 雀魂牌譜屋（Amae-Koromo）公式 global_histogram（全サーバー統計）の段位別データから、
 * 1局収支 = 0（平均順位 2.50 / 2.00 の損益分岐プレイヤー相当）を線形補間して算出した
 * 12モード別（四麻・三麻 × 金/玉/王座 × 東風/半荘）の卓標準ベンチマーク。
 *
 * - 母数の極小な王東（15 / 25）は王南基準に玉東−玉南の東風半荘差を加味して平滑化
 * - avgStartingShanten: 親子固定比率（四麻 1:3 / 三麻 1:2）で正規化した配牌向聴数（四麻 3.481〜3.482 / 三麻 3.277〜3.278）
 * - blownLossIndex: 親番局あたりの痛い親かぶり損失指数（被炸率 × 平均被炸点数）
 * - 参照時点: 2026-12 Amae-Koromo global_histogram（ユーザー個人データは一切不使用）
 */
const MODE_BENCHMARKS: Readonly<Record<ModeId, LuckSkillBaseline>> = {
  // 四麻・金の間・東風
  8: {
    avgRank: 2.5,
    winRate: 0.2284,
    dealInRate: 0.1588,
    nonRiichiDealInRate: 0.1317,
    callDealInRate: 0.1638,
    avgDealInScore: 5858,
    riichiGoodShape2Rate: 0.4163,
    firstRiichiRate: 0.7916,
    drawTenpaiRate: 0.5242,
    callWinRate: 0.2956,
    netPointEfficiency: 580,
    avgStartingShanten: 3.482,
    uraDoraRate: 0.3284,
    ippatsuRate: 0.2217,
    riichiNonInstantDealInRate: 0.0974,
    chasedRiichiRate: 0.2117,
    riichiWinRate: 0.5276,
    blownLossIndex: 1067,
  },
  // 四麻・金の間・半荘
  9: {
    avgRank: 2.5,
    winRate: 0.225,
    dealInRate: 0.1506,
    nonRiichiDealInRate: 0.1236,
    callDealInRate: 0.1564,
    avgDealInScore: 5839,
    riichiGoodShape2Rate: 0.4435,
    firstRiichiRate: 0.7951,
    drawTenpaiRate: 0.4993,
    callWinRate: 0.3036,
    netPointEfficiency: 616,
    avgStartingShanten: 3.481,
    uraDoraRate: 0.3246,
    ippatsuRate: 0.2145,
    riichiNonInstantDealInRate: 0.0988,
    chasedRiichiRate: 0.2096,
    riichiWinRate: 0.5203,
    blownLossIndex: 1094,
  },
  // 四麻・玉の間・東風
  11: {
    avgRank: 2.5,
    winRate: 0.2218,
    dealInRate: 0.1442,
    nonRiichiDealInRate: 0.1175,
    callDealInRate: 0.1512,
    avgDealInScore: 5535,
    riichiGoodShape2Rate: 0.4691,
    firstRiichiRate: 0.8053,
    drawTenpaiRate: 0.486,
    callWinRate: 0.3038,
    netPointEfficiency: 625,
    avgStartingShanten: 3.481,
    uraDoraRate: 0.3228,
    ippatsuRate: 0.2085,
    riichiNonInstantDealInRate: 0.1041,
    chasedRiichiRate: 0.1957,
    riichiWinRate: 0.5065,
    blownLossIndex: 1017,
  },
  // 四麻・玉の間・半荘
  12: {
    avgRank: 2.5,
    winRate: 0.2171,
    dealInRate: 0.1367,
    nonRiichiDealInRate: 0.11,
    callDealInRate: 0.1448,
    avgDealInScore: 5590,
    riichiGoodShape2Rate: 0.4813,
    firstRiichiRate: 0.8037,
    drawTenpaiRate: 0.4625,
    callWinRate: 0.3053,
    netPointEfficiency: 662,
    avgStartingShanten: 3.481,
    uraDoraRate: 0.3196,
    ippatsuRate: 0.2004,
    riichiNonInstantDealInRate: 0.1035,
    chasedRiichiRate: 0.1985,
    riichiWinRate: 0.4998,
    blownLossIndex: 1057,
  },
  // 四麻・王座の間・東風（母数小のため王南＋玉東/玉南差で平滑化）
  15: {
    avgRank: 2.5,
    winRate: 0.2189,
    dealInRate: 0.134,
    nonRiichiDealInRate: 0.1061,
    callDealInRate: 0.1412,
    avgDealInScore: 5373,
    riichiGoodShape2Rate: 0.4852,
    firstRiichiRate: 0.8075,
    drawTenpaiRate: 0.475,
    callWinRate: 0.2953,
    netPointEfficiency: 656,
    avgStartingShanten: 3.481,
    uraDoraRate: 0.3209,
    ippatsuRate: 0.2025,
    riichiNonInstantDealInRate: 0.1119,
    chasedRiichiRate: 0.1983,
    riichiWinRate: 0.4894,
    blownLossIndex: 990,
  },
  // 四麻・王座の間・半荘
  16: {
    avgRank: 2.5,
    winRate: 0.2142,
    dealInRate: 0.1266,
    nonRiichiDealInRate: 0.0986,
    callDealInRate: 0.1347,
    avgDealInScore: 5427,
    riichiGoodShape2Rate: 0.4973,
    firstRiichiRate: 0.8058,
    drawTenpaiRate: 0.4514,
    callWinRate: 0.2968,
    netPointEfficiency: 694,
    avgStartingShanten: 3.481,
    uraDoraRate: 0.3177,
    ippatsuRate: 0.1943,
    riichiNonInstantDealInRate: 0.1113,
    chasedRiichiRate: 0.2011,
    riichiWinRate: 0.4827,
    blownLossIndex: 1030,
  },
  // 三麻・金の間・東風
  21: {
    avgRank: 2.0,
    winRate: 0.3035,
    dealInRate: 0.1848,
    nonRiichiDealInRate: 0.1419,
    callDealInRate: 0.1916,
    avgDealInScore: 10039,
    riichiGoodShape2Rate: 0.4021,
    firstRiichiRate: 0.7899,
    drawTenpaiRate: 0.6032,
    callWinRate: 0.3598,
    netPointEfficiency: 1094,
    avgStartingShanten: 3.278,
    uraDoraRate: 0.413,
    ippatsuRate: 0.2199,
    riichiNonInstantDealInRate: 0.1086,
    chasedRiichiRate: 0.2135,
    riichiWinRate: 0.5587,
    blownLossIndex: 1596,
  },
  // 三麻・金の間・半荘
  22: {
    avgRank: 2.0,
    winRate: 0.3001,
    dealInRate: 0.1751,
    nonRiichiDealInRate: 0.1332,
    callDealInRate: 0.1814,
    avgDealInScore: 9846,
    riichiGoodShape2Rate: 0.4392,
    firstRiichiRate: 0.7993,
    drawTenpaiRate: 0.5788,
    callWinRate: 0.3722,
    netPointEfficiency: 1134,
    avgStartingShanten: 3.278,
    uraDoraRate: 0.409,
    ippatsuRate: 0.2153,
    riichiNonInstantDealInRate: 0.1096,
    chasedRiichiRate: 0.2092,
    riichiWinRate: 0.5546,
    blownLossIndex: 1581,
  },
  // 三麻・玉の間・東風
  23: {
    avgRank: 2.0,
    winRate: 0.2993,
    dealInRate: 0.1712,
    nonRiichiDealInRate: 0.1295,
    callDealInRate: 0.1783,
    avgDealInScore: 9526,
    riichiGoodShape2Rate: 0.4595,
    firstRiichiRate: 0.798,
    drawTenpaiRate: 0.5668,
    callWinRate: 0.3779,
    netPointEfficiency: 1133,
    avgStartingShanten: 3.278,
    uraDoraRate: 0.4088,
    ippatsuRate: 0.2157,
    riichiNonInstantDealInRate: 0.1127,
    chasedRiichiRate: 0.2058,
    riichiWinRate: 0.5496,
    blownLossIndex: 1497,
  },
  // 三麻・玉の間・半荘
  24: {
    avgRank: 2.0,
    winRate: 0.2941,
    dealInRate: 0.1621,
    nonRiichiDealInRate: 0.1217,
    callDealInRate: 0.169,
    avgDealInScore: 9351,
    riichiGoodShape2Rate: 0.4784,
    firstRiichiRate: 0.8062,
    drawTenpaiRate: 0.5413,
    callWinRate: 0.3837,
    netPointEfficiency: 1166,
    avgStartingShanten: 3.278,
    uraDoraRate: 0.4058,
    ippatsuRate: 0.2094,
    riichiNonInstantDealInRate: 0.1119,
    chasedRiichiRate: 0.2002,
    riichiWinRate: 0.5441,
    blownLossIndex: 1476,
  },
  // 三麻・王座の間・東風（母数小のため王南＋玉東/玉南差で平滑化）
  25: {
    avgRank: 2.0,
    winRate: 0.291,
    dealInRate: 0.1552,
    nonRiichiDealInRate: 0.115,
    callDealInRate: 0.164,
    avgDealInScore: 9011,
    riichiGoodShape2Rate: 0.4866,
    firstRiichiRate: 0.8014,
    drawTenpaiRate: 0.5187,
    callWinRate: 0.3866,
    netPointEfficiency: 1160,
    avgStartingShanten: 3.277,
    uraDoraRate: 0.4067,
    ippatsuRate: 0.2111,
    riichiNonInstantDealInRate: 0.1147,
    chasedRiichiRate: 0.1961,
    riichiWinRate: 0.5363,
    blownLossIndex: 1366,
  },
  // 三麻・王座の間・半荘
  26: {
    avgRank: 2.0,
    winRate: 0.2857,
    dealInRate: 0.1461,
    nonRiichiDealInRate: 0.1072,
    callDealInRate: 0.1547,
    avgDealInScore: 8837,
    riichiGoodShape2Rate: 0.5056,
    firstRiichiRate: 0.8096,
    drawTenpaiRate: 0.4932,
    callWinRate: 0.3925,
    netPointEfficiency: 1193,
    avgStartingShanten: 3.277,
    uraDoraRate: 0.4038,
    ippatsuRate: 0.2049,
    riichiNonInstantDealInRate: 0.1139,
    chasedRiichiRate: 0.1904,
    riichiWinRate: 0.5308,
    blownLossIndex: 1345,
  },
};

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

interface Acc {
  sum: number;
  weight: number;
}

function accNew(): Acc {
  return { sum: 0, weight: 0 };
}

function accAdd(acc: Acc, value: number | null | undefined, weight: number): void {
  if (!isFiniteNum(value) || !Number.isFinite(weight) || weight <= 0) return;
  acc.sum += value * weight;
  acc.weight += weight;
}

function accFinalize(acc: Acc): number | null {
  return acc.weight > 0 ? acc.sum / acc.weight : null;
}

/**
 * 運・実力分析用の拡張スタッツ集約。
 * 率系指標の日次 null=0 集約は共通の aggregateExtendedStats に統一されており、
 * ここでは運・実力分析専用の blownLossIndex（痛い親かぶり率 × 痛い親かぶり平均点数）を追加算出する。
 */
export function aggregateExtendedStatsForAnalysis(
  statsList: readonly PlayerExtendedStats[],
): AnalysisExtendedStats {
  const base = aggregateExtendedStats(statsList);
  if (base.roundCount === 0) {
    return { ...base, blownLossIndex: null };
  }

  const blownLossIndex = accNew();

  for (const s of statsList) {
    const c = isFiniteNum(s.count) && s.count > 0 ? s.count : 0;
    if (c === 0) continue;

    const br = isFiniteNum(s['被炸率']) ? s['被炸率'] : 0;
    const bs = isFiniteNum(s['平均被炸点数']) ? s['平均被炸点数'] : 0;
    accAdd(blownLossIndex, br * bs, c);
  }

  return {
    ...base,
    blownLossIndex: accFinalize(blownLossIndex),
  };
}

export function computeNonRiichiDealInRate(ext: ExtendedStatsSummary): number | null {
  if (!isFiniteNum(ext.dealInRate) || !isFiniteNum(ext.dealInWhileRiichiRate)) {
    return null;
  }
  return Math.max(0, ext.dealInRate * (1 - ext.dealInWhileRiichiRate));
}

export function computeBlownLossIndex(
  ext: ExtendedStatsSummary | AnalysisExtendedStats,
): number | null {
  if ('blownLossIndex' in ext && isFiniteNum(ext.blownLossIndex)) {
    return ext.blownLossIndex;
  }
  if (!isFiniteNum(ext.blownRate) || !isFiniteNum(ext.avgBlownScore)) {
    return null;
  }
  return ext.blownRate * ext.avgBlownScore;
}

/**
 * 連荘による親番比率の偏りを除去した配牌向聴数を算出する。
 * 親（14枚）と子（13枚）の向聴数が両方ある場合は固定席比（四麻 1:3 / 三麻 1:2）で合成し、
 * 片方が欠損している短期区間のみ生の平均配牌向聴数へフォールバックする。
 */
export function computeNormalizedStartingShanten(
  gameType: GameType,
  ext: ExtendedStatsSummary | AnalysisExtendedStats,
): number | null {
  if (
    isFiniteNum(ext.avgStartingShantenDealer) &&
    isFiniteNum(ext.avgStartingShantenNonDealer)
  ) {
    const dealerWeight = 1 / GAME_TYPE_META[gameType].playerCount;
    return (
      dealerWeight * ext.avgStartingShantenDealer +
      (1 - dealerWeight) * ext.avgStartingShantenNonDealer
    );
  }
  return isFiniteNum(ext.avgStartingShanten) ? ext.avgStartingShanten : null;
}

function isModeWeightMap(weights: ModeWeightInput): weights is ReadonlyMap<ModeId, number> {
  return typeof (weights as ReadonlyMap<ModeId, number>).get === 'function';
}

function readModeWeight(weights: ModeWeightInput | undefined, id: ModeId): number {
  if (!weights) return 0;
  const raw = isModeWeightMap(weights) ? weights.get(id) : weights[id];
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function buildRoomBaseline(
  gameType: GameType,
  modeIds: readonly ModeId[],
  modeWeights?: ModeWeightInput,
): LuckSkillBaseline {
  const validModes: ModeId[] = [];
  const seen = new Set<ModeId>();
  for (const id of modeIds) {
    if (seen.has(id)) continue;
    const def = getModeDefinition(id);
    if (def && def.gameType === gameType) {
      seen.add(id);
      validModes.push(id);
    }
  }
  const activeModes: readonly ModeId[] =
    validModes.length > 0 ? validModes : [gameType === 'pl3' ? 24 : 12];

  const entries = activeModes.map((id) => ({
    benchmark: MODE_BENCHMARKS[id],
    weight: readModeWeight(modeWeights, id),
  }));
  const totalWeight = entries.reduce((sum, e) => sum + e.weight, 0);
  const useWeights = totalWeight > 0;
  const denom = useWeights ? totalWeight : entries.length;

  const avg = (key: keyof LuckSkillBaseline): number =>
    entries.reduce((sum, e) => sum + e.benchmark[key] * (useWeights ? e.weight : 1), 0) / denom;

  return {
    avgRank: avg('avgRank'),
    winRate: avg('winRate'),
    dealInRate: avg('dealInRate'),
    nonRiichiDealInRate: avg('nonRiichiDealInRate'),
    callDealInRate: avg('callDealInRate'),
    avgDealInScore: avg('avgDealInScore'),
    riichiGoodShape2Rate: avg('riichiGoodShape2Rate'),
    firstRiichiRate: avg('firstRiichiRate'),
    drawTenpaiRate: avg('drawTenpaiRate'),
    callWinRate: avg('callWinRate'),
    netPointEfficiency: avg('netPointEfficiency'),
    avgStartingShanten: avg('avgStartingShanten'),
    uraDoraRate: avg('uraDoraRate'),
    ippatsuRate: avg('ippatsuRate'),
    riichiNonInstantDealInRate: avg('riichiNonInstantDealInRate'),
    chasedRiichiRate: avg('chasedRiichiRate'),
    riichiWinRate: avg('riichiWinRate'),
    blownLossIndex: avg('blownLossIndex'),
  };
}

export function buildSelfBaseline(
  gameType: GameType,
  modeIds: readonly ModeId[],
  basic: BasicStatsSummary,
  ext: ExtendedStatsSummary | AnalysisExtendedStats,
  modeWeights?: ModeWeightInput,
): LuckSkillBaseline {
  const fallback = buildRoomBaseline(gameType, modeIds, modeWeights);
  const nonRiichi = computeNonRiichiDealInRate(ext);
  const blownLoss = computeBlownLossIndex(ext);
  const normalizedShanten = computeNormalizedStartingShanten(gameType, ext);

  return {
    avgRank: isFiniteNum(basic.avgRank) ? basic.avgRank : fallback.avgRank,
    winRate: isFiniteNum(ext.winRate) ? ext.winRate : fallback.winRate,
    dealInRate: isFiniteNum(ext.dealInRate) ? ext.dealInRate : fallback.dealInRate,
    nonRiichiDealInRate: isFiniteNum(nonRiichi) ? nonRiichi : fallback.nonRiichiDealInRate,
    callDealInRate: isFiniteNum(ext.callDealInRate) ? ext.callDealInRate : fallback.callDealInRate,
    avgDealInScore: isFiniteNum(ext.avgDealInScore) ? ext.avgDealInScore : fallback.avgDealInScore,
    riichiGoodShape2Rate: isFiniteNum(ext.riichiGoodShape2Rate)
      ? ext.riichiGoodShape2Rate
      : fallback.riichiGoodShape2Rate,
    firstRiichiRate: isFiniteNum(ext.firstRiichiRate)
      ? ext.firstRiichiRate
      : fallback.firstRiichiRate,
    drawTenpaiRate: isFiniteNum(ext.drawTenpaiRate) ? ext.drawTenpaiRate : fallback.drawTenpaiRate,
    callWinRate: isFiniteNum(ext.callWinRate) ? ext.callWinRate : fallback.callWinRate,
    netPointEfficiency: isFiniteNum(ext.netPointEfficiency)
      ? ext.netPointEfficiency
      : fallback.netPointEfficiency,
    avgStartingShanten: isFiniteNum(normalizedShanten)
      ? normalizedShanten
      : fallback.avgStartingShanten,
    uraDoraRate: isFiniteNum(ext.uraDoraRate) ? ext.uraDoraRate : fallback.uraDoraRate,
    ippatsuRate: isFiniteNum(ext.ippatsuRate) ? ext.ippatsuRate : fallback.ippatsuRate,
    riichiNonInstantDealInRate: isFiniteNum(ext.riichiNonInstantDealInRate)
      ? ext.riichiNonInstantDealInRate
      : fallback.riichiNonInstantDealInRate,
    chasedRiichiRate: isFiniteNum(ext.chasedRiichiRate)
      ? ext.chasedRiichiRate
      : fallback.chasedRiichiRate,
    riichiWinRate: isFiniteNum(ext.riichiWinRate) ? ext.riichiWinRate : fallback.riichiWinRate,
    blownLossIndex: isFiniteNum(blownLoss) ? blownLoss : fallback.blownLossIndex,
  };
}

interface RawFactor {
  readonly id: string;
  readonly axis: 'skill' | 'luck';
  readonly label: string;
  readonly actual: number;
  readonly baseline: number;
  readonly format: ContributionFormat;
  readonly direction: 1 | -1;
  readonly unitScale: number;
  readonly weight: number;
  readonly sampleSize: number;
  readonly priorN: number;
}

function evaluateAxis(factors: readonly RawFactor[]): {
  score: number;
  contributions: MetricContribution[];
} {
  if (factors.length === 0) {
    return { score: 0, contributions: [] };
  }

  let weightedSum = 0;
  let weightSum = 0;

  const intermediate = factors.map((f) => {
    const effectSize = (f.direction * (f.actual - f.baseline)) / f.unitScale;
    const shrinkage = f.sampleSize > 0 ? f.sampleSize / (f.sampleSize + f.priorN) : 0;
    const shrunkEffect = effectSize * shrinkage;
    weightedSum += shrunkEffect * f.weight;
    weightSum += f.weight;
    return { f, effectSize, shrinkage, shrunkEffect };
  });

  if (weightSum <= 0) {
    return { score: 0, contributions: [] };
  }

  const rawAxisAvg = weightedSum / weightSum;
  const axisScore = Math.round(Math.tanh(rawAxisAvg * 0.65) * 1000) / 10;

  const scaleFactor =
    Math.abs(rawAxisAvg) > 1e-6 ? axisScore / rawAxisAvg : 65;

  const contributions: MetricContribution[] = intermediate
    .map(({ f, effectSize, shrinkage, shrunkEffect }) => ({
      id: f.id,
      axis: f.axis,
      label: f.label,
      actual: f.actual,
      baseline: f.baseline,
      format: f.format,
      effectSize: Math.round(effectSize * 100) / 100,
      shrinkage: Math.round(shrinkage * 100) / 100,
      weight: f.weight,
      contribution: Math.round(((shrunkEffect * f.weight) / weightSum) * scaleFactor * 10) / 10,
      sampleSize: Math.round(f.sampleSize),
    }))
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  return { score: axisScore, contributions };
}

export function classifyQuadrant(
  skillScore: number,
  luckScore: number,
  threshold: number = NEUTRAL_SCORE_THRESHOLD,
): AnalysisQuadrant {
  if (Math.abs(skillScore) <= threshold && Math.abs(luckScore) <= threshold) {
    return 'neutral';
  }
  if (skillScore >= 0 && luckScore >= 0) return 'dominant';
  if (skillScore >= 0 && luckScore < 0) return 'unlucky_strong';
  if (skillScore < 0 && luckScore >= 0) return 'lucky_weak';
  return 'slump';
}

export function classifyConfidence(
  matchCount: number,
  roundCount: number,
): AnalysisConfidence {
  if (matchCount >= 50 || roundCount >= 400) return 'high';
  if (matchCount >= 20 || roundCount >= 160) return 'medium';
  return 'low';
}

export function computeLuckSkillSnapshot(
  gameType: GameType,
  basic: BasicStatsSummary,
  ext: ExtendedStatsSummary | AnalysisExtendedStats,
  baseline: LuckSkillBaseline,
): LuckSkillSnapshot {
  const isPl3 = gameType === 'pl3';
  const playerCount = GAME_TYPE_META[gameType].playerCount;
  const roundCount = ext.roundCount;
  const matchCount = basic.matchCount;

  const estRiichis = isFiniteNum(ext.riichiRate) ? roundCount * ext.riichiRate : 0;
  const estRiichiWins =
    ext.riichiWinCount > 0
      ? ext.riichiWinCount
      : isFiniteNum(ext.riichiWinRate)
        ? estRiichis * ext.riichiWinRate
        : 0;
  const estCalls = isFiniteNum(ext.callRate) ? roundCount * ext.callRate : 0;
  const estDealIns = isFiniteNum(ext.dealInRate) ? roundCount * ext.dealInRate : 0;
  const estDealerRounds = roundCount / playerCount;

  const nonRiichiDealInRate = computeNonRiichiDealInRate(ext);
  const blownLossIndex = computeBlownLossIndex(ext);
  const normalizedStartingShanten = computeNormalizedStartingShanten(gameType, ext);

  // 順位運（1戦あたりの実局数に応じて東風・半荘の傾きを動的スケーリングして期待平均順位を算出）
  const defaultRoundsPerMatch = isPl3 ? 8.5 : 10.2;
  const roundsPerMatch =
    matchCount > 0 && roundCount > 0
      ? Math.max(3, Math.min(14, roundCount / matchCount))
      : defaultRoundsPerMatch;
  const scorePerRank = isPl3 ? 25000 : 14000;
  const rankSlope = scorePerRank / roundsPerMatch;
  let expectedAvgRank: number | null = null;
  let rankLuckDelta: number | null = null;
  if (isFiniteNum(ext.netPointEfficiency) && isFiniteNum(basic.avgRank)) {
    const rawExpected =
      baseline.avgRank - (ext.netPointEfficiency - baseline.netPointEfficiency) / rankSlope;
    expectedAvgRank = Math.max(1, Math.min(playerCount, rawExpected));
    rankLuckDelta = expectedAvgRank - basic.avgRank;
  }

  const skillRaw: RawFactor[] = [];
  const luckRaw: RawFactor[] = [];

  // ==================== 実力・内容スコア（運側からの逆減算なし） ====================
  // ※流局時聴牌率は全サーバー統計で強者ほど低い（ベタオリ徹底で下がる）傾向のため実力軸から除外。
  if (isFiniteNum(nonRiichiDealInRate)) {
    skillRaw.push({
      id: 'nonRiichiDealInRate',
      axis: 'skill',
      label: '非立直放銃率',
      actual: nonRiichiDealInRate,
      baseline: baseline.nonRiichiDealInRate,
      format: 'percent',
      direction: -1,
      unitScale: 0.025,
      weight: 2.2,
      sampleSize: roundCount,
      priorN: 120,
    });
  }

  if (isFiniteNum(ext.netPointEfficiency)) {
    skillRaw.push({
      id: 'netPointEfficiency',
      axis: 'skill',
      label: '調整打点効率',
      actual: ext.netPointEfficiency,
      baseline: baseline.netPointEfficiency,
      format: 'signedInteger',
      direction: 1,
      unitScale: isPl3 ? 500 : 280,
      weight: 1.8,
      sampleSize: roundCount,
      priorN: 220,
    });
  }

  if (isFiniteNum(ext.riichiGoodShape2Rate) && estRiichis > 0) {
    skillRaw.push({
      id: 'riichiGoodShape2Rate',
      axis: 'skill',
      label: '立直良形率（純良形）',
      actual: ext.riichiGoodShape2Rate,
      baseline: baseline.riichiGoodShape2Rate,
      format: 'percent',
      direction: 1,
      unitScale: 0.075,
      weight: 1.4,
      sampleSize: estRiichis,
      priorN: 30,
    });
  }

  if (isFiniteNum(ext.firstRiichiRate) && estRiichis > 0) {
    skillRaw.push({
      id: 'firstRiichiRate',
      axis: 'skill',
      label: '先制立直率',
      actual: ext.firstRiichiRate,
      baseline: baseline.firstRiichiRate,
      format: 'percent',
      direction: 1,
      unitScale: 0.075,
      weight: 1.0,
      sampleSize: estRiichis,
      priorN: 30,
    });
  }

  if (isFiniteNum(ext.callDealInRate) && estCalls > 0) {
    skillRaw.push({
      id: 'callDealInRate',
      axis: 'skill',
      label: '副露後放銃率',
      actual: ext.callDealInRate,
      baseline: baseline.callDealInRate,
      format: 'percent',
      direction: -1,
      unitScale: 0.04,
      weight: 1.2,
      sampleSize: estCalls,
      priorN: 45,
    });
  }

  if (isFiniteNum(ext.callWinRate) && estCalls > 0) {
    skillRaw.push({
      id: 'callWinRate',
      axis: 'skill',
      label: '副露後和了率',
      actual: ext.callWinRate,
      baseline: baseline.callWinRate,
      format: 'percent',
      direction: 1,
      unitScale: 0.06,
      weight: 1.0,
      sampleSize: estCalls,
      priorN: 45,
    });
  }

  if (isFiniteNum(ext.avgDealInScore) && estDealIns > 0) {
    skillRaw.push({
      id: 'avgDealInScore',
      axis: 'skill',
      label: '平均放銃点',
      actual: ext.avgDealInScore,
      baseline: baseline.avgDealInScore,
      format: 'integer',
      direction: -1,
      unitScale: isPl3 ? 1200 : 750,
      weight: 0.8,
      sampleSize: estDealIns,
      priorN: 25,
    });
  }

  // ==================== 運・展開スコア（実力側との独立性を確保） ====================
  if (isFiniteNum(rankLuckDelta) && isFiniteNum(basic.avgRank) && isFiniteNum(expectedAvgRank)) {
    luckRaw.push({
      id: 'rankLuck',
      axis: 'luck',
      label: '順位運（期待順位との差）',
      actual: basic.avgRank,
      baseline: expectedAvgRank,
      format: 'rank',
      direction: -1,
      unitScale: isPl3 ? 0.14 : 0.18,
      weight: 1.4,
      sampleSize: matchCount,
      priorN: 22,
    });
  }

  if (isFiniteNum(normalizedStartingShanten)) {
    luckRaw.push({
      id: 'avgStartingShanten',
      axis: 'luck',
      label: '配牌向聴数（親子補正）',
      actual: normalizedStartingShanten,
      baseline: baseline.avgStartingShanten,
      format: 'decimal2',
      direction: -1,
      unitScale: 0.1,
      weight: 1.5,
      sampleSize: roundCount,
      priorN: 100,
    });
  }

  if (isFiniteNum(blownLossIndex)) {
    luckRaw.push({
      id: 'blownLossIndex',
      axis: 'luck',
      label: '痛い親かぶり損失（親かぶり率×点数）',
      actual: blownLossIndex,
      baseline: baseline.blownLossIndex,
      format: 'integer',
      direction: -1,
      unitScale: isPl3 ? 700 : 400,
      weight: 1.5,
      sampleSize: estDealerRounds,
      priorN: isPl3 ? 40 : 30,
    });
  }

  if (isFiniteNum(ext.uraDoraRate) && estRiichiWins > 0) {
    luckRaw.push({
      id: 'uraDoraRate',
      axis: 'luck',
      label: '裏ドラ率',
      actual: ext.uraDoraRate,
      baseline: baseline.uraDoraRate,
      format: 'percent',
      direction: 1,
      unitScale: 0.08,
      weight: 1.5,
      sampleSize: estRiichiWins,
      priorN: 22,
    });
  }

  if (isFiniteNum(ext.ippatsuRate) && estRiichiWins > 0) {
    luckRaw.push({
      id: 'ippatsuRate',
      axis: 'luck',
      label: '一発率',
      actual: ext.ippatsuRate,
      baseline: baseline.ippatsuRate,
      format: 'percent',
      direction: 1,
      unitScale: 0.07,
      weight: 1.2,
      sampleSize: estRiichiWins,
      priorN: 22,
    });
  }

  if (isFiniteNum(ext.riichiWinRate) && estRiichis > 0) {
    luckRaw.push({
      id: 'riichiWinRate',
      axis: 'luck',
      label: '立直和了率（めくり合い）',
      actual: ext.riichiWinRate,
      baseline: baseline.riichiWinRate,
      format: 'percent',
      direction: 1,
      unitScale: 0.08,
      weight: 0.9,
      sampleSize: estRiichis,
      priorN: 30,
    });
  }

  if (isFiniteNum(ext.riichiNonInstantDealInRate) && estRiichis > 0) {
    luckRaw.push({
      id: 'riichiNonInstantDealInRate',
      axis: 'luck',
      label: '立直放銃率（宣言牌除く）',
      actual: ext.riichiNonInstantDealInRate,
      baseline: baseline.riichiNonInstantDealInRate,
      format: 'percent',
      direction: -1,
      unitScale: 0.045,
      weight: 1.3,
      sampleSize: estRiichis,
      priorN: 35,
    });
  }

  if (isFiniteNum(ext.chasedRiichiRate) && estRiichis > 0) {
    luckRaw.push({
      id: 'chasedRiichiRate',
      axis: 'luck',
      label: '追っかけられ率',
      actual: ext.chasedRiichiRate,
      baseline: baseline.chasedRiichiRate,
      format: 'percent',
      direction: -1,
      unitScale: 0.06,
      weight: 0.9,
      sampleSize: estRiichis,
      priorN: 35,
    });
  }

  const skillResult = evaluateAxis(skillRaw);
  const luckResult = evaluateAxis(luckRaw);

  return {
    matchCount,
    roundCount,
    skillScore: skillResult.score,
    luckScore: luckResult.score,
    quadrant: classifyQuadrant(skillResult.score, luckResult.score),
    confidence: classifyConfidence(matchCount, roundCount),
    expectedAvgRank,
    actualAvgRank: basic.avgRank,
    rankLuckDelta,
    nonRiichiDealInRate,
    netPointEfficiency: ext.netPointEfficiency,
    skillFactors: skillResult.contributions,
    luckFactors: luckResult.contributions,
  };
}
