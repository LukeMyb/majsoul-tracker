import { describe, expect, it } from 'vitest';
import { formatJstTime, formatMatchSeriesDateLabel } from './format.js';

describe('formatJstTime & formatMatchSeriesDateLabel', () => {
  it('formats unix seconds as JST HH:mm', () => {
    // 2026-12-19 21:05 JST = 2026-12-19 12:05 UTC
    const unixSec = Math.floor(Date.UTC(2026, 11, 19, 12, 5, 0) / 1000);
    expect(formatJstTime(unixSec)).toBe('21:05');
  });

  it('appends JST HH:mm regardless of date when startTime is valid', () => {
    const unixSec = Math.floor(Date.UTC(2026, 11, 19, 12, 5, 0) / 1000);
    expect(formatMatchSeriesDateLabel('2026-12-19', unixSec)).toBe('2026-12-19 21:05');
    expect(formatMatchSeriesDateLabel('2026-12-18', unixSec)).toBe('2026-12-18 21:05');
    expect(formatMatchSeriesDateLabel('2026-12-18', 0)).toBe('2026-12-18');
  });
});
