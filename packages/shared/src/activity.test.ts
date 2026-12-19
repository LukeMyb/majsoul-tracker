import { describe, expect, it } from 'vitest';
import {
  aggregateActivity,
  DEFAULT_SESSION_GAP_MINUTES,
  estimateSessionGap,
  evaluateAvgRankSignificance,
  evaluateEfficiencySignificance,
  evaluateRateSignificance,
} from './activity.js';
import { getJstDateParts } from './date.js';
import type { MatchRecord, PlayerExtendedStats } from './schemas.js';

function jstUnixSec(dateJst: string, hour: number, minute = 0): number {
  const [y, m, d] = dateJst.split('-').map(Number);
  // JST = UTC + 9h -> UTC = JST - 9h
  return Math.floor(Date.UTC(y!, m! - 1, d!, hour - 9, minute, 0) / 1000);
}

function makeMatch(
  uuid: string,
  dateJst: string,
  hour: number,
  rank: number,
  gradingScore: number,
  options: { gameType?: 'pl3' | 'pl4'; minute?: number; durationMin?: number } = {},
): MatchRecord {
  const { gameType = 'pl4', minute = 0, durationMin = 20 } = options;
  const startTime = jstUnixSec(dateJst, hour, minute);
  return {
    uuid,
    gameType,
    startTime,
    endTime: startTime + durationMin * 60,
    dateJst,
    modeId: gameType === 'pl4' ? 12 : 24,
    rank,
    score: 25000,
    gradingScore,
  };
}

describe('getJstDateParts', () => {
  it('converts unix seconds across midnight UTC/JST boundary accurately', () => {
    // 2026-05-04 (Mon) 01:30 JST = 2026-05-03 16:30 UTC
    const ts = jstUnixSec('2026-05-04', 1, 30);
    const parts = getJstDateParts(ts);
    expect(parts.dateJst).toBe('2026-05-04');
    expect(parts.dayOfWeek).toBe(1); // Monday
    expect(parts.hour).toBe(1);
  });
});

