import { describe, expect, it } from 'vitest';
import { aggregateExtendedStats } from './aggregation.js';
import type { BasicStatsSummary, ExtendedStatsSummary } from './aggregation.js';
import type { PlayerExtendedStats } from './schemas.js';
import {
  aggregateExtendedStatsForAnalysis,
  buildRoomBaseline,
  buildSelfBaseline,
  classifyQuadrant,
  computeLuckSkillSnapshot,
  computeNormalizedStartingShanten,
  NEUTRAL_SCORE_THRESHOLD,
} from './luckSkill.js';

function makeBasic(overrides: Partial<BasicStatsSummary> = {}): BasicStatsSummary {
  return {
    gameType: 'pl4',
    matchCount: 100,
    rankCounts: [25, 25, 25, 25],
    rankRates: [0.25, 0.25, 0.25, 0.25],
    avgRank: 2.5,
    topRate: 0.25,
    rentaiRate: 0.5,
    lastAvoidRate: 0.75,
    bustRate: 0.04,
    avgScore: 25000,
    maxScore: 55000,
    minScore: -2000,
    totalGradingScore: 0,
    ...overrides,
  };
}

function makeExtended(overrides: Partial<ExtendedStatsSummary> = {}): ExtendedStatsSummary {
  return {
    roundCount: 1000,
    winRate: 0.2171,
    dealInRate: 0.1367,
    callRate: 0.317,
    riichiRate: 0.192,
    drawRate: 0.129,
    blownRate: 0.1008,
    avgPointEfficiency: 1425,
    dealInPointLoss: 763,
    netPointEfficiency: 662,
    avgStartingShanten: 3.481,
    avgStartingShantenDealer: 3.166,
    avgStartingShantenNonDealer: 3.586,
    avgWinScore: 6560,
    tsumoRate: 0.368,
    damaRate: 0.12,
    avgWinTurn: 12.1,
    avgDealInScore: 5590,
    dealInWhileRiichiRate: 0.1953,
    dealInWhileCallRate: 0.35,
    riichiWinRate: 0.4998,
    riichiDealInRate: 0.14,
    riichiNonInstantDealInRate: 0.1035,
    riichiDrawRate: 0.19,
    avgRiichiTurn: 9.5,
    riichiNetScore: 2950,
    firstRiichiRate: 0.8037,
    chaseRiichiRate: 0.1963,
    chasedRiichiRate: 0.1985,
    furitenRiichiRate: 0.015,
    riichiGoodShapeRate: 0.74,
    riichiMultiWaitRate: 0.74,
    riichiGoodShape2Rate: 0.4813,
    ippatsuRate: 0.2004,
    uraDoraRate: 0.3196,
    riichiAvgIncome: 7700,
    riichiAvgExpense: 5700,
    callWinRate: 0.3053,
    callDealInRate: 0.1448,
    callDrawRate: 0.14,
    drawTenpaiRate: 0.4625,
    avgBlownScore: 10486,
    riichiWinCount: 96,
    callWinCount: 97,
    damaWinCount: 24,
    dealInToRiichiCount: 50,
    dealInToCallCount: 40,
    dealInToDamaCount: 20,
    maxRepeatDealer: 5,
    maxHan: 12,
    ...overrides,
  };
}

