import { describe, expect, it } from 'vitest';
import {
  ALL_MODE_SLOTS,
  buildModeSelectionScopeKey,
  buildModeSignature,
  buildRangeScopeKey,
  buildViewToggleScopeKey,
  DEFAULT_FILTER_SCOPE_SETTINGS,
  getPlayerScopeKey,
  modeIdsToSlots,
  parseFilterScopeSettings,
  scopedStorageKey,
  slotsToModeIds,
} from './filterScope.js';

describe('filterScope', () => {
  describe('parseFilterScopeSettings', () => {
    it('parses full settings object', () => {
      expect(
        parseFilterScopeSettings({
          separateByTab: false,
          separateByGameType: false,
          separateByModes: true,
          separateByPlayer: true,
        }),
      ).toEqual({
        separateByTab: false,
        separateByGameType: false,
        separateByModes: true,
        separateByPlayer: true,
      });
    });

    it('fills missing fields with defaults and rejects non-objects', () => {
      expect(parseFilterScopeSettings({ separateByModes: true })).toEqual({
        ...DEFAULT_FILTER_SCOPE_SETTINGS,
        separateByModes: true,
      });
      expect(parseFilterScopeSettings(null)).toBeUndefined();
      expect(parseFilterScopeSettings([])).toBeUndefined();
      expect(parseFilterScopeSettings('invalid')).toBeUndefined();
    });
  });

  describe('modeIdsToSlots & slotsToModeIds', () => {
    it('maps pl3 mode IDs to pl4 equivalents via slots', () => {
      const slots = modeIdsToSlots([26, 24, 24]);
      expect(slots).toEqual(['jade:south', 'throne:south']);
      expect(slotsToModeIds('pl4', slots)).toEqual([12, 16]);
      expect(slotsToModeIds('pl3', slots)).toEqual([24, 26]);
    });

    it('maps ALL_MODE_SLOTS to all 6 modes of a game type', () => {
      expect(slotsToModeIds('pl3', ALL_MODE_SLOTS)).toEqual([21, 22, 23, 24, 25, 26]);
      expect(slotsToModeIds('pl4', ALL_MODE_SLOTS)).toEqual([8, 9, 11, 12, 15, 16]);
    });
  });

  describe('buildModeSignature', () => {
    it('returns "all" when all played modes or all 6 modes are selected', () => {
      expect(buildModeSignature([24, 26], [24, 26])).toBe('all');
      expect(buildModeSignature([21, 22, 23, 24, 25, 26], undefined)).toBe('all');
      expect(buildModeSignature([], [])).toBe('all');
    });

    it('returns sorted slot list when subset of played modes is selected', () => {
      expect(buildModeSignature([24], [24, 26])).toBe('jade:south');
      expect(buildModeSignature([26, 22], [22, 24, 26])).toBe('gold:south,throne:south');
    });
  });

  describe('scope key builders', () => {
    const allOff = {
      separateByTab: false,
      separateByGameType: false,
      separateByModes: false,
      separateByPlayer: false,
    };
    const allOn = {
      separateByTab: true,
      separateByGameType: true,
      separateByModes: true,
      separateByPlayer: true,
    };

    it('builds mode selection scope keys (ignores separateByModes)', () => {
      expect(
        buildModeSelectionScopeKey(allOff, { tab: 'dashboard', gameType: 'pl3', playerKey: 'self' }),
      ).toBe('global');
      expect(
        buildModeSelectionScopeKey(allOn, { tab: 'trends', gameType: 'pl4', playerKey: '12345' }),
      ).toBe('tab:trends|gt:pl4|p:12345');
    });

    it('builds range scope keys across all 4 axes', () => {
      expect(
        buildRangeScopeKey(allOff, {
          tab: 'dashboard',
          gameType: 'pl3',
          modeSignature: 'jade:south',
          playerKey: 'self',
        }),
      ).toBe('global');
      expect(
        buildRangeScopeKey(allOn, {
          tab: 'dashboard',
          gameType: 'pl3',
          modeSignature: 'jade:south',
          playerKey: '12345',
        }),
      ).toBe('tab:dashboard|gt:pl3|m:jade:south|p:12345');
    });

    it('builds view toggle scope keys across gameType, modes, and player', () => {
      expect(
        buildViewToggleScopeKey(allOff, {
          gameType: 'pl3',
          modeSignature: 'all',
          playerKey: 'self',
        }),
      ).toBe('');
      expect(
        buildViewToggleScopeKey(allOn, {
          gameType: 'pl3',
          modeSignature: 'jade:south',
          playerKey: 'self',
        }),
      ).toBe('gt:pl3|m:jade:south|p:self');
    });

    it('formats scopedStorageKey and playerScopeKey', () => {
      expect(scopedStorageKey('dashboard.chartMode', '')).toBe('dashboard.chartMode');
      expect(scopedStorageKey('dashboard.chartMode', 'gt:pl3')).toBe('dashboard.chartMode@gt:pl3');
      expect(getPlayerScopeKey(null)).toBe('self');
      expect(getPlayerScopeKey(67415402)).toBe('67415402');
    });
  });
});