describe('aggregateActivity', () => {
  it('returns empty summary when no matches exist', () => {
    const res = aggregateActivity('pl4', []);
    expect(res.sessionGapMinutes).toBe(DEFAULT_SESSION_GAP_MINUTES);
    expect(res.summary).toEqual({
      totalMatches: 0,
      activeDays: 0,
      avgMatchesPerActiveDay: null,
      maxMatchesInDay: 0,
      maxMatchesDate: null,
      longestStreakDays: 0,
    });
    expect(res.byWeekday).toHaveLength(7);
    expect(res.byHour).toHaveLength(24);
    expect(res.byTimeSlot).toHaveLength(4);
    expect(res.byDailyGameOrder).toHaveLength(6);
    expect(res.byWeekday[0]?.avgRank).toBeNull();
  });

  it('computes KPI summary, weekday, hour, time slot, and session-based consecutive order for pl4', () => {
    // 2026-05-04 = Mon, 2026-05-05 = Tue, 2026-05-07 = Thu (streak: 2 days)
    const matches: MatchRecord[] = [
      // Mon: 朝・昼は数時間空いているので別セッション（それぞれ1戦目）
      makeMatch('m1', '2026-05-04', 1, 1, 100), // 01:00-01:20 -> 1戦目
      makeMatch('m2', '2026-05-04', 8, 2, 30), // 08:00-08:20 -> 1戦目（間隔 > 60分）
      makeMatch('m3', '2026-05-04', 14, 3, -20), // 14:00-14:20 -> 1戦目（間隔 > 60分）
      // Mon夜〜Tue深夜: 60分以内の連続7戦（日付跨ぎも含めて連戦継続）
      makeMatch('s1', '2026-05-04', 20, 4, -120, { minute: 0 }), // 20:00-20:20 -> 1戦目
      makeMatch('s2', '2026-05-04', 20, 1, 100, { minute: 30 }), // 20:30-20:50 -> 2戦目
      makeMatch('s3', '2026-05-04', 21, 2, 30, { minute: 10 }), // 21:10-21:30 -> 3戦目
      makeMatch('s4', '2026-05-04', 22, 3, -20, { minute: 0 }), // 22:00-22:20 -> 4戦目
      makeMatch('s5', '2026-05-04', 23, 2, 20, { minute: 0 }), // 23:00-23:20 -> 5戦目
      makeMatch('s6', '2026-05-04', 23, 4, -120, { minute: 35 }), // 23:35-23:55 -> 6戦目+
      makeMatch('s7', '2026-05-05', 0, 3, -10, { minute: 15 }), // 翌00:15-00:35 -> 6戦目+（日付跨ぎ継続）
      // Thu: 1戦
      makeMatch('th1', '2026-05-07', 21, 2, 40), // 1戦目
    ];

    const res = aggregateActivity('pl4', matches);

    expect(res.summary.totalMatches).toBe(11);
    expect(res.summary.activeDays).toBe(3);
    expect(res.summary.avgMatchesPerActiveDay).toBeCloseTo(11 / 3);
    expect(res.summary.maxMatchesInDay).toBe(9);
    expect(res.summary.maxMatchesDate).toBe('2026-05-04');
    expect(res.summary.longestStreakDays).toBe(2);

    // Weekday: Mon (index 0) has 9 matches
    const mon = res.byWeekday[0]!;
    expect(mon.key).toBe('mon');
    expect(mon.matchCount).toBe(9);
    expect(mon.rankCounts).toEqual([2, 3, 2, 2]);

    // Hour 20: s1 (rank 4) + s2 (rank 1)
    const hour20 = res.byHour[20]!;
    expect(hour20.matchCount).toBe(2);
    expect(hour20.avgRank).toBeCloseTo(2.5);
    expect(hour20.totalGradingScore).toBe(-20);

    // Time slots: late_night(m1, s7=2), morning(m2=1), afternoon(m3=1), evening(s1..s6, th1=7)
    expect(res.byTimeSlot.map((s) => s.matchCount)).toEqual([2, 1, 1, 7]);

    // Session consecutive order:
    // 1戦目: m1, m2, m3, s1, th1 (5)
    // 2戦目: s2 (1), 3戦目: s3 (1), 4戦目: s4 (1), 5戦目: s5 (1)
    // 6戦目+: s6, s7 (2)
    expect(res.byDailyGameOrder.map((b) => b.matchCount)).toEqual([5, 1, 1, 1, 1, 2]);
    expect(res.bySessionOrderCompact.map((b) => b.matchCount)).toEqual([5, 1, 1, 4]);
    expect(res.sessionMental.firstMatch.matchCount).toBe(5);
    expect(res.sessionMental.continued.matchCount).toBe(6);
    expect(res.byDailyGameOrder[0]!.avgRank).toBeCloseTo((1 + 2 + 3 + 4 + 2) / 5);
    expect(res.byDailyGameOrder[5]!.avgRank).toBeCloseTo((4 + 3) / 2);
  });

  it('computes rankCounts length 3 and lastAvoidRate for pl3', () => {
    const matches: MatchRecord[] = [
      makeMatch('p1', '2026-05-04', 20, 1, 100, { gameType: 'pl3' }),
      makeMatch('p2', '2026-05-04', 21, 3, -100, { gameType: 'pl3' }),
    ];
    const res = aggregateActivity('pl3', matches);
    const mon = res.byWeekday[0]!;
    expect(mon.rankCounts).toEqual([1, 0, 1]);
    expect(mon.lastAvoidRate).toBeCloseTo(0.5);
    // 20:00-20:20 -> 21:00-21:20 (gap = 40 min <= 60 min -> 2戦目)
    expect(res.sessionGapMode).toBe('fallback');
    expect(res.byDailyGameOrder[0]!.matchCount).toBe(1);
    expect(res.byDailyGameOrder[1]!.matchCount).toBe(1);
  });

  it('computes post-rank continueRate, bustRate, lastRate, and session balance performance', () => {
    const matches: MatchRecord[] = [
      // Session 1: 1着(+100) -> 3着(飛び, -120) -> 1着(+100)
      { ...makeMatch('a1', '2026-05-04', 20, 1, 100, { gameType: 'pl3', minute: 0 }), score: 45000 },
      { ...makeMatch('a2', '2026-05-04', 20, 3, -120, { gameType: 'pl3', minute: 30 }), score: -2000 },
      { ...makeMatch('a3', '2026-05-04', 21, 1, 100, { gameType: 'pl3', minute: 0 }), score: 42000 },
      // Session 2 (翌日で別セッション): 1着(+80) -> 終了
      { ...makeMatch('b1', '2026-05-05', 20, 1, 80, { gameType: 'pl3', minute: 0 }), score: 40000 },
    ];

    const res = aggregateActivity('pl3', matches, { sessionGapMinutes: 60 });

    // 前戦1着: a1(続行->a2) と a3(非続行->b1) の計2回（末尾b1は除外） -> 継続率 50%
    const after1 = res.sessionMental.byPrevRank[0]!;
    expect(after1.prevRank).toBe(1);
    expect(after1.totalOccurrences).toBe(2);
    expect(after1.continuedCount).toBe(1);
    expect(after1.continueRate).toBeCloseTo(0.5);
    expect(after1.avgRank).toBeCloseTo(3);
    expect(after1.lastRate).toBeCloseTo(1);
    expect(after1.bustRate).toBeCloseTo(1);

    // 前戦3着: a2(続行->a3) の1回 -> 継続率 100%, 次戦は1着・飛び0
    const after3 = res.sessionMental.byPrevRank[2]!;
    expect(after3.totalOccurrences).toBe(1);
    expect(after3.continuedCount).toBe(1);
    expect(after3.continueRate).toBeCloseTo(1);
    expect(after3.avgRank).toBeCloseTo(1);
    expect(after3.bustRate).toBeCloseTo(0);

    // セッション累計収支別:
    // a2開始前の累計pt = +100 -> plusバケットにa2(3着, 飛び)が入る
    // a3開始前の累計pt = +100 - 120 = -20 -> minusバケットにa3(1着)が入る
    const plus = res.sessionMental.bySessionBalance[0]!;
    const minus = res.sessionMental.bySessionBalance[1]!;
    expect(plus.key).toBe('plus');
    expect(plus.matchCount).toBe(1);
    expect(plus.lastRate).toBeCloseTo(1);
    expect(plus.bustRate).toBeCloseTo(1);
    expect(minus.key).toBe('minus');
    expect(minus.matchCount).toBe(1);
    expect(minus.avgRank).toBeCloseTo(1);
    expect(minus.bustRate).toBeCloseTo(0);
  });

  it('aggregates match-level non-riichi deal-in rate and net point efficiency across buckets and overall', () => {
    const matches: MatchRecord[] = [
      // 20:00 (1戦目): 10局、放銃2回うち立直時放銃1回 -> 非立直放銃1回 (10%)、調整打点効率 +800
      makeMatch('st1', '2026-05-04', 20, 1, 100, { gameType: 'pl3', minute: 0 }),
      // 20:30 (2戦目, 1着後続行): 10局、無放銃 (null) -> 非立直放銃0回 (0%)、打点効率 +1200 / 銃点損失 null -> 調整打点効率 +1200
      makeMatch('st2', '2026-05-04', 20, 2, 0, { gameType: 'pl3', minute: 30 }),
      // 01:00翌日 (1戦目, 深夜): 10局、放銃3回うち立直時放銃null(0回) -> 非立直放銃3回 (30%)、調整打点効率 -400
      makeMatch('st3', '2026-05-05', 1, 3, -100, { gameType: 'pl3', minute: 0 }),
    ];

    const statsMap = new Map<string, PlayerExtendedStats>([
      [
        'st1',
        {
          count: 10,
          和牌率: 0.3,
          放铳率: 0.2,
          放铳时立直率: 0.5,
          打点效率: 2000,
          铳点损失: 1200,
          净打点效率: 800,
          平均打点: 6667,
          平均铳点: 6000,
          立直率: 0.2,
          副露率: 0.3,
          副露后放铳率: 0.1,
        },
      ],
      [
        'st2',
        {
          count: 10,
          和牌率: 0.2,
          放铳率: null,
          放铳时立直率: null,
          打点效率: 1200,
          铳点损失: null,
          净打点效率: null,
          平均打点: 6000,
          平均铳点: null,
          立直率: 0.1,
          副露率: 0.4,
          副露后放铳率: null,
        },
      ],
      [
        'st3',
        {
          count: 10,
          和牌率: 0.1,
          放铳率: 0.3,
          放铳时立直率: null,
          打点效率: 600,
          铳点损失: 1000,
          净打点效率: -400,
          平均打点: 6000,
          平均铳点: 3333,
          立直率: 0.2,
          副露率: 0.5,
          副露后放铳率: 0.4,
        },
      ],
    ]);

    const res = aggregateActivity('pl3', matches, {
      sessionGapMinutes: 60,
      matchStatsByUuid: statsMap,
    });

    // overall: 30局、非立直放銃 = 1 + 0 + 3 = 4回 -> 4/30
    expect(res.overall.statsMatchCount).toBe(3);
    expect(res.overall.roundCount).toBe(30);
    expect(res.overall.nonRiichiDealInRate).toBeCloseTo(4 / 30);
    expect(res.overall.netPointEfficiency).toBeCloseTo((800 + 1200 - 400) / 3);
    expect(res.overall.winRate).toBeCloseTo(0.2);
    expect(res.overall.callRate).toBeCloseTo(0.4);

    // 2戦目 (st2のみ、無放銃) -> nonRiichiDealInRate は null ではなく 0 になる
    const order2 = res.byDailyGameOrder[1]!;
    expect(order2.statsMatchCount).toBe(1);
    expect(order2.roundCount).toBe(10);
    expect(order2.nonRiichiDealInRate).toBe(0);
    expect(order2.netPointEfficiency).toBeCloseTo(1200);

    // 時間帯: 深夜 (st3) と 夜 (st1 + st2)
    const lateNight = res.byTimeSlot[0]!;
    expect(lateNight.nonRiichiDealInRate).toBeCloseTo(0.3);
    expect(lateNight.netPointEfficiency).toBeCloseTo(-400);

    const evening = res.byTimeSlot[3]!;
    expect(evening.nonRiichiDealInRate).toBeCloseTo(1 / 20);
    expect(evening.netPointEfficiency).toBeCloseTo(1000);

    // 前戦1着後の続行 (st2)
    const after1 = res.sessionMental.byPrevRank[0]!;
    expect(after1.nonRiichiDealInRate).toBe(0);
    expect(after1.netPointEfficiency).toBeCloseTo(1200);
  });
});