describe('luckSkill', () => {
  it('returns neutral (0, 0) when stats match baseline', () => {
    const baseline = buildRoomBaseline('pl4', [12]);
    const snapshot = computeLuckSkillSnapshot('pl4', makeBasic(), makeExtended(), baseline);

    expect(Math.abs(snapshot.skillScore)).toBeLessThan(1);
    expect(Math.abs(snapshot.luckScore)).toBeLessThan(1);
    expect(snapshot.quadrant).toBe('neutral');
    expect(snapshot.confidence).toBe('high');
    expect(snapshot.skillFactors.some((f) => f.id === 'drawTenpaiRate')).toBe(false);
  });

  it('classifies strong skill + bad luck as unlucky_strong', () => {
    const baseline = buildRoomBaseline('pl4', [12]);
    const snapshot = computeLuckSkillSnapshot(
      'pl4',
      makeBasic({ avgRank: 2.75 }),
      makeExtended({
        dealInRate: 0.095,
        dealInWhileRiichiRate: 0.28,
        netPointEfficiency: 960,
        riichiGoodShape2Rate: 0.57,
        firstRiichiRate: 0.87,
        avgStartingShanten: 3.63,
        avgStartingShantenDealer: 3.32,
        avgStartingShantenNonDealer: 3.73,
        uraDoraRate: 0.16,
        ippatsuRate: 0.1,
        riichiWinRate: 0.41,
        riichiNonInstantDealInRate: 0.16,
        blownRate: 0.16,
        avgBlownScore: 11200,
      }),
      baseline,
    );

    expect(snapshot.skillScore).toBeGreaterThan(NEUTRAL_SCORE_THRESHOLD);
    expect(snapshot.luckScore).toBeLessThan(-NEUTRAL_SCORE_THRESHOLD);
    expect(snapshot.quadrant).toBe('unlucky_strong');
    expect(snapshot.rankLuckDelta).toBeLessThan(0);
  });

  it('classifies weak skill + good luck as lucky_weak', () => {
    const baseline = buildRoomBaseline('pl4', [12]);
    const snapshot = computeLuckSkillSnapshot(
      'pl4',
      makeBasic({ avgRank: 2.15 }),
      makeExtended({
        dealInRate: 0.175,
        dealInWhileRiichiRate: 0.15,
        netPointEfficiency: 340,
        riichiGoodShape2Rate: 0.36,
        avgDealInScore: 6400,
        avgStartingShanten: 3.34,
        avgStartingShantenDealer: 3.02,
        avgStartingShantenNonDealer: 3.44,
        uraDoraRate: 0.47,
        ippatsuRate: 0.34,
        riichiWinRate: 0.62,
        blownRate: 0.04,
        avgBlownScore: 9500,
      }),
      baseline,
    );

    expect(snapshot.skillScore).toBeLessThan(-NEUTRAL_SCORE_THRESHOLD);
    expect(snapshot.luckScore).toBeGreaterThan(NEUTRAL_SCORE_THRESHOLD);
    expect(snapshot.quadrant).toBe('lucky_weak');
    expect(snapshot.rankLuckDelta).toBeGreaterThan(0);
  });

  it('supports pl3 (sanma) calibrated benchmarks and self baseline', () => {
    const pl3Base = buildRoomBaseline('pl3', [24]);
    const basic = makeBasic({
      gameType: 'pl3',
      avgRank: 1.85,
      rankCounts: [40, 35, 25],
      rankRates: [0.4, 0.35, 0.25],
    });
    const ext = makeExtended({
      roundCount: 865,
      winRate: 0.32,
      dealInRate: 0.12,
      dealInWhileRiichiRate: 0.25,
      avgDealInScore: 8800,
      avgStartingShanten: 3.18,
      avgStartingShantenDealer: 2.89,
      avgStartingShantenNonDealer: 3.32,
      uraDoraRate: 0.47,
      ippatsuRate: 0.28,
      riichiWinRate: 0.61,
      riichiGoodShape2Rate: 0.56,
      firstRiichiRate: 0.85,
      callWinRate: 0.42,
      callDealInRate: 0.13,
      netPointEfficiency: 1450,
      blownRate: 0.1,
      avgBlownScore: 10500,
    });

    const roomSnap = computeLuckSkillSnapshot('pl3', basic, ext, pl3Base);
    expect(roomSnap.skillScore).toBeGreaterThan(0);
    expect(roomSnap.luckScore).toBeGreaterThan(0);
    expect(roomSnap.expectedAvgRank).toBeGreaterThan(1.8);
    expect(roomSnap.expectedAvgRank).toBeLessThan(2.0);

    const selfBase = buildSelfBaseline('pl3', [24], basic, ext);
    const selfSnap = computeLuckSkillSnapshot('pl3', basic, ext, selfBase);
    expect(Math.abs(selfSnap.skillScore)).toBeLessThan(1);
    expect(Math.abs(selfSnap.luckScore)).toBeLessThan(1);
    expect(selfSnap.quadrant).toBe('neutral');
  });

  it('weights room baseline by played mode weights and differentiates East vs South', () => {
    const goldEast = buildRoomBaseline('pl3', [21]);
    const jadeSouth = buildRoomBaseline('pl3', [24]);
    expect(goldEast.nonRiichiDealInRate).toBeGreaterThan(jadeSouth.nonRiichiDealInRate);
    expect(goldEast.riichiGoodShape2Rate).toBeLessThan(jadeSouth.riichiGoodShape2Rate);

    const weighted = buildRoomBaseline('pl3', [21, 24], new Map([[21, 900], [24, 100]]));
    const unweighted = buildRoomBaseline('pl3', [21, 24]);
    expect(weighted.nonRiichiDealInRate).toBeCloseTo(
      goldEast.nonRiichiDealInRate * 0.9 + jadeSouth.nonRiichiDealInRate * 0.1,
      6,
    );
    expect(Math.abs(weighted.nonRiichiDealInRate - goldEast.nonRiichiDealInRate)).toBeLessThan(
      Math.abs(unweighted.nonRiichiDealInRate - goldEast.nonRiichiDealInRate),
    );
  });

  it('scales rankSlope dynamically by rounds per match (East vs South)', () => {
    const pl3EastBase = buildRoomBaseline('pl3', [21]);
    const pl3SouthBase = buildRoomBaseline('pl3', [24]);

    const eastSnap = computeLuckSkillSnapshot(
      'pl3',
      makeBasic({ gameType: 'pl3', matchCount: 100, avgRank: 2.0 }),
      makeExtended({ roundCount: 440, netPointEfficiency: pl3EastBase.netPointEfficiency + 500 }),
      pl3EastBase,
    );
    const southSnap = computeLuckSkillSnapshot(
      'pl3',
      makeBasic({ gameType: 'pl3', matchCount: 100, avgRank: 2.0 }),
      makeExtended({ roundCount: 880, netPointEfficiency: pl3SouthBase.netPointEfficiency + 500 }),
      pl3SouthBase,
    );

    // Same +500 netPointEfficiency should shift expectedAvgRank roughly twice as much in South as in East
    const eastShift = 2.0 - eastSnap.expectedAvgRank!;
    const southShift = 2.0 - southSnap.expectedAvgRank!;
    expect(southShift / eastShift).toBeCloseTo(2.0, 2);
  });

  it('normalizes starting shanten by fixed dealer/non-dealer ratio and uses dealer-round sampleSize for blownLossIndex', () => {
    const ext = makeExtended({
      roundCount: 400,
      avgStartingShanten: 3.3, // artificially lowered by high dealer ratio
      avgStartingShantenDealer: 3.166,
      avgStartingShantenNonDealer: 3.586,
    });
    const norm = computeNormalizedStartingShanten('pl4', ext);
    expect(norm).toBeCloseTo(0.25 * 3.166 + 0.75 * 3.586, 5);

    const baseline = buildRoomBaseline('pl4', [12]);
    const snap = computeLuckSkillSnapshot('pl4', makeBasic({ matchCount: 40 }), ext, baseline);
    const shantenFactor = snap.luckFactors.find((f) => f.id === 'avgStartingShanten')!;
    expect(shantenFactor.actual).toBeCloseTo(norm!, 5);

    const blownFactor = snap.luckFactors.find((f) => f.id === 'blownLossIndex')!;
    expect(blownFactor.sampleSize).toBe(100); // 400 / 4 players
  });

  it('treats daily null rate fields as 0 when denominator > 0 in aggregateExtendedStatsForAnalysis', () => {
    const dayWithEvents: PlayerExtendedStats = {
      count: 20,
      和牌率: 0.3,
      放铳率: 0.1,
      立直率: 0.25,
      副露率: 0.2,
      流局率: 0.1,
      立直和了: 4,
      里宝率: 0.5,
      一发率: 0.25,
      被炸率: 0.2,
      平均被炸点数: 10000,
      副露后放铳率: 0.25,
    };
    const dayWithNullZeros: PlayerExtendedStats = {
      count: 20,
      和牌率: 0.3,
      放铳率: 0.1,
      立直率: 0.25,
      副露率: 0.2,
      流局率: 0.1,
      立直和了: 4,
      里宝率: null,
      一发率: null,
      被炸率: null,
      平均被炸点数: null,
      副露后放铳率: null,
    };

    const agg = aggregateExtendedStatsForAnalysis([dayWithEvents, dayWithNullZeros]);
    const base = aggregateExtendedStats([dayWithEvents, dayWithNullZeros]);
    expect(agg.uraDoraRate).toBeCloseTo(0.25);
    expect(agg.ippatsuRate).toBeCloseTo(0.125);
    expect(agg.blownRate).toBeCloseTo(0.1);
    expect(agg.blownLossIndex).toBeCloseTo(1000);
    expect(agg.callDealInRate).toBeCloseTo(0.125);
    expect(agg.uraDoraRate).toBe(base.uraDoraRate);
    expect(agg.ippatsuRate).toBe(base.ippatsuRate);
    expect(agg.blownRate).toBe(base.blownRate);
    expect(agg.callDealInRate).toBe(base.callDealInRate);
  });

  it('applies neutral zone threshold symmetrically', () => {
    expect(classifyQuadrant(10, -12, 15)).toBe('neutral');
    expect(classifyQuadrant(16, 5, 15)).toBe('dominant');
    expect(classifyQuadrant(16, -5, 15)).toBe('unlucky_strong');
    expect(classifyQuadrant(-16, 5, 15)).toBe('lucky_weak');
    expect(classifyQuadrant(-16, -5, 15)).toBe('slump');
  });
});
