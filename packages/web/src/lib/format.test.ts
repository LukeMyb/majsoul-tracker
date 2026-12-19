import { describe, expect, it } from 'vitest';
import { formatJstTime, formatMatchSeriesDateLabel } from './format.js';

describe('formatJstTime & formatMatchSeriesDateLabel', () => {
  it('formats unix seconds as JST HH:mm', () => {
    // 2026-12-19 21:05 JST = 2026-12-19 12:05 UTC
    const unixSec = Math.floor(Date.UTC(2026, 11, 19, 12, 5, 0) / 1000);
    expect(formatJstTime(unixSec)).toBe('21:05');
  });

  it('appends JST HH:mm only when dateJst matches todayDateJst', () => {
    const unixSec = Math.floor(Date.UTC(2026, 11, 19, 12, 5, 0) / 1000);
    expect(formatMatchSeriesDateLabel('2026-12-19', unixSec, '2026-12-19')).toBe('2026-12-19 21:05');
    expect(formatMatchSeriesDateLabel('2026-12-18', unixSec, '2026-12-19')).toBe('2026-12-18');
  });
});
