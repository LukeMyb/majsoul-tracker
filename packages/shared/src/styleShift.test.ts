import { describe, expect, it } from 'vitest';
import type { PlayerExtendedStats } from './schemas.js';
import { detectStyleShifts } from './styleShift.js';
import type { StyleShiftDailyInput } from './styleShift.js';

function makeDate(dayIndex: number): string {
  const base = Date.UTC(2026, 0, 1 + dayIndex);
  const d = new Date(base);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function makeDay(
  dayIndex: number,
  overrides: Partial<PlayerExtendedStats> = {},
  matchCount = 4,
): StyleShiftDailyInput {
  const stats: PlayerExtendedStats = {
    count: 40,
    和牌率: 0.23,
    放铳率: 0.13,
    副露率: 0.32,
    立直率: 0.20,
    默听率: 0.12,
    流局率: 0.14,
    流听率: 0.50,
    放铳时立直率: 0.25,
    副露后放铳率: 0.12,
    追立率: 0.20,
    立直好型: 0.50,
    平均起手向听: 3.3,
    ...overrides,
  };
  return {
    dateJst: makeDate(dayIndex),
    matchCount,
    extendedStatsList: [stats],
  };
}

describe('detectStyleShifts', () => {
  it('returns sufficientData=false when total rounds are below minimum threshold', () => {
    const days = Array.from({ length: 5 }, (_, i) => makeDay(i, { count: 40 }));
    const res = detectStyleShifts('pl4', days);
    expect(res.sufficientData).toBe(false);
    expect(res.suggestions).toHaveLength(0);
    expect(res.totalRounds).toBe(200);
  });

  it('detects no shifts on a completely stationary series', () => {
    const days = Array.from({ length: 40 }, (_, i) => makeDay(i));
    const res = detectStyleShifts('pl4', days);
    expect(res.sufficientData).toBe(true);
    expect(res.suggestions).toHaveLength(0);
  });

  it('detects a persistent style shift around the change point', () => {
    const days: StyleShiftDailyInput[] = [];
    for (let i = 0; i < 20; i += 1) {
      days.push(makeDay(i, { 副露率: 0.38, 立直率: 0.17 }));
    }
    for (let i = 20; i < 40; i += 1) {
      days.push(makeDay(i, { 副露率: 0.27, 立直率: 0.24 }));
    }

    const res = detectStyleShifts('pl4', days);
    expect(res.sufficientData).toBe(true);

    const shifts = res.suggestions.filter((s) => s.kind === 'shift');
    expect(shifts.length).toBeGreaterThanOrEqual(1);
    const mainShift = shifts[0]!;
    expect(mainShift.dateJst).toBe(makeDate(20));
    expect(mainShift.confidence).toBe('high');
    expect(mainShift.metrics.some((m) => m.key === 'callRate' && m.diff < -0.05)).toBe(true);
    expect(mainShift.metrics.some((m) => m.key === 'riichiRate' && m.diff > 0.04)).toBe(true);
    expect(mainShift.startingShantenNote).toBe(false);
  });

  it('detects a temporary anomaly period inside a stationary series', () => {
    const days: StyleShiftDailyInput[] = [];
    for (let i = 0; i < 50; i += 1) {
      const isAnomaly = i >= 20 && i < 30;
      days.push(
        makeDay(
          i,
          isAnomaly
            ? { 副露率: 0.45, 放铳率: 0.19, 放铳时立直率: 0.15 }
            : { 副露率: 0.30, 放铳率: 0.12, 放铳时立直率: 0.25 },
        ),
      );
    }

    const res = detectStyleShifts('pl4', days);
    expect(res.sufficientData).toBe(true);
    const anomalies = res.suggestions.filter((s) => s.kind === 'anomaly');
    expect(anomalies.length).toBeGreaterThanOrEqual(1);
    const hit = anomalies[0]!;
    expect(hit.endDateJst).not.toBeNull();
    // 異常区間（day 20..29）と重なっていること
    expect(hit.dateJst <= makeDate(29)).toBe(true);
    expect((hit.endDateJst ?? '') >= makeDate(20)).toBe(true);
  });

  it('flags startingShantenNote when starting shanten differs substantially', () => {
    const days: StyleShiftDailyInput[] = [];
    for (let i = 0; i < 20; i += 1) {
      days.push(makeDay(i, { 副露率: 0.36, 平均起手向听: 3.15 }));
    }
    for (let i = 20; i < 40; i += 1) {
      days.push(makeDay(i, { 副露率: 0.26, 平均起手向听: 3.40 }));
    }

    const res = detectStyleShifts('pl4', days);
    const shifts = res.suggestions.filter((s) => s.kind === 'shift');
    expect(shifts.length).toBeGreaterThanOrEqual(1);
    expect(shifts[0]!.startingShantenNote).toBe(true);
    expect(shifts[0]!.startingShantenDiff).toBeGreaterThan(0.15);
  });
});
