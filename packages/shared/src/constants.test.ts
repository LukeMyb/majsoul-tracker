import { describe, expect, it } from 'vitest';
import { getLevelPtSpec, getNextLevel, getPrevLevel } from './constants.js';

describe('level transition helpers', () => {
  it('getNextLevel advances across sub-ranks, tier boundaries, and Konten levels', () => {
    expect(getNextLevel(10301)).toBe(10302);
    expect(getNextLevel(10302)).toBe(10303);
    expect(getNextLevel(10303)).toBe(10401);
    expect(getNextLevel(20403)).toBe(20501);
    expect(getNextLevel(20503)).toBe(20701);
    expect(getNextLevel(10601)).toBe(10702);
    expect(getNextLevel(20701)).toBe(20702);
    expect(getNextLevel(20720)).toBeNull();
    expect(getNextLevel(null)).toBeNull();
    expect(getNextLevel(0)).toBeNull();
  });

  it('getPrevLevel steps down across sub-ranks and tier boundaries while blocking non-demotable ranks', () => {
    expect(getPrevLevel(10101)).toBeNull();
    expect(getPrevLevel(10103)).toBeNull();
    expect(getPrevLevel(10201)).toBeNull();
    expect(getPrevLevel(10202)).toBe(10201);
    expect(getPrevLevel(10302)).toBe(10301);
    expect(getPrevLevel(20401)).toBe(20303);
    expect(getPrevLevel(20701)).toBe(20503);
    expect(getPrevLevel(10601)).toBe(10503);
    expect(getPrevLevel(20702)).toBe(20701);
    expect(getPrevLevel(undefined)).toBeNull();
  });

  it('produces valid getLevelPtSpec entries for promoted and demoted levels', () => {
    const promoted = getNextLevel(10301);
    expect(promoted).toBe(10302);
    expect(getLevelPtSpec(promoted)).toEqual({
      initPt: 700,
      maxPt: 1400,
      originPt: 1400,
      stackedBasePt: 3900,
    });
  });
});
