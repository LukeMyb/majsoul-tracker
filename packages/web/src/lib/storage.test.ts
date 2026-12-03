import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createEnumParser,
  parseBoolean,
  parseDateString,
  parsePositiveInt,
  readStorage,
  writeStorage,
} from './storage.js';

function createMockStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('storage helpers', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const mockStorage = createMockStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: mockStorage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it('writes and reads booleans with validation', () => {
    writeStorage('dashboard.showRankMilestones', false);
    expect(readStorage('dashboard.showRankMilestones', parseBoolean)).toBe(false);

    window.localStorage.setItem('majsoul-tracker:dashboard.showRankMilestones', '"not-bool"');
    expect(readStorage('dashboard.showRankMilestones', parseBoolean)).toBeUndefined();
  });

  it('validates positive integers', () => {
    writeStorage('global.recentMatches', 200);
    expect(readStorage('global.recentMatches', parsePositiveInt)).toBe(200);

    writeStorage('global.recentMatches', 0);
    expect(readStorage('global.recentMatches', parsePositiveInt)).toBeUndefined();

    writeStorage('global.recentMatches', 1.5);
    expect(readStorage('global.recentMatches', parsePositiveInt)).toBeUndefined();
  });

  it('validates date strings', () => {
    writeStorage('global.from', '2026-01-15');
    expect(readStorage('global.from', parseDateString)).toBe('2026-01-15');

    writeStorage('global.from', '');
    expect(readStorage('global.from', parseDateString)).toBe('');

    writeStorage('global.from', '2026/01/15');
    expect(readStorage('global.from', parseDateString)).toBeUndefined();
  });

  it('validates enum values', () => {
    const parseChartMode = createEnumParser(['rank', 'pt'] as const);
    writeStorage('dashboard.chartMode', 'pt');
    expect(readStorage('dashboard.chartMode', parseChartMode)).toBe('pt');

    writeStorage('dashboard.chartMode', 'invalid');
    expect(readStorage('dashboard.chartMode', parseChartMode)).toBeUndefined();
  });

  it('returns undefined on corrupted JSON without throwing', () => {
    window.localStorage.setItem('majsoul-tracker:broken', '{not-json');
    expect(readStorage('broken', parseBoolean)).toBeUndefined();
  });

  it('handles missing window gracefully', () => {
    Object.defineProperty(globalThis, 'window', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    expect(() => writeStorage('key', true)).not.toThrow();
    expect(readStorage('key', parseBoolean)).toBeUndefined();
  });
});
