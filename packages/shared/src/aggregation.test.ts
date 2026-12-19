import { describe, expect, it } from 'vitest';
import {
  aggregateExtendedStats,
  aggregateMatches,
  allocateIntegerCounts,
  diffNullable,
  scaleExtendedStats,
} from './aggregation.js';
import { formatLevelLabel, getLevelPtSpec } from './constants.js';
import { extractPlayerLevel, extractPlayerResult } from './schemas.js';
import type { PlayerExtendedStats, PlayerRecord } from './schemas.js';

describe('extractPlayerResult', () => {
  it('calculates rank by descending score with seat tie-breaker (pl4)', () => {
    const record: PlayerRecord = {
      modeId: 9,
      uuid: 'test-uuid-pl4',
      startTime: 1700000000,
      endTime: 1700001000,
      players: [
        { accountId: 1, nickname: 'A', level: 10301, score: 30000, gradingScore: 50 },
        { accountId: 2, nickname: 'B', level: 10301, score: 30000, gradingScore: 20 },
        { accountId: 3, nickname: 'C', level: 10301, score: 25000, gradingScore: -10 },
        { accountId: 4, nickname: 'D', level: 10301, score: 15000, gradingScore: -60 },
      ],
    };

    expect(extractPlayerResult(record, 1)).toEqual({ rank: 1, score: 30000, gradingScore: 50 });
    expect(extractPlayerResult(record, 2)).toEqual({ rank: 2, score: 30000, gradingScore: 20 });
    expect(extractPlayerResult(record, 3)).toEqual({ rank: 3, score: 25000, gradingScore: -10 });
    expect(extractPlayerResult(record, 4)).toEqual({ rank: 4, score: 15000, gradingScore: -60 });
    expect(extractPlayerResult(record, 999)).toBeNull();
  });

  it('calculates rank for pl3 correctly', () => {
    const record: PlayerRecord = {
      modeId: 24,
      uuid: 'test-uuid-pl3',
      startTime: 1700000000,
      endTime: 1700001000,
      players: [
        { accountId: 10, nickname: 'A', level: 20401, score: 23300, gradingScore: -191 },
        { accountId: 20, nickname: 'B', level: 20401, score: 34800, gradingScore: 0 },
        { accountId: 30, nickname: 'C', level: 20402, score: 46900, gradingScore: 187 },
      ],
    };

    expect(extractPlayerResult(record, 30)).toEqual({ rank: 1, score: 46900, gradingScore: 187 });
    expect(extractPlayerResult(record, 20)).toEqual({ rank: 2, score: 34800, gradingScore: 0 });
    expect(extractPlayerResult(record, 10)).toEqual({ rank: 3, score: 23300, gradingScore: -191 });
  });
});

describe('aggregateMatches', () => {
  it('handles empty matches without division by zero', () => {
    const pl4 = aggregateMatches('pl4', []);
    expect(pl4.matchCount).toBe(0);
    expect(pl4.rankCounts).toEqual([0, 0, 0, 0]);
    expect(pl4.rankRates).toEqual([null, null, null, null]);
    expect(pl4.avgRank).toBeNull();
    expect(pl4.bustRate).toBeNull();
    expect(pl4.totalGradingScore).toBe(0);

    const pl3 = aggregateMatches('pl3', []);
    expect(pl3.rankCounts).toEqual([0, 0, 0]);
    expect(pl3.rankRates).toEqual([null, null, null]);
  });

  it('aggregates pl4 matches accurately', () => {
    const result = aggregateMatches('pl4', [
      { rank: 1, score: 45000, gradingScore: 100 },
      { rank: 2, score: 31000, gradingScore: 30 },
      { rank: 3, score: 18000, gradingScore: -20 },
      { rank: 4, score: -2000, gradingScore: -120 },
    ]);

    expect(result.matchCount).toBe(4);
    expect(result.rankCounts).toEqual([1, 1, 1, 1]);
    expect(result.rankRates).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(result.avgRank).toBeCloseTo(2.5);
    expect(result.topRate).toBeCloseTo(0.25);
    expect(result.rentaiRate).toBeCloseTo(0.5);
    expect(result.lastAvoidRate).toBeCloseTo(0.75);
    expect(result.bustRate).toBeCloseTo(0.25);
    expect(result.avgScore).toBeCloseTo(23000);
    expect(result.maxScore).toBe(45000);
    expect(result.minScore).toBe(-2000);
    expect(result.totalGradingScore).toBe(-10);
  });

  it('aggregates pl3 matches accurately', () => {
    const result = aggregateMatches('pl3', [
      { rank: 1, score: 55000, gradingScore: 180 },
      { rank: 1, score: 42000, gradingScore: 160 },
      { rank: 3, score: -1500, gradingScore: -200 },
    ]);

    expect(result.matchCount).toBe(3);
    expect(result.rankCounts).toEqual([2, 0, 1]);
    expect(result.avgRank).toBeCloseTo(5 / 3);
    expect(result.topRate).toBeCloseTo(2 / 3);
    expect(result.rentaiRate).toBeCloseTo(2 / 3);
    expect(result.lastAvoidRate).toBeCloseTo(2 / 3);
    expect(result.bustRate).toBeCloseTo(1 / 3);
    expect(result.totalGradingScore).toBe(140);
  });
});

