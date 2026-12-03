import { describe, expect, it } from 'vitest';
import type { BasicStatsSummary, ExtendedStatsSummary } from './aggregation.js';
import {
  buildRoomBaseline,
  buildSelfBaseline,
  classifyQuadrant,
  computeLuckSkillSnapshot,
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
    roundCount: 900,
    winRate: 0.222,
    dealInRate: 0.13,
    callRate: 0.34,
    riichiRate: 0.2,
    drawRate: 0.14,
    blownRate: 0.031,
    avgPointEfficiency: 1400,
    dealInPointLoss: 1400,
    netPointEfficiency: 0,
    avgStartingShanten: 3.37,
    avgStartingShantenDealer: 3.37,
    avgStartingShantenNonDealer: 3.37,
    avgWinScore: 6300,
    tsumoRate: 0.38,
    damaRate: 0.12,
    avgWinTurn: 12.1,
    avgDealInScore: 5250,
    dealInWhileRiichiRate: 0.23,
    dealInWhileCallRate: 0.35,
    riichiWinRate: 0.52,
    riichiDealInRate: 0.135,
    riichiNonInstantDealInRate: 0.115,
    riichiDrawRate: 0.19,
    avgRiichiTurn: 9.3,
    riichiNetScore: 2500,
    firstRiichiRate: 0.52,
    chaseRiichiRate: 0.15,
    chasedRiichiRate: 0.195,
    furitenRiichiRate: 0.03,
    riichiGoodShapeRate: 0.47,
    riichiMultiWaitRate: 0.08,
    riichiGoodShape2Rate: 0.47,
    ippatsuRate: 0.2,
    uraDoraRate: 0.305,
    riichiAvgIncome: 7700,
    riichiAvgExpense: 5700,
    callWinRate: 0.295,
    callDealInRate: 0.135,
    callDrawRate: 0.14,
    drawTenpaiRate: 0.47,
    avgBlownScore: 6500,
    riichiWinCount: 94,
    callWinCount: 90,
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
  });

  it('classifies strong skill + bad luck as unlucky_strong', () => {
    const baseline = buildRoomBaseline('pl4', [12]);
    const snapshot = computeLuckSkillSnapshot(
      'pl4',
      makeBasic({ avgRank: 2.75 }),
      makeExtended({
        dealInRate: 0.095,
        dealInWhileRiichiRate: 0.3,
        netPointEfficiency: 240,
        riichiGoodShapeRate: 0.55,
        firstRiichiRate: 0.6,
        avgStartingShanten: 3.52,
        uraDoraRate: 0.16,
        ippatsuRate: 0.1,
        riichiWinRate: 0.42,
        riichiNonInstantDealInRate: 0.16,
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
        dealInRate: 0.17,
        dealInWhileRiichiRate: 0.15,
        netPointEfficiency: -120,
        riichiGoodShapeRate: 0.36,
        avgDealInScore: 6300,
        avgStartingShanten: 3.22,
        uraDoraRate: 0.46,
        ippatsuRate: 0.34,
        riichiWinRate: 0.63,
      }),
      baseline,
    );

    expect(snapshot.skillScore).toBeLessThan(-NEUTRAL_SCORE_THRESHOLD);
    expect(snapshot.luckScore).toBeGreaterThan(NEUTRAL_SCORE_THRESHOLD);
    expect(snapshot.quadrant).toBe('lucky_weak');
    expect(snapshot.rankLuckDelta).toBeGreaterThan(0);
  });

  it('supports pl3 (sanma) benchmarks and self baseline', () => {
    const pl3Base = buildRoomBaseline('pl3', [24]);
    const basic = makeBasic({
      gameType: 'pl3',
      avgRank: 1.85,
      rankCounts: [40, 35, 25],
      rankRates: [0.4, 0.35, 0.25],
    });
    const ext = makeExtended({
      winRate: 0.32,
      dealInRate: 0.11,
      avgStartingShanten: 2.6,
      uraDoraRate: 0.4,
      ippatsuRate: 0.3,
      riichiWinRate: 0.6,
      netPointEfficiency: 350,
    });

    const roomSnap = computeLuckSkillSnapshot('pl3', basic, ext, pl3Base);
    expect(roomSnap.skillScore).toBeGreaterThan(0);
    expect(roomSnap.luckScore).toBeGreaterThan(0);

    const selfBase = buildSelfBaseline('pl3', [24], basic, ext);
    const selfSnap = computeLuckSkillSnapshot('pl3', basic, ext, selfBase);
    expect(Math.abs(selfSnap.skillScore)).toBeLessThan(1);
    expect(Math.abs(selfSnap.luckScore)).toBeLessThan(1);
    expect(selfSnap.quadrant).toBe('neutral');
  });

  it('applies neutral zone threshold symmetrically', () => {
    expect(classifyQuadrant(10, -12, 15)).toBe('neutral');
    expect(classifyQuadrant(16, 5, 15)).toBe('dominant');
    expect(classifyQuadrant(16, -5, 15)).toBe('unlucky_strong');
    expect(classifyQuadrant(-16, 5, 15)).toBe('lucky_weak');
    expect(classifyQuadrant(-16, -5, 15)).toBe('slump');
  });
});
