import { describe, expect, it } from 'vitest';
import { computeRankPerformance } from './rankPerformance.js';

describe('computeRankPerformance', () => {
  it('returns null metrics when matches are empty', () => {
    const res = computeRankPerformance('pl4', []);
    expect(res.referenceModeId).toBeNull();
    expect(res.expectedGradingPt).toBeNull();
    expect(res.stableRankLabel).toBeNull();
    expect(res.stableRankProgress).toBeNull();
    expect(res.isNoLast).toBe(false);
  });

  it('computes exact Master 1 (雀豪1) with 0% progress to 雀豪2 for uniform 4p Jade South', () => {
    const matches = [
      { modeId: 12 as const, rank: 1, score: 25000, gradingScore: 125 },
      { modeId: 12 as const, rank: 2, score: 25000, gradingScore: 60 },
      { modeId: 12 as const, rank: 3, score: 25000, gradingScore: -5 },
      { modeId: 12 as const, rank: 4, score: 25000, gradingScore: -180 },
    ];
    const res = computeRankPerformance('pl4', matches, 10401);
    expect(res.referenceModeId).toBe(12);
    expect(res.referenceModeLabel).toBe('玉の間・半荘');
    expect(res.stableRankIndex).toBeCloseTo(7.0, 5);
    expect(res.stableRankLabel).toBe('雀豪1');
    expect(res.nextStableRankLabel).toBe('雀豪2');
    expect(res.stableRankProgress).toBeCloseTo(0, 5);
    expect(res.stableRankCurrentPt).toBeCloseTo(0, 5);
    expect(res.stableRankNextPt).toBeCloseTo(-3.75, 5);
    expect(res.expectedGradingPt).toBeCloseTo(0, 5);
    expect(res.isLowSample).toBe(true);
  });

  it('computes intermediate progress within an integer rank cleanly', () => {
    // 三麻・玉の間・半荘: 雀豪3=-230, 雀聖1=-255。P*=250 なら 雀豪3 (80% -> 雀聖1)
    const matches = [
      { modeId: 24 as const, rank: 1, score: 85000, gradingScore: 225 }, // 175 + 50 = 225
      { modeId: 24 as const, rank: 2, score: 60000, gradingScore: 25 }, // 0 + 25 = 25
      { modeId: 24 as const, rank: 3, score: 35000, gradingScore: -230 }, // raw=0 => nonPenaltySum=250, last=1 => P*=250
    ];
    const res = computeRankPerformance('pl3', matches, 20403);
    expect(res.stableRankLabel).toBe('雀豪3');
    expect(res.nextStableRankLabel).toBe('雀聖1');
    expect(res.stableRankProgress).toBeCloseTo(0.8, 5);
    expect(res.stableRankCurrentPt).toBeCloseTo(20 / 3, 5);
    expect(res.stableRankNextPt).toBeCloseTo(-5 / 3, 5);
  });

  it('computes exact Saint 1 (雀聖1) and 0 pt for uniform 3p Throne South', () => {
    const matches = [
      { modeId: 26 as const, rank: 1, score: 35000, gradingScore: 255 },
      { modeId: 26 as const, rank: 2, score: 35000, gradingScore: 0 },
      { modeId: 26 as const, rank: 3, score: 35000, gradingScore: -255 },
    ];
    const res = computeRankPerformance('pl3', matches, 20501);
    expect(res.referenceModeId).toBe(26);
    expect(res.stableRankIndex).toBeCloseTo(10.0, 5);
    expect(res.stableRankLabel).toBe('雀聖1');
    expect(res.nextStableRankLabel).toBe('雀聖2');
    expect(res.stableRankProgress).toBeCloseTo(0, 5);
    expect(res.expectedGradingPt).toBeCloseTo(0, 5);
  });

  it('uses latest match modeId and caps above Saint 3 as 魂天', () => {
    const matches = [
      { modeId: 21 as const, rank: 1, score: 45000, gradingScore: 80 },
      { modeId: 21 as const, rank: 3, score: 25000, gradingScore: -85 },
      { modeId: 24 as const, rank: 1, score: 45000, gradingScore: 185 },
    ];
    const res = computeRankPerformance('pl3', matches, 20401);
    expect(res.referenceModeId).toBe(24);
    expect(res.referenceModeLabel).toBe('玉の間・半荘');
    // nonPenaltySum = (175 + 10) + (-10) + (175 + 10) = 360, lastCount = 1 => P* = 360 (> 305)
    expect(res.stableRankLabel).toBe('魂天');
    expect(res.nextStableRankLabel).toBeNull();
    expect(res.stableRankProgress).toBe(1);
    expect(res.stableRankColorLevel).toBe(601);
    expect(res.stableRankCurrentPt).toBeCloseTo((360 - 305) / 3, 5);
  });

  it('handles zero last-place finishes gracefully as 魂天 with isNoLast flag', () => {
    const matches = [
      { modeId: 24 as const, rank: 1, score: 45000, gradingScore: 185 },
      { modeId: 24 as const, rank: 2, score: 35000, gradingScore: 0 },
    ];
    const res = computeRankPerformance('pl3', matches, 20401);
    expect(res.isNoLast).toBe(true);
    expect(res.stableRankIndex).toBeNull();
    expect(res.stableRankLabel).toBe('魂天');
    expect(res.nextStableRankLabel).toBeNull();
    expect(res.stableRankProgress).toBe(1);
    expect(res.expectedGradingPt).toBeCloseTo(92.5, 5);
  });

  it('returns 初心 when equilibrium penalty is below Adept 1', () => {
    const matches = [
      { modeId: 12 as const, rank: 4, score: 5000, gradingScore: -200 },
      { modeId: 12 as const, rank: 4, score: 5000, gradingScore: -200 },
    ];
    const res = computeRankPerformance('pl4', matches, 10401);
    expect(res.stableRankLabel).toBe('初心');
    expect(res.stableRankColorLevel).toBe(101);
    expect(res.nextStableRankLabel).toBe('雀士1');
    expect(res.stableRankProgress).toBe(0);
  });
});
