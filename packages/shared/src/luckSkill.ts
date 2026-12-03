import { GAME_TYPE_META, getModeDefinition } from './constants.js';
import type { GameType, ModeId, RoomTier } from './constants.js';
import type { BasicStatsSummary, ExtendedStatsSummary } from './aggregation.js';
import type { TrendGranularity } from './api.js';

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
  readonly adjustedNetPointEfficiency: number | null;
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

export const NEUTRAL_SCORE_THRESHOLD = 15;

export interface LuckSkillBaseline {
  readonly avgRank: number;
  readonly winRate: number;
  readonly dealInRate: number;
  readonly nonRiichiDealInRate: number;
  readonly callDealInRate: number;
  readonly avgDealInScore: number;
  readonly riichiGoodShapeRate: number;
  readonly firstRiichiRate: number;
  readonly avgRiichiTurn: number;
  readonly drawTenpaiRate: number;
  readonly callWinRate: number;
  readonly netPointEfficiency: number;
  readonly avgStartingShanten: number;
  readonly uraDoraRate: number;
  readonly ippatsuRate: number;
  readonly riichiNonInstantDealInRate: number;
  readonly chasedRiichiRate: number;
  readonly riichiWinRate: number;
  readonly blownLossPerRound: number;
}

const ROOM_BENCHMARKS: Readonly<Record<GameType, Readonly<Record<RoomTier, LuckSkillBaseline>>>> = {
  pl4: {
    gold: {
      avgRank: 2.5,
      winRate: 0.22,
      dealInRate: 0.14,
      nonRiichiDealInRate: 0.111,
      callDealInRate: 0.145,
      avgDealInScore: 5300,
      riichiGoodShapeRate: 0.44,
      firstRiichiRate: 0.5,
      avgRiichiTurn: 9.5,
      drawTenpaiRate: 0.44,
      callWinRate: 0.285,
      netPointEfficiency: 0,
      avgStartingShanten: 3.37,
      uraDoraRate: 0.305,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.118,
      chasedRiichiRate: 0.195,
      riichiWinRate: 0.515,
      blownLossPerRound: 208,
    },
    jade: {
      avgRank: 2.5,
      winRate: 0.222,
      dealInRate: 0.13,
      nonRiichiDealInRate: 0.1,
      callDealInRate: 0.135,
      avgDealInScore: 5250,
      riichiGoodShapeRate: 0.47,
      firstRiichiRate: 0.52,
      avgRiichiTurn: 9.3,
      drawTenpaiRate: 0.47,
      callWinRate: 0.295,
      netPointEfficiency: 0,
      avgStartingShanten: 3.37,
      uraDoraRate: 0.305,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.115,
      chasedRiichiRate: 0.195,
      riichiWinRate: 0.52,
      blownLossPerRound: 202,
    },
    throne: {
      avgRank: 2.5,
      winRate: 0.223,
      dealInRate: 0.123,
      nonRiichiDealInRate: 0.092,
      callDealInRate: 0.128,
      avgDealInScore: 5200,
      riichiGoodShapeRate: 0.49,
      firstRiichiRate: 0.53,
      avgRiichiTurn: 9.2,
      drawTenpaiRate: 0.49,
      callWinRate: 0.302,
      netPointEfficiency: 0,
      avgStartingShanten: 3.37,
      uraDoraRate: 0.305,
      ippatsuRate: 0.2,
      riichiNonInstantDealInRate: 0.112,
      chasedRiichiRate: 0.195,
      riichiWinRate: 0.522,
      blownLossPerRound: 195,
    },
  },
  pl3: {
    gold: {
      avgRank: 2.0,
      winRate: 0.29,
      dealInRate: 0.148,
      nonRiichiDealInRate: 0.111,
      callDealInRate: 0.155,
      avgDealInScore: 7900,
      riichiGoodShapeRate: 0.48,
      firstRiichiRate: 0.54,
      avgRiichiTurn: 8.2,
      drawTenpaiRate: 0.46,
      callWinRate: 0.355,
      netPointEfficiency: 0,
      avgStartingShanten: 2.68,
      uraDoraRate: 0.345,
      ippatsuRate: 0.245,
      riichiNonInstantDealInRate: 0.138,
      chasedRiichiRate: 0.215,
      riichiWinRate: 0.555,
      blownLossPerRound: 468,
    },
    jade: {
      avgRank: 2.0,
      winRate: 0.295,
      dealInRate: 0.138,
      nonRiichiDealInRate: 0.101,
      callDealInRate: 0.145,
      avgDealInScore: 7800,
      riichiGoodShapeRate: 0.51,
      firstRiichiRate: 0.56,
      avgRiichiTurn: 8.0,
      drawTenpaiRate: 0.49,
      callWinRate: 0.365,
      netPointEfficiency: 0,
      avgStartingShanten: 2.68,
      uraDoraRate: 0.345,
      ippatsuRate: 0.245,
      riichiNonInstantDealInRate: 0.134,
      chasedRiichiRate: 0.215,
      riichiWinRate: 0.56,
      blownLossPerRound: 450,
    },
    throne: {
      avgRank: 2.0,
      winRate: 0.298,
      dealInRate: 0.13,
      nonRiichiDealInRate: 0.092,
      callDealInRate: 0.138,
      avgDealInScore: 7700,
      riichiGoodShapeRate: 0.53,
      firstRiichiRate: 0.57,
      avgRiichiTurn: 7.9,
      drawTenpaiRate: 0.51,
      callWinRate: 0.372,
      netPointEfficiency: 0,
      avgStartingShanten: 2.68,
      uraDoraRate: 0.345,
      ippatsuRate: 0.245,
      riichiNonInstantDealInRate: 0.13,
      chasedRiichiRate: 0.215,
      riichiWinRate: 0.565,
      blownLossPerRound: 432,
    },
  },
};

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function computeNonRiichiDealInRate(ext: ExtendedStatsSummary): number | null {
  if (!isFiniteNum(ext.dealInRate) || !isFiniteNum(ext.dealInWhileRiichiRate)) {
    return null;
  }
  return Math.max(0, ext.dealInRate * (1 - ext.dealInWhileRiichiRate));
}