describe('estimateSessionGap', () => {
  function buildSeriesWithGaps(gapsMinutes: readonly number[]): MatchRecord[] {
    const matches: MatchRecord[] = [];
    let currentStartSec = jstUnixSec('2026-05-04', 10, 0);
    const durationSec = 20 * 60;
    for (let i = 0; i <= gapsMinutes.length; i += 1) {
      matches.push({
        uuid: `g-${i}`,
        gameType: 'pl3',
        startTime: currentStartSec,
        endTime: currentStartSec + durationSec,
        dateJst: '2026-05-04',
        modeId: 24,
        rank: 1,
        score: 35000,
        gradingScore: 50,
      });
      if (i < gapsMinutes.length) {
        currentStartSec += durationSec + gapsMinutes[i]! * 60;
      }
    }
    return matches;
  }

  it('falls back to 60 minutes when fewer than 10 intra-window intervals exist', () => {
    const matches = buildSeriesWithGaps([2, 3, 5, 2, 1]);
    const res = estimateSessionGap(matches);
    expect(res.mode).toBe('fallback');
    expect(res.minutes).toBe(DEFAULT_SESSION_GAP_MINUTES);
    expect(res.sampleCount).toBe(5);
  });

  it('adapts threshold to 15 minutes for rapid consecutive play style', () => {
    const matches = buildSeriesWithGaps([1, 1, 2, 2, 3, 1, 2, 5, 1, 2, 10, 300]);
    const res = estimateSessionGap(matches);
    expect(res.mode).toBe('auto');
    expect(res.minutes).toBe(15);
    expect(res.sampleCount).toBe(11);
  });

  it('adapts threshold to 45 minutes when short breaks between matches are common', () => {
    const matches = buildSeriesWithGaps([2, 5, 10, 15, 20, 30, 35, 40, 45, 50, 60, 120]);
    const res = estimateSessionGap(matches);
    expect(res.mode).toBe('auto');
    expect(res.minutes).toBe(45);
    expect(res.sampleCount).toBe(12);
  });

  it('respects explicit sessionGapMinutes option as manual mode', () => {
    const matches = buildSeriesWithGaps([1, 1, 2, 2, 3, 1, 2, 5, 1, 2, 10]);
    const res = aggregateActivity('pl3', matches, { sessionGapMinutes: 90 });
    expect(res.sessionGapMode).toBe('manual');
    expect(res.sessionGapMinutes).toBe(90);
  });
});

