import { GAME_TYPE_META, getModeDefinition } from './constants.js';
import type { GameType, ModeId, RoomTier } from './constants.js';
import { aggregateExtendedStats } from './aggregation.js';
import type { BasicStatsSummary, ExtendedStatsSummary } from './aggregation.js';
import type { TrendGranularity } from './api.js';
import type { PlayerExtendedStats } from './schemas.js';

export type AnalysisBaselineMode = 'room' | 'self';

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

/**
 * 雀魂牌譜屋（Amae-Koromo）の実定義・日次 null=0 集約と整合させた卓標準ベンチマーク。
 * - netPointEfficiency: 調整打点効率（他家ツモられ・供託を含まないため平均順位2.00/2.50でも正値）
 * - avgStartingShanten: 北抜き前の生配牌向聴数（三麻 ~3.26 / 四麻 ~3.37）
 * - riichiGoodShape2Rate: 立直良形率（両面以上の良形待ち基準）
 * - firstRiichiRate: 全立直に占める先制立直の割合（三麻 ~80% / 四麻 ~77%）
 * - blownLossIndex: 日次 null=0 集約した 痛い親かぶり率 × 痛い親かぶり平均点数
 */
const ROOM_BENCHMARKS: Readonly<Record<GameType, Readonly<Record<RoomTier, LuckSkillBaseline>>>> = {
  pl4: {
    gold: {
      avgRank: 2.5,
      winRate: 0.22,
      dealInRate: 0.14,
      nonRiichiDealInRate: 0.11,
      callDealInRate: 0.145,
      avgDealInScore: 5350,
      riichiGoodShape2Rate: 0.44,
      firstRiichiRate: 0.75,
      drawTenpaiRate: 0.44,
      callWinRate: 0.285,
      netPointEfficiency: 720,
      avgStartingShanten: 3.37,
      uraDoraRate: 0.31,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.115,
      chasedRiichiRate: 0.195,
      riichiWinRate: 0.515,
      blownLossIndex: 680,
    },
    jade: {
      avgRank: 2.5,
      winRate: 0.222,
      dealInRate: 0.13,
      nonRiichiDealInRate: 0.1,
      callDealInRate: 0.135,
      avgDealInScore: 5250,
      riichiGoodShape2Rate: 0.47,
      firstRiichiRate: 0.77,
      drawTenpaiRate: 0.47,
      callWinRate: 0.295,
      netPointEfficiency: 760,
      avgStartingShanten: 3.37,
      uraDoraRate: 0.31,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.11,
      chasedRiichiRate: 0.195,
      riichiWinRate: 0.52,
      blownLossIndex: 650,
    },
    throne: {
      avgRank: 2.5,
      winRate: 0.223,
      dealInRate: 0.123,
      nonRiichiDealInRate: 0.092,
      callDealInRate: 0.128,
      avgDealInScore: 5150,
      riichiGoodShape2Rate: 0.49,
      firstRiichiRate: 0.78,
      drawTenpaiRate: 0.49,
      callWinRate: 0.302,
      netPointEfficiency: 780,
      avgStartingShanten: 3.37,
      uraDoraRate: 0.31,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.105,
      chasedRiichiRate: 0.195,
      riichiWinRate: 0.522,
      blownLossIndex: 620,
    },
  },
  pl3: {
    gold: {
      avgRank: 2.0,
      winRate: 0.288,
      dealInRate: 0.155,
      nonRiichiDealInRate: 0.118,
      callDealInRate: 0.175,
      avgDealInScore: 10200,
      riichiGoodShape2Rate: 0.5,
      firstRiichiRate: 0.78,
      drawTenpaiRate: 0.46,
      callWinRate: 0.35,
      netPointEfficiency: 1050,
      avgStartingShanten: 3.26,
      uraDoraRate: 0.39,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.105,
      chasedRiichiRate: 0.21,
      riichiWinRate: 0.57,
      blownLossIndex: 1550,
    },
    jade: {
      avgRank: 2.0,
      winRate: 0.292,
      dealInRate: 0.142,
      nonRiichiDealInRate: 0.106,
      callDealInRate: 0.16,
      avgDealInScore: 9800,
      riichiGoodShape2Rate: 0.52,
      firstRiichiRate: 0.8,
      drawTenpaiRate: 0.48,
      callWinRate: 0.36,
      netPointEfficiency: 1150,
      avgStartingShanten: 3.26,
      uraDoraRate: 0.39,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.098,
      chasedRiichiRate: 0.21,
      riichiWinRate: 0.58,
      blownLossIndex: 1500,
    },
    throne: {
      avgRank: 2.0,
      winRate: 0.295,
      dealInRate: 0.132,
      nonRiichiDealInRate: 0.098,
      callDealInRate: 0.148,
      avgDealInScore: 9500,
      riichiGoodShape2Rate: 0.54,
      firstRiichiRate: 0.81,
      drawTenpaiRate: 0.5,
      callWinRate: 0.368,
      netPointEfficiency: 1200,
      avgStartingShanten: 3.26,
      uraDoraRate: 0.39,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.092,
      chasedRiichiRate: 0.21,
      riichiWinRate: 0.585,
      blownLossIndex: 1450,
    },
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
 * 牌譜屋の日次APIは発生回数0の率項目を 0 ではなく null で返すため、
 * 分母イベント回数が > 0 の日は null を 0 として加重平均し、日次集約による上振れバイアスを除去する。
 */
export function aggregateExtendedStatsForAnalysis(
  statsList: readonly PlayerExtendedStats[],
): AnalysisExtendedStats {
  const base = aggregateExtendedStats(statsList);
  if (base.roundCount === 0) {
    return { ...base, blownLossIndex: null };
  }

  const winRate = accNew();
  const dealInRate = accNew();
  const blownRate = accNew();
  const blownLossIndex = accNew();
  const dealInWhileRiichiRate = accNew();
  const riichiWinRate = accNew();
  const riichiNonInstantDealInRate = accNew();
  const firstRiichiRate = accNew();
  const chasedRiichiRate = accNew();
  const uraDoraRate = accNew();
  const ippatsuRate = accNew();
  const callWinRate = accNew();
  const callDealInRate = accNew();
  const drawTenpaiRate = accNew();

  for (const s of statsList) {
    const c = isFiniteNum(s.count) && s.count > 0 ? s.count : 0;
    if (c === 0) continue;

    const wRate = isFiniteNum(s['和牌率']) ? s['和牌率'] : 0;
    const dRate = isFiniteNum(s['放铳率']) ? s['放铳率'] : 0;
    const rRate = isFiniteNum(s['立直率']) ? s['立直率'] : 0;
    const cRate = isFiniteNum(s['副露率']) ? s['副露率'] : 0;
    const drRate = isFiniteNum(s['流局率']) ? s['流局率'] : 0;

    const estDealIns = dRate * c;
    const estRiichis = rRate * c;
    const estCalls = cRate * c;
    const estDraws = drRate * c;
    const estRiichiWins = isFiniteNum(s['立直和了'])
      ? s['立直和了']
      : estRiichis * (isFiniteNum(s['立直后和牌率']) ? s['立直后和牌率'] : 0);

    accAdd(winRate, wRate, c);
    accAdd(dealInRate, dRate, c);

    const br = isFiniteNum(s['被炸率']) ? s['被炸率'] : 0;
    const bs = isFiniteNum(s['平均被炸点数']) ? s['平均被炸点数'] : 0;
    accAdd(blownRate, br, c);
    accAdd(blownLossIndex, br * bs, c);

    if (estDealIns > 0) {
      accAdd(dealInWhileRiichiRate, isFiniteNum(s['放铳时立直率']) ? s['放铳时立直率'] : 0, estDealIns);
    }
    if (estRiichis > 0) {
      accAdd(riichiWinRate, isFiniteNum(s['立直后和牌率']) ? s['立直后和牌率'] : 0, estRiichis);
      accAdd(
        riichiNonInstantDealInRate,
        isFiniteNum(s['立直后非瞬间放铳率']) ? s['立直后非瞬间放铳率'] : 0,
        estRiichis,
      );
      accAdd(firstRiichiRate, isFiniteNum(s['先制率']) ? s['先制率'] : 0, estRiichis);
      accAdd(chasedRiichiRate, isFiniteNum(s['被追率']) ? s['被追率'] : 0, estRiichis);
    }
    if (estRiichiWins > 0) {
      accAdd(uraDoraRate, isFiniteNum(s['里宝率']) ? s['里宝率'] : 0, estRiichiWins);
      accAdd(ippatsuRate, isFiniteNum(s['一发率']) ? s['一发率'] : 0, estRiichiWins);
    }
    if (estCalls > 0) {
      accAdd(callWinRate, isFiniteNum(s['副露后和牌率']) ? s['副露后和牌率'] : 0, estCalls);
      accAdd(callDealInRate, isFiniteNum(s['副露后放铳率']) ? s['副露后放铳率'] : 0, estCalls);
    }
    if (estDraws > 0) {
      accAdd(drawTenpaiRate, isFiniteNum(s['流听率']) ? s['流听率'] : 0, estDraws);
    }
  }

  return {
    ...base,
    winRate: accFinalize(winRate),
    dealInRate: accFinalize(dealInRate),
    blownRate: accFinalize(blownRate),
    blownLossIndex: accFinalize(blownLossIndex),
    dealInWhileRiichiRate: accFinalize(dealInWhileRiichiRate),
    riichiWinRate: accFinalize(riichiWinRate),
    riichiNonInstantDealInRate: accFinalize(riichiNonInstantDealInRate),
    firstRiichiRate: accFinalize(firstRiichiRate),
    chasedRiichiRate: accFinalize(chasedRiichiRate),
    uraDoraRate: accFinalize(uraDoraRate),
    ippatsuRate: accFinalize(ippatsuRate),
    callWinRate: accFinalize(callWinRate),
    callDealInRate: accFinalize(callDealInRate),
    drawTenpaiRate: accFinalize(drawTenpaiRate),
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

export function buildRoomBaseline(
  gameType: GameType,
  modeIds: readonly ModeId[],
): LuckSkillBaseline {
  const tiers = new Set<RoomTier>();
  for (const id of modeIds) {
    const def = getModeDefinition(id);
    if (def && def.gameType === gameType) {
      tiers.add(def.room);
    }
  }
  const activeTiers: RoomTier[] = tiers.size > 0 ? [...tiers] : ['jade'];
  const list = activeTiers.map((t) => ROOM_BENCHMARKS[gameType][t]);
  const n = list.length;

  const avg = (key: keyof LuckSkillBaseline): number =>
    list.reduce((sum, item) => sum + item[key], 0) / n;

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
): LuckSkillBaseline {
  const fallback = buildRoomBaseline(gameType, modeIds);
  const nonRiichi = computeNonRiichiDealInRate(ext);
  const blownLoss = computeBlownLossIndex(ext);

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
    avgStartingShanten: isFiniteNum(ext.avgStartingShanten)
      ? ext.avgStartingShanten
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
  const estDraws = isFiniteNum(ext.drawRate) ? roundCount * ext.drawRate : 0;

  const nonRiichiDealInRate = computeNonRiichiDealInRate(ext);
  const blownLossIndex = computeBlownLossIndex(ext);

  // 順位運（調整打点効率と基準の差から期待平均順位を算出）
  const rankSlope = isPl3 ? 3200 : 1800;
  let expectedAvgRank: number | null = null;
  let rankLuckDelta: number | null = null;
  if (isFiniteNum(ext.netPointEfficiency) && isFiniteNum(basic.avgRank)) {
    const rawExpected =
      baseline.avgRank - (ext.netPointEfficiency - baseline.netPointEfficiency) / rankSlope;
    const maxRank = GAME_TYPE_META[gameType].playerCount;
    expectedAvgRank = Math.max(1, Math.min(maxRank, rawExpected));
    rankLuckDelta = expectedAvgRank - basic.avgRank;
  }

  const skillRaw: RawFactor[] = [];
  const luckRaw: RawFactor[] = [];

  // ==================== 実力・内容スコア（運側からの逆減算なし） ====================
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
      unitScale: isPl3 ? 450 : 250,
      weight: 1.8,
      sampleSize: roundCount,
      priorN: 160,
    });
  }

  if (isFiniteNum(ext.riichiGoodShape2Rate) && estRiichis > 0) {
    skillRaw.push({
      id: 'riichiGoodShape2Rate',
      axis: 'skill',
      label: '立直良形率',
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
      unitScale: isPl3 ? 1300 : 800,
      weight: 1.0,
      sampleSize: estDealIns,
      priorN: 25,
    });
  }

  if (isFiniteNum(ext.drawTenpaiRate) && estDraws > 0) {
    skillRaw.push({
      id: 'drawTenpaiRate',
      axis: 'skill',
      label: '流局時聴牌率',
      actual: ext.drawTenpaiRate,
      baseline: baseline.drawTenpaiRate,
      format: 'percent',
      direction: 1,
      unitScale: 0.085,
      weight: 0.9,
      sampleSize: estDraws,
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
      unitScale: isPl3 ? 0.16 : 0.2,
      weight: 1.4,
      sampleSize: matchCount,
      priorN: 22,
    });
  }

  if (isFiniteNum(ext.avgStartingShanten)) {
    luckRaw.push({
      id: 'avgStartingShanten',
      axis: 'luck',
      label: '平均配牌向聴数',
      actual: ext.avgStartingShanten,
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
      unitScale: isPl3 ? 700 : 350,
      weight: 1.5,
      sampleSize: roundCount,
      priorN: 120,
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
      weight: 1.4,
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
