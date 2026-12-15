import { describe, expect, it } from 'vitest';
import {
  computeRankTopPercent,
  formatTopPercent,
  parseAmaeLevelStatistics,
} from './levelDistribution.js';

describe('levelDistribution', () => {
  const sampleRaw = [
    // CN (zone 1)
    [1, 20203, 100],
    [1, 20301, 200],
    [1, 20401, 100],
    [1, 20402, 50],
    [1, 20501, 20],
    [1, 20701, 5],
    [1, 20702, 1],
    // JP (zone 2)
    [2, 20203, 100],
    [2, 20301, 200],
    [2, 20401, 100],
    [2, 20402, 50],
    [2, 20501, 20],
    [2, 20701, 3],
    [2, 20702, 1],
    // EN (zone 3)
    [3, 20301, 50],
  ];

  it('aggregates all server zones and sorts buckets ascending', () => {
    const snap = parseAmaeLevelStatistics('pl3', sampleRaw, '2026-12-15T10:00:00.000Z');
    expect(snap).not.toBeNull();
    expect(snap!.gameType).toBe('pl3');
    expect(snap!.totalPlayers).toBe(1000);
    expect(snap!.buckets).toEqual([
      { levelKey: 203, count: 200 },
      { levelKey: 301, count: 450 },
      { levelKey: 401, count: 200 },
      { levelKey: 402, count: 100 },
      { levelKey: 501, count: 40 },
      { levelKey: 701, count: 8 },
      { levelKey: 702, count: 2 },
    ]);
  });

  it('computes exact tier and progress-interpolated top percentiles', () => {
    const snap = parseAmaeLevelStatistics('pl3', sampleRaw, '2026-12-15T10:00:00.000Z')!;

    // 雀豪2 (402): strictlyAbove = 40+8+2 = 50, atLevel = 100 => tier = 15.0%
    const jangou2Start = computeRankTopPercent(snap, 20402, 0);
    expect(jangou2Start!.tierTopPercent).toBeCloseTo(15.0, 5);
    expect(jangou2Start!.topPercent).toBeCloseTo(15.0, 5);
    expect(jangou2Start!.playersAtOrAbove).toBe(150);

    // 雀豪2 50%進捗 => 50 + 100 * 0.5 = 100 => 10.0%
    const jangou2Mid = computeRankTopPercent(snap, 20402, 0.5);
    expect(jangou2Mid!.tierTopPercent).toBeCloseTo(15.0, 5);
    expect(jangou2Mid!.topPercent).toBeCloseTo(10.0, 5);

    // 雀聖1 (501): strictlyAbove = 10, atLevel = 40 => tier = 5.0%
    const jansei1 = computeRankTopPercent(snap, 501);
    expect(jansei1!.tierTopPercent).toBeCloseTo(5.0, 5);
    expect(jansei1!.topPercent).toBeCloseTo(5.0, 5);

    // 魂天 (601 -> 701): progress=1 が渡されても魂天全員 (10/1000 = 1.0%) として扱う
    const konten = computeRankTopPercent(snap, 601, 1);
    expect(konten!.tierTopPercent).toBeCloseTo(1.0, 5);
    expect(konten!.topPercent).toBeCloseTo(1.0, 5);

    // 魂天Lv2 (20702): 2/1000 = 0.2%
    const konten2 = computeRankTopPercent(snap, 20702);
    expect(konten2!.topPercent).toBeCloseTo(0.2, 5);
  });

  it('returns null for ranks below the lowest recorded tier (e.g. 初心 / 雀士1-2)', () => {
    const snap = parseAmaeLevelStatistics('pl3', sampleRaw, '2026-12-15T10:00:00.000Z')!;
    expect(computeRankTopPercent(snap, 101)).toBeNull();
    expect(computeRankTopPercent(snap, 201)).toBeNull();
    expect(computeRankTopPercent(snap, 202)).toBeNull();
    expect(computeRankTopPercent(snap, null)).toBeNull();
    expect(computeRankTopPercent(null, 20402)).toBeNull();
  });

  it('formats top percentages cleanly', () => {
    expect(formatTopPercent(0.114)).toBe('上位 0.11%');
    expect(formatTopPercent(0.85)).toBe('上位 0.85%');
    expect(formatTopPercent(1.14)).toBe('上位 1.1%');
    expect(formatTopPercent(15.0)).toBe('上位 15.0%');
    expect(formatTopPercent(null)).toBeNull();
  });
});