describe('aggregateExtendedStats', () => {
  it('handles empty list safely', () => {
    const res = aggregateExtendedStats([]);
    expect(res.roundCount).toBe(0);
    expect(res.winRate).toBeNull();
    expect(res.avgWinScore).toBeNull();
    expect(res.maxRepeatDealer).toBeNull();
    expect(res.riichiWinCount).toBe(0);
  });

  it('computes weighted averages across multiple days with different denominators', () => {
    const day1: PlayerExtendedStats = {
      count: 10,
      和牌率: 0.2, // 2 wins
      放铳率: 0.1, // 1 deal-in
      立直率: 0.2, // 2 riichis
      副露率: 0.2, // 2 calls
      流局率: 0.2, // 2 draws
      平均打点: 8000,
      自摸率: 0.5,
      平均铳点: 6000,
      立直后和牌率: 0.5, // 1 riichi win
      立直和了: 1,
      一发率: 1.0,
      副露后和牌率: 0.5,
      流听率: 0.5,
      最大连庄: 2,
      最大累计番数: 5,
    };

    const day2: PlayerExtendedStats = {
      count: 30,
      和牌率: 0.4, // 12 wins
      放铳率: 0.1, // 3 deal-ins
      立直率: 0.4, // 12 riichis
      副露率: 0.1, // 3 calls
      流局率: 0.1, // 3 draws
      平均打点: 4500,
      自摸率: 0.25,
      平均铳点: 10000,
      立直后和牌率: 0.25, // 3 riichi wins
      立直和了: 3,
      一发率: 0.0,
      副露后和牌率: 0.0,
      流听率: 1.0,
      最大连庄: 4,
      最大累计番数: 8,
    };

    const res = aggregateExtendedStats([day1, day2]);

    // Total rounds = 40
    expect(res.roundCount).toBe(40);
    // Win rate = (2 + 12) / 40 = 0.35
    expect(res.winRate).toBeCloseTo(0.35);
    // Deal-in rate = (1 + 3) / 40 = 0.1
    expect(res.dealInRate).toBeCloseTo(0.1);
    // Avg win score = (8000*2 + 4500*12) / 14 = 70000 / 14 = 5000
    expect(res.avgWinScore).toBeCloseTo(5000);
    // Tsumo rate = (0.5*2 + 0.25*12) / 14 = 4 / 14
    expect(res.tsumoRate).toBeCloseTo(4 / 14);
    // Avg deal-in score = (6000*1 + 10000*3) / 4 = 9000
    expect(res.avgDealInScore).toBeCloseTo(9000);
    // Riichi win rate = (0.5*2 + 0.25*12) / 14 = 4 / 14
    expect(res.riichiWinRate).toBeCloseTo(4 / 14);
    // Ippatsu rate (weighted by riichi wins: 1 and 3) = (1.0*1 + 0.0*3) / 4 = 0.25
    expect(res.ippatsuRate).toBeCloseTo(0.25);
    // Call win rate (weighted by calls: 2 and 3) = (0.5*2 + 0.0*3) / 5 = 0.2
    expect(res.callWinRate).toBeCloseTo(0.2);
    // Draw tenpai rate (weighted by draws: 2 and 3) = (0.5*2 + 1.0*3) / 5 = 0.8
    expect(res.drawTenpaiRate).toBeCloseTo(0.8);
    // Counts & Max
    expect(res.riichiWinCount).toBe(4);
    expect(res.maxRepeatDealer).toBe(4);
    expect(res.maxHan).toBe(8);
  });

  it('treats null/undefined rate metrics as 0 when denominator > 0 and keeps null when denominator = 0', () => {
    const dayWithNulls: PlayerExtendedStats = {
      count: 20,
      和牌率: 0.1, // estWins = 2
      自摸率: null, // 0 tsumo out of 2 wins -> 0
      平均打点: null, // non-rate metric: skipped
      一发率: null, // estRiichiWins = 0 -> skipped
      副露后流局率: null, // estCalls = 0 -> skipped
      最大连庄: 1,
    };
    const dayWithValues: PlayerExtendedStats = {
      count: 20,
      和牌率: 0.2, // estWins = 4
      自摸率: 0.5, // 2 tsumos out of 4 wins
      平均打点: 6000,
      一发率: null,
      最大连庄: 3,
    };

    const res = aggregateExtendedStats([dayWithNulls, dayWithValues]);
    expect(res.roundCount).toBe(40);
    // (0 * 2 + 0.5 * 4) / (2 + 4) = 2 / 6
    expect(res.tsumoRate).toBeCloseTo(1 / 3);
    // Non-rate metric (平均打点) skips null days rather than treating as 0
    expect(res.avgWinScore).toBeCloseTo(6000);
    // Denominator is 0 across all days -> remains null
    expect(res.ippatsuRate).toBeNull();
    expect(res.callDrawRate).toBeNull();
    expect(res.maxRepeatDealer).toBe(3);
  });

  it('treats daily null as 0 for all zero-as-null rate metrics when denominator > 0', () => {
    const dayWithEvents: PlayerExtendedStats = {
      count: 20,
      和牌率: 0.3,
      放铳率: 0.1, // estDealIns = 2
      立直率: 0.25, // estRiichis = 5
      副露率: 0.2, // estCalls = 4
      流局率: 0.1, // estDraws = 2
      立直和了: 4,
      一发率: 0.25,
      里宝率: 0.5,
      被炸率: 0.2,
      先制率: 0.8,
      被追率: 0.4,
      放铳时立直率: 0.5,
      副露后放铳率: 0.25,
      副露后和牌率: 0.5,
      流听率: 0.5,
    };
    const dayWithNullZeros: PlayerExtendedStats = {
      count: 20,
      和牌率: 0.3,
      放铳率: 0.1, // estDealIns = 2
      立直率: 0.25, // estRiichis = 5
      副露率: 0.2, // estCalls = 4
      流局率: 0.1, // estDraws = 2
      立直和了: 4,
      一发率: null,
      里宝率: null,
      被炸率: null,
      先制率: null,
      被追率: null,
      放铳时立直率: null,
      副露后放铳率: null,
      副露后和牌率: null,
      流听率: null,
    };

    const res = aggregateExtendedStats([dayWithEvents, dayWithNullZeros]);
    expect(res.ippatsuRate).toBeCloseTo(0.125);
    expect(res.uraDoraRate).toBeCloseTo(0.25);
    expect(res.blownRate).toBeCloseTo(0.1);
    expect(res.firstRiichiRate).toBeCloseTo(0.4);
    expect(res.chasedRiichiRate).toBeCloseTo(0.2);
    expect(res.dealInWhileRiichiRate).toBeCloseTo(0.25);
    expect(res.callDealInRate).toBeCloseTo(0.125);
    expect(res.callWinRate).toBeCloseTo(0.25);
    expect(res.drawTenpaiRate).toBeCloseTo(0.25);
  });

  it('fills null point efficiency metrics as 0 when wins or deal-ins are 0', () => {
    const zeroDealInDay: PlayerExtendedStats = {
      count: 10,
      和牌率: 0.3,
      放铳率: null,
      打点效率: 2000,
      铳点损失: null,
      净打点效率: null,
    };
    const zeroWinDay: PlayerExtendedStats = {
      count: 10,
      和牌率: null,
      放铳率: 0.2,
      打点效率: null,
      铳点损失: 1600,
      净打点效率: null,
    };
    const normalDay: PlayerExtendedStats = {
      count: 20,
      和牌率: 0.25,
      放铳率: 0.1,
      打点效率: 1500,
      铳点损失: 600,
      净打点效率: 900,
    };

    const res = aggregateExtendedStats([zeroDealInDay, zeroWinDay, normalDay]);
    // avgPointEfficiency = (2000*10 + 0*10 + 1500*20) / 40 = 1250
    expect(res.avgPointEfficiency).toBeCloseTo(1250);
    // dealInPointLoss = (0*10 + 1600*10 + 600*20) / 40 = 700
    expect(res.dealInPointLoss).toBeCloseTo(700);
    // netPointEfficiency = (2000*10 + (-1600)*10 + 900*20) / 40 = 550
    expect(res.netPointEfficiency).toBeCloseTo(550);
  });

  it('scales partial-day counts consistently with roundCount and weighted denominators', () => {
    const dayStats: PlayerExtendedStats = {
      count: 45,
      和牌率: 15 / 45,
      放铳率: 9 / 45,
      立直率: 7 / 45,
      副露率: 19 / 45,
      立直和了: 4,
      副露和了: 9,
      默听和了: 2,
      放铳至立直: 5,
      放铳至副露: 4,
      放铳至默听: null,
      一发率: 0.25,
    };

    const scaled = scaleExtendedStats(dayStats, 1 / 5, { minCount: 1 });
    expect(scaled.count).toBe(9);

    const singleRes = aggregateExtendedStats([scaled]);
    expect(singleRes.roundCount).toBe(9);
    expect(singleRes.riichiWinCount).toBe(1);
    expect(singleRes.callWinCount).toBe(2);
    expect(singleRes.damaWinCount).toBe(0);
    expect(singleRes.riichiWinCount + singleRes.callWinCount + singleRes.damaWinCount).toBe(
      Math.round(singleRes.roundCount * singleRes.winRate!),
    );
    expect(singleRes.dealInToRiichiCount).toBe(1);
    expect(singleRes.dealInToCallCount).toBe(1);
    expect(singleRes.dealInToDamaCount).toBe(0);
    expect(
      singleRes.dealInToRiichiCount + singleRes.dealInToCallCount + singleRes.dealInToDamaCount,
    ).toBe(Math.round(singleRes.roundCount * singleRes.dealInRate!));

    // scaledCount の丸めによる実効局数比 (10/48) と rate*roundCount が一致することを確認
    const roundedDay: PlayerExtendedStats = {
      count: 48,
      放铳率: 12 / 48, // 0.25 -> 10局 * 0.25 = 2.5 -> round 3
      放铳至立直: 4,
      放铳至副露: 4,
      放铳至默听: 4,
    };
    const roundedScaled = scaleExtendedStats(roundedDay, 1 / 5, { minCount: 1 });
    expect(roundedScaled.count).toBe(10);
    const roundedRes = aggregateExtendedStats([roundedScaled]);
    expect(
      roundedRes.dealInToRiichiCount + roundedRes.dealInToCallCount + roundedRes.dealInToDamaCount,
    ).toBe(Math.round(roundedRes.roundCount * roundedRes.dealInRate!));

    // 部分日と通常日の合算時に、部分日の立直和了ウェイトが過大にならないことを確認
    const fullDay: PlayerExtendedStats = {
      count: 10,
      立直和了: 4,
      一发率: 1.0,
    };
    const combined = aggregateExtendedStats([scaled, fullDay]);
    // scaled の立直和了ウェイト = 4 * (9/45) = 0.8, fullDay = 4.0 -> (0.25*0.8 + 1.0*4.0) / 4.8 = 4.2 / 4.8 = 0.875
    expect(combined.ippatsuRate).toBeCloseTo(4.2 / 4.8);
    expect(combined.riichiWinCount).toBe(5);
  });
});

