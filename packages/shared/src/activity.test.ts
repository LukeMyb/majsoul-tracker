import { describe, expect, it } from 'vitest';
import { aggregateActivity } from './activity.js';
import { getJstDateParts } from './date.js';
import type { MatchRecord } from './schemas.js';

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
  gameType: 'pl3' | 'pl4' = 'pl4',
): MatchRecord {
  const startTime = jstUnixSec(dateJst, hour);
  return {
    uuid,
    gameType,
    startTime,
    endTime: startTime + 1200,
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

  it('computes KPI summary, weekday, hour, time slot, and daily game order for pl4', () => {
    // 2026-05-04 = Mon, 2026-05-05 = Tue, 2026-05-07 = Thu (streak: 2 days)
    const matches: MatchRecord[] = [
      // Mon: 7 games (tests 6+ bucket)
      makeMatch('m1', '2026-05-04', 1, 1, 100),
      makeMatch('m2', '2026-05-04', 8, 2, 30),
      makeMatch('m3', '2026-05-04', 14, 3, -20),
      makeMatch('m4', '2026-05-04', 20, 4, -120),
      makeMatch('m5', '2026-05-04', 21, 1, 100),
      makeMatch('m6', '2026-05-04', 22, 4, -120),
      makeMatch('m7', '2026-05-04', 23, 3, -10),
      // Tue: 1 game
      makeMatch('t1', '2026-05-05', 20, 1, 90),
      // Thu: 1 game
      makeMatch('th1', '2026-05-07', 21, 2, 40),
    ];

    const res = aggregateActivity('pl4', matches);

    expect(res.summary.totalMatches).toBe(9);
    expect(res.summary.activeDays).toBe(3);
    expect(res.summary.avgMatchesPerActiveDay).toBeCloseTo(3);
    expect(res.summary.maxMatchesInDay).toBe(7);
    expect(res.summary.maxMatchesDate).toBe('2026-05-04');
    expect(res.summary.longestStreakDays).toBe(2);

    // Weekday: Mon (index 0) has 7 matches
    const mon = res.byWeekday[0]!;
    expect(mon.key).toBe('mon');
    expect(mon.matchCount).toBe(7);
    expect(mon.rankCounts).toEqual([2, 1, 2, 2]);
    expect(mon.avgRank).toBeCloseTo((1 + 2 + 3 + 4 + 1 + 4 + 3) / 7);
    expect(mon.topRate).toBeCloseTo(2 / 7);
    expect(mon.lastAvoidRate).toBeCloseTo(5 / 7);
    expect(mon.totalGradingScore).toBe(-40);

    // Hour 20: m4 (rank 4) + t1 (rank 1)
    const hour20 = res.byHour[20]!;
    expect(hour20.matchCount).toBe(2);
    expect(hour20.avgRank).toBeCloseTo(2.5);
    expect(hour20.totalGradingScore).toBe(-30);

    // Time slots: late_night(1), morning(1), afternoon(1), evening(6)
    expect(res.byTimeSlot.map((s) => s.matchCount)).toEqual([1, 1, 1, 6]);

    // Daily order: 1st has 3 (m1, t1, th1), 2nd..5th have 1 each, 6+ has 2 (m6, m7)
    expect(res.byDailyGameOrder.map((b) => b.matchCount)).toEqual([3, 1, 1, 1, 1, 2]);
    const firstGame = res.byDailyGameOrder[0]!;
    expect(firstGame.avgRank).toBeCloseTo((1 + 1 + 2) / 3);
    const sixthPlus = res.byDailyGameOrder[5]!;
    expect(sixthPlus.avgRank).toBeCloseTo((4 + 3) / 2);
  });

  it('computes rankCounts length 3 and lastAvoidRate for pl3', () => {
    const matches: MatchRecord[] = [
      makeMatch('p1', '2026-05-04', 20, 1, 100, 'pl3'),
      makeMatch('p2', '2026-05-04', 21, 3, -100, 'pl3'),
    ];
    const res = aggregateActivity('pl3', matches);
    const mon = res.byWeekday[0]!;
    expect(mon.rankCounts).toEqual([1, 0, 1]);
    expect(mon.lastAvoidRate).toBeCloseTo(0.5);
  });
});