export function computeBlownLossPerRound(ext: ExtendedStatsSummary): number | null {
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
    riichiGoodShapeRate: avg('riichiGoodShapeRate'),
    firstRiichiRate: avg('firstRiichiRate'),
    avgRiichiTurn: avg('avgRiichiTurn'),
    drawTenpaiRate: avg('drawTenpaiRate'),
    callWinRate: avg('callWinRate'),
    netPointEfficiency: avg('netPointEfficiency'),
    avgStartingShanten: avg('avgStartingShanten'),
    uraDoraRate: avg('uraDoraRate'),
    ippatsuRate: avg('ippatsuRate'),
    riichiNonInstantDealInRate: avg('riichiNonInstantDealInRate'),
    chasedRiichiRate: avg('chasedRiichiRate'),
    riichiWinRate: avg('riichiWinRate'),
    blownLossPerRound: avg('blownLossPerRound'),
  };
}

export function buildSelfBaseline(
  gameType: GameType,
  modeIds: readonly ModeId[],
  basic: BasicStatsSummary,
  ext: ExtendedStatsSummary,
): LuckSkillBaseline {
  const fallback = buildRoomBaseline(gameType, modeIds);
  const nonRiichi = computeNonRiichiDealInRate(ext);
  const blownLoss = computeBlownLossPerRound(ext);

  return {
    avgRank: isFiniteNum(basic.avgRank) ? basic.avgRank : fallback.avgRank,
    winRate: isFiniteNum(ext.winRate) ? ext.winRate : fallback.winRate,
    dealInRate: isFiniteNum(ext.dealInRate) ? ext.dealInRate : fallback.dealInRate,
    nonRiichiDealInRate: isFiniteNum(nonRiichi) ? nonRiichi : fallback.nonRiichiDealInRate,
    callDealInRate: isFiniteNum(ext.callDealInRate) ? ext.callDealInRate : fallback.callDealInRate,
    avgDealInScore: isFiniteNum(ext.avgDealInScore) ? ext.avgDealInScore : fallback.avgDealInScore,
    riichiGoodShapeRate: isFiniteNum(ext.riichiGoodShapeRate)
      ? ext.riichiGoodShapeRate
      : fallback.riichiGoodShapeRate,
    firstRiichiRate: isFiniteNum(ext.firstRiichiRate)
      ? ext.firstRiichiRate
      : fallback.firstRiichiRate,
    avgRiichiTurn: isFiniteNum(ext.avgRiichiTurn) ? ext.avgRiichiTurn : fallback.avgRiichiTurn,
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
    blownLossPerRound: isFiniteNum(blownLoss) ? blownLoss : fallback.blownLossPerRound,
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
  // tanh で滑らかに [-100, 100] へ収める（±1.0 の効果量で概ね ±57 程度）
  const axisScore = Math.round(Math.tanh(rawAxisAvg * 0.65) * 1000) / 10;

  // 各要因の寄与度を axisScore と同じスケールへ変換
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
      contribution: Math.round((shrunkEffect * f.weight / weightSum) * scaleFactor * 10) / 10,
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
  ext: ExtendedStatsSummary,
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
  const blownLossPerRound = computeBlownLossPerRound(ext);

  // 順位運（調整打点効率から期待平均順位を算出）
  const rankSlope = isPl3 ? 3600 : 1800;
  let expectedAvgRank: number | null = null;
  let rankLuckDelta: number | null = null;
  if (isFiniteNum(ext.netPointEfficiency) && isFiniteNum(basic.avgRank)) {
    const rawExpected =
      baseline.avgRank - (ext.netPointEfficiency - baseline.netPointEfficiency) / rankSlope;
    const maxRank = GAME_TYPE_META[gameType].playerCount;
    expectedAvgRank = Math.max(1, Math.min(maxRank, rawExpected));
    rankLuckDelta = expectedAvgRank - basic.avgRank;
  }

  // 裏ドラ・一発の上振れ分を差し引いた補正済み調整打点効率
  let adjustedNetPointEfficiency: number | null = null;
  if (isFiniteNum(ext.netPointEfficiency)) {
    const riichiWinPerRound =
      isFiniteNum(ext.riichiRate) && isFiniteNum(ext.riichiWinRate)
        ? ext.riichiRate * ext.riichiWinRate
        : 0;
    const uraDelta = isFiniteNum(ext.uraDoraRate) ? ext.uraDoraRate - baseline.uraDoraRate : 0;
    const ippatsuDelta = isFiniteNum(ext.ippatsuRate) ? ext.ippatsuRate - baseline.ippatsuRate : 0;
    const hanBonus = isPl3 ? 2600 : 1800;
    const luckPointBonus = riichiWinPerRound * (uraDelta + ippatsuDelta) * hanBonus;
    adjustedNetPointEfficiency = ext.netPointEfficiency - luckPointBonus;
  }

  const skillRaw: RawFactor[] = [];
  const luckRaw: RawFactor[] = [];

  // ==================== 実力・内容スコア ====================
  if (isFiniteNum(nonRiichiDealInRate)) {
    skillRaw.push({
      id: 'nonRiichiDealInRate',
      axis: 'skill',
      label: '非立直放銃率',
      actual: nonRiichiDealInRate,
      baseline: baseline.nonRiichiDealInRate,
      format: 'percent',
      direction: -1,
      unitScale: 0.022,
      weight: 2.2,
      sampleSize: roundCount,
      priorN: 120,
    });
  }

  if (isFiniteNum(adjustedNetPointEfficiency)) {
    skillRaw.push({
      id: 'adjustedNetPointEfficiency',
      axis: 'skill',
      label: '運補正・調整打点効率',
      actual: adjustedNetPointEfficiency,
      baseline: baseline.netPointEfficiency,
      format: 'signedInteger',
      direction: 1,
      unitScale: isPl3 ? 420 : 220,
      weight: 2.0,
      sampleSize: roundCount,
      priorN: 160,
    });
  }

  if (isFiniteNum(ext.riichiGoodShapeRate) && estRiichis > 0) {
    skillRaw.push({
      id: 'riichiGoodShapeRate',
      axis: 'skill',
      label: '立直良形率',
      actual: ext.riichiGoodShapeRate,
      baseline: baseline.riichiGoodShapeRate,
      format: 'percent',
      direction: 1,
      unitScale: 0.065,
      weight: 1.5,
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
      unitScale: 0.065,
      weight: 1.1,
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
      unitScale: 0.035,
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
      unitScale: 0.055,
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
      unitScale: isPl3 ? 1100 : 750,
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
      unitScale: 0.08,
      weight: 0.9,
      sampleSize: estDraws,
      priorN: 25,
    });
  }

  // ==================== 運・展開スコア ====================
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
      weight: 2.2,
      sampleSize: matchCount,
      priorN: 18,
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
      unitScale: 0.085,
      weight: 1.9,
      sampleSize: roundCount,
      priorN: 100,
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
      unitScale: 0.075,
      weight: 1.5,
      sampleSize: estRiichiWins,
      priorN: 20,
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
      unitScale: 0.065,
      weight: 1.2,
      sampleSize: estRiichiWins,
      priorN: 20,
    });
  }

  if (isFiniteNum(ext.riichiWinRate) && estRiichis > 0) {
    const goodShapeDelta = isFiniteNum(ext.riichiGoodShapeRate)
      ? ext.riichiGoodShapeRate - baseline.riichiGoodShapeRate
      : 0;
    const turnDelta = isFiniteNum(ext.avgRiichiTurn)
      ? ext.avgRiichiTurn - baseline.avgRiichiTurn
      : 0;
    const expectedRiichiWin = Math.max(
      0.2,
      Math.min(0.85, baseline.riichiWinRate + 0.3 * goodShapeDelta - 0.025 * turnDelta),
    );
    luckRaw.push({
      id: 'riichiWinLuck',
      axis: 'luck',
      label: '立直めくり合い運',
      actual: ext.riichiWinRate,
      baseline: expectedRiichiWin,
      format: 'percent',
      direction: 1,
      unitScale: 0.075,
      weight: 1.5,
      sampleSize: estRiichis,
      priorN: 30,
    });
  }

  if (isFiniteNum(ext.riichiNonInstantDealInRate) && estRiichis > 0) {
    luckRaw.push({
      id: 'riichiNonInstantDealInRate',
      axis: 'luck',
      label: '立直後掴み放銃率',
      actual: ext.riichiNonInstantDealInRate,
      baseline: baseline.riichiNonInstantDealInRate,
      format: 'percent',
      direction: -1,
      unitScale: 0.04,
      weight: 1.3,
      sampleSize: estRiichis,
      priorN: 35,
    });
  }

  if (isFiniteNum(ext.chasedRiichiRate) && estRiichis > 0) {
    luckRaw.push({
      id: 'chasedRiichiRate',
      axis: 'luck',
      label: '被追っかけ率',
      actual: ext.chasedRiichiRate,
      baseline: baseline.chasedRiichiRate,
      format: 'percent',
      direction: -1,
      unitScale: 0.055,
      weight: 0.9,
      sampleSize: estRiichis,
      priorN: 35,
    });
  }

  if (isFiniteNum(blownLossPerRound)) {
    luckRaw.push({
      id: 'blownLossPerRound',
      axis: 'luck',
      label: '痛い親被り損失/局',
      actual: blownLossPerRound,
      baseline: baseline.blownLossPerRound,
      format: 'integer',
      direction: -1,
      unitScale: isPl3 ? 220 : 120,
      weight: 1.1,
      sampleSize: roundCount,
      priorN: 140,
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
    adjustedNetPointEfficiency,
    skillFactors: skillResult.contributions,
    luckFactors: luckResult.contributions,
  };
}