describe('allocateIntegerCounts', () => {
  it('preserves exact integers and distributes fractional counts using largest remainder', () => {
    expect(allocateIntegerCounts([4, 9, 2])).toEqual([4, 9, 2]);
    expect(allocateIntegerCounts([0.8, 1.8, 0.4])).toEqual([1, 2, 0]);
    expect(allocateIntegerCounts([0.4, 0.2, 0.2])).toEqual([1, 0, 0]);
    expect(allocateIntegerCounts([0.6, 0.6, 0.6])).toEqual([1, 1, 0]);
    expect(allocateIntegerCounts([0.5, 0, 0.5, 0])).toEqual([1, 0, 0, 0]);
  });
});

describe('diffNullable', () => {
  it('returns b - a or null when either side is null', () => {
    expect(diffNullable(1.5, 2.0)).toBeCloseTo(0.5);
    expect(diffNullable(null, 2.0)).toBeNull();
    expect(diffNullable(1.5, null)).toBeNull();
  });
});

describe('formatLevelLabel', () => {
  it('formats pl4 and pl3 Mahjong Soul level IDs into Japanese rank labels', () => {
    expect(formatLevelLabel(10101)).toBe('初心1');
    expect(formatLevelLabel(10202)).toBe('雀士2');
    expect(formatLevelLabel(20303)).toBe('雀傑3');
    expect(formatLevelLabel(20401)).toBe('雀豪1');
    expect(formatLevelLabel(20402)).toBe('雀豪2');
    expect(formatLevelLabel(10503)).toBe('雀聖3');
    expect(formatLevelLabel(10601)).toBe('魂天');
    expect(formatLevelLabel(20701)).toBe('魂天Lv1');
    expect(formatLevelLabel(20715)).toBe('魂天Lv15');
    expect(formatLevelLabel(null)).toBeNull();
    expect(formatLevelLabel(undefined)).toBeNull();
    expect(formatLevelLabel(0)).toBeNull();
  });
});

