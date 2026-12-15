import { describe, expect, it } from 'vitest';
import { getModesForGameType } from '@majsoul-tracker/shared';
import {
  computeToggledModes,
  isSameModeSet,
  resolveEffectiveSelectedModes,
} from './modeFilter.js';

describe('modeFilter', () => {
  describe('isSameModeSet', () => {
    it('order-insensitively compares mode arrays', () => {
      expect(isSameModeSet([24, 26], [26, 24])).toBe(true);
      expect(isSameModeSet([24], [24, 26])).toBe(false);
    });
  });

  describe('resolveEffectiveSelectedModes', () => {
    it('returns raw selection unchanged when playedModes is undefined', () => {
      expect(resolveEffectiveSelectedModes([21, 22, 24], undefined)).toEqual([21, 22, 24]);
    });

    it('returns empty array when playedModes is empty', () => {
      expect(resolveEffectiveSelectedModes([21, 22, 24], [])).toEqual([]);
    });

    it('keeps only played modes from raw selection', () => {
      expect(resolveEffectiveSelectedModes([21, 22, 23, 24, 25, 26], [24, 26])).toEqual([24, 26]);
      expect(resolveEffectiveSelectedModes([22, 24], [24, 26])).toEqual([24]);
    });

    it('falls back to all played modes when raw selection has no overlap', () => {
      expect(resolveEffectiveSelectedModes([21, 23, 25], [24, 26])).toEqual([24, 26]);
    });
  });

  describe('computeToggledModes', () => {
    const allPl3 = getModesForGameType('pl3').map((m) => m.id);

    it('returns null when attempting to toggle an unplayed mode', () => {
      expect(computeToggledModes('pl3', [24, 26], 21, [24, 26])).toBeNull();
      expect(computeToggledModes('pl3', [], 24, [])).toBeNull();
    });

    it('deselects a single mode while other played modes remain selected', () => {
      expect(computeToggledModes('pl3', [24, 26], 26, [24, 26])).toEqual([24]);
    });

    it('returns all mode IDs when re-selecting completes all played modes', () => {
      expect(computeToggledModes('pl3', [24], 26, [24, 26])).toEqual(allPl3);
    });

    it('returns all mode IDs when deselecting the last selected mode', () => {
      expect(computeToggledModes('pl3', [24], 24, [24, 26])).toEqual(allPl3);
      expect(computeToggledModes('pl3', [24], 24, [24])).toEqual(allPl3);
    });
  });
});