describe('statistical significance helpers', () => {
  it('flags statistically significant rate difference and treats small/noisy differences as neutral', () => {
    // 1戦目(5.9%, 763局) vs 連戦(9.0%, 951局) -> independent 2標本 z検定で有意差あり (p < 0.05)
    const sig = evaluateRateSignificance({
      actual: 45 / 763,
      actualN: 763,
      reference: 86 / 951,
      referenceN: 951,
      mode: 'independent',
      direction: -1,
    });
    expect(sig?.level).toBe('significant');
    expect(sig?.tone).toBe('good');

    // 誤差範囲の差 (7.9% vs 全体7.6%, 242局 / 1714局) -> noise & neutral
    const noise = evaluateRateSignificance({
      actual: 19 / 242,
      actualN: 242,
      reference: 131 / 1714,
      referenceN: 1714,
      mode: 'subset',
      direction: -1,
    });
    expect(noise?.level).toBe('noise');
    expect(noise?.tone).toBe('neutral');

    // サンプル不足 (70局 < 80) -> insufficient & neutral
    const lowRounds = evaluateRateSignificance({
      actual: 0.3,
      actualN: 70,
      reference: 0.08,
      referenceN: 500,
      mode: 'subset',
      direction: -1,
    });
    expect(lowRounds?.level).toBe('insufficient');
    expect(lowRounds?.tone).toBe('neutral');

    // 試合数不足 (80局あっても試合数 6 < 10) -> insufficient & neutral
    const lowMatches = evaluateRateSignificance({
      actual: 0.25,
      actualN: 90,
      reference: 0.08,
      referenceN: 500,
      mode: 'subset',
      direction: -1,
      actualMatches: 6,
      referenceMatches: 50,
      minMatches: 10,
    });
    expect(lowMatches?.level).toBe('insufficient');
    expect(lowMatches?.tone).toBe('neutral');

    // 期待発生回数不足 (80局 × 5% = 4.0 < 5) -> 二項正規近似不成立のため insufficient & neutral
    const lowExpected = evaluateRateSignificance({
      actual: 0.125,
      actualN: 80,
      reference: 0.05,
      referenceN: 400,
      mode: 'subset',
      direction: -1,
      actualMatches: 10,
      referenceMatches: 50,
      minMatches: 10,
    });
    expect(lowExpected?.level).toBe('insufficient');
    expect(lowExpected?.tone).toBe('neutral');
  });

  it('evaluates efficiency and avgRank significance consistently', () => {
    const effSig = evaluateEfficiencySignificance({
      gameType: 'pl3',
      actual: 2016,
      actualRounds: 763,
      reference: 1253,
      referenceRounds: 951,
      mode: 'independent',
      actualMatches: 89,
      referenceMatches: 110,
      minMatches: 10,
    });
    expect(effSig?.level).toBe('significant');
    expect(effSig?.tone).toBe('good');

    const effLowMatches = evaluateEfficiencySignificance({
      gameType: 'pl4',
      actual: 2000,
      actualRounds: 90,
      reference: 700,
      referenceRounds: 300,
      mode: 'subset',
      actualMatches: 6,
      referenceMatches: 31,
      minMatches: 10,
    });
    expect(effLowMatches?.level).toBe('insufficient');
    expect(effLowMatches?.tone).toBe('neutral');

    const effNoise = evaluateEfficiencySignificance({
      gameType: 'pl3',
      actual: 1182,
      actualRounds: 439,
      reference: 1253,
      referenceRounds: 951,
      mode: 'subset',
    });
    expect(effNoise?.level).toBe('noise');
    expect(effNoise?.tone).toBe('neutral');

    const rankSig = evaluateAvgRankSignificance({
      gameType: 'pl3',
      actual: 1.79,
      actualMatches: 89,
      reference: 2.03,
      referenceMatches: 110,
      mode: 'independent',
    });
    expect(rankSig?.level).toBe('significant');
    expect(rankSig?.tone).toBe('good');
  });
});