describe('extractPlayerLevel', () => {
  it('extracts the matching player level from rawJson and returns null safely otherwise', () => {
    const rawJson = JSON.stringify({
      players: [
        { accountId: 10, level: 20401 },
        { accountId: 20, level: 20402 },
      ],
    });
    expect(extractPlayerLevel(rawJson, 10)).toBe(20401);
    expect(extractPlayerLevel(rawJson, 20)).toBe(20402);
    expect(extractPlayerLevel(rawJson, 999)).toBeNull();
    expect(extractPlayerLevel('{}', 10)).toBeNull();
    expect(extractPlayerLevel('invalid-json', 10)).toBeNull();
    expect(extractPlayerLevel(undefined, 10)).toBeNull();
  });
});

describe('getLevelPtSpec', () => {
  it('returns continuous origin offsets across promotion thresholds', () => {
    const ketsu3 = getLevelPtSpec(20303)!;
    const gou1 = getLevelPtSpec(20401)!;
    const gou2 = getLevelPtSpec(20402)!;
    const sei3 = getLevelPtSpec(10503)!;
    const kon1 = getLevelPtSpec(10701)!;
    const kon2 = getLevelPtSpec(10702)!;

    expect(ketsu3.originPt + ketsu3.maxPt).toBe(gou1.originPt + gou1.initPt);
    expect(gou1.originPt + gou1.maxPt).toBe(gou2.originPt + gou2.initPt);
    expect(sei3.originPt + sei3.maxPt).toBe(kon1.originPt + kon1.initPt);
    expect(kon1.originPt + kon1.maxPt).toBe(kon2.originPt + kon2.initPt);
    expect(getLevelPtSpec(null)).toBeNull();
  });
});
