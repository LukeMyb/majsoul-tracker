import { describe, expect, it } from 'vitest';
import type { MatchRankEvent, MatchSeriesPoint } from '@majsoul-tracker/shared';
import {
  buildRankColorPieces,
  DEFAULT_PT_LINE_COLOR,
  formatLevelTooltipHtml,
  getLevelBarStyle,
  getLevelColor,
  getLevelDotStyle,
  getLevelTextStyle,
  getLevelTierMeta,
  LEVEL_TIER_META,
  resolveRankMilestoneEvents,
  summarizeRankMilestoneGroup,
} from './rankChart.js';

describe('rankChart tier styling', () => {
  it('resolves distinct image-matched colors and gradients for every rank tier', () => {
    const tiers = [101, 201, 301, 401, 501, 601, 20701];
    const metas = tiers.map((lv) => getLevelTierMeta(lv));
    for (const meta of metas) {
      expect(meta).not.toBeNull();
      expect(meta!.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(meta!.textGradient).toContain('linear-gradient(180deg,');
      expect(meta!.barGradient).toContain('linear-gradient(90deg,');
      expect(meta!.glowColor).toContain('rgba(');
    }

    // 初心〜魂天(tier 1..6) は互いに別色であること
    const uniqueTierColors = new Set([1, 2, 3, 4, 5, 6].map((t) => LEVEL_TIER_META[t]!.color));
    expect(uniqueTierColors.size).toBe(6);

    // 魂天 tier 6 / 7 は同一の配色であること
    expect(getLevelTierMeta(10601)).toEqual(getLevelTierMeta(20701));
    expect(getLevelColor(10601)).toBe(LEVEL_TIER_META[6]!.color);
  });

  it('returns gradient text styles for valid levels and solid fallback for nullish levels', () => {
    const janseiStyle = getLevelTextStyle(10501);
    expect(janseiStyle.backgroundImage).toBe(LEVEL_TIER_META[5]!.textGradient);
    expect(janseiStyle.color).toBe('transparent');
    expect(janseiStyle.backgroundClip).toBe('text');

    const kontenStyle = getLevelTextStyle(20701);
    expect(kontenStyle.backgroundImage).toBe(LEVEL_TIER_META[6]!.textGradient);

    expect(getLevelTextStyle(null)).toEqual({ color: '#94a3b8' });
    expect(getLevelTextStyle(undefined, '#cbd5e1')).toEqual({ color: '#cbd5e1' });
  });

  it('returns bar, dot, and tooltip styles consistent with tier metadata', () => {
    expect(getLevelBarStyle(10402)).toEqual({
      backgroundColor: LEVEL_TIER_META[4]!.color,
      backgroundImage: LEVEL_TIER_META[4]!.barGradient,
    });
    expect(getLevelBarStyle(null)).toEqual({ backgroundColor: DEFAULT_PT_LINE_COLOR });

    expect(getLevelDotStyle(10303)).toEqual({
      backgroundColor: LEVEL_TIER_META[3]!.color,
      backgroundImage: LEVEL_TIER_META[3]!.textGradient,
      boxShadow: `0 0 6px ${LEVEL_TIER_META[3]!.glowColor}`,
    });

    const html = formatLevelTooltipHtml(10502, '雀聖2');
    expect(html).toContain('雀聖2');
    expect(html).toContain(LEVEL_TIER_META[5]!.textGradient);
    expect(formatLevelTooltipHtml(null, '不明')).toContain(DEFAULT_PT_LINE_COLOR);
  });

  it('builds color pieces and present tier legends with gradients', () => {
    const result = buildRankColorPieces([
      { level: 10303 },
      { level: 10401 },
      { level: 10501 },
      { level: 10601 },
    ]);

    expect(result.pieces).toHaveLength(4);
    expect(result.presentTiers.map((t) => t.label)).toEqual(['雀傑', '雀豪', '雀聖', '魂天']);
    expect(result.presentTiers[0]!.textGradient).toBe(LEVEL_TIER_META[3]!.textGradient);
    expect(result.presentTiers[3]!.color).toBe(LEVEL_TIER_META[6]!.color);
  });

  it('maps excluded-mode rankEvents into filtered series gaps and summarizes mixed events', () => {
    const series: MatchSeriesPoint[] = [
      {
        index: 1,
        uuid: 'j1',
        startTime: 1000,
        dateJst: '2023-10-06',
        modeId: 23,
        rank: 1,
        score: 50000,
        gradingScore: 115,
        cumulativeGradingScore: 115,
        adjustedCumulativeGradingScore: 115,
        level: 20401,
        levelPt: 142,
        levelMaxPt: 2800,
        rankProgressPt: 7442,
        ma20: null,
        ma50: null,
        ma100: null,
      },
      {
        index: 2,
        uuid: 'j2',
        startTime: 5000,
        dateJst: '2026-02-10',
        modeId: 23,
        rank: 1,
        score: 50000,
        gradingScore: 101,
        cumulativeGradingScore: 216,
        adjustedCumulativeGradingScore: 216,
        level: 20401,
        levelPt: 1501,
        levelMaxPt: 2800,
        rankProgressPt: 8801,
        ma20: null,
        ma50: null,
        ma100: null,
      },
    ];

    const rankEvents: MatchRankEvent[] = [
      {
        dateJst: '2023-12-09',
        startTime: 2000,
        matchUuid: 'g-demote',
        modeId: 21,
        fromLevel: 20401,
        toLevel: 20303,
        isPromotion: false,
        inFilteredMatches: false,
      },
      {
        dateJst: '2024-03-11',
        startTime: 3000,
        matchUuid: 'g-demote2',
        modeId: 21,
        fromLevel: 20303,
        toLevel: 20301,
        isPromotion: false,
        inFilteredMatches: false,
      },
      {
        dateJst: '2026-02-10',
        startTime: 5000,
        matchUuid: 'j2',
        modeId: 23,
        fromLevel: 20303,
        toLevel: 20401,
        isPromotion: true,
        inFilteredMatches: true,
      },
      // 最終表示対局より後の降段は末尾インデックスへ配置されること
      {
        dateJst: '2026-03-01',
        startTime: 9000,
        matchUuid: 'g-after',
        modeId: 21,
        fromLevel: 20401,
        toLevel: 20303,
        isPromotion: false,
        inFilteredMatches: false,
      },
    ];

    const mapped = resolveRankMilestoneEvents(series, rankEvents);
    expect(mapped).toHaveLength(4);
    expect(mapped.map((m) => m.idx)).toEqual([1, 1, 1, 1]);
    expect(mapped[0]).toMatchObject({
      fromLabel: '雀豪1',
      toLabel: '雀傑3',
      isPromotion: false,
      inFilteredMatches: false,
      modeShortLabel: '金東',
    });

    const mixedSummary = summarizeRankMilestoneGroup(mapped.slice(0, 3));
    expect(mixedSummary.tone).toBe('mixed');
    expect(mixedSummary.hasDemotion).toBe(true);
    expect(mixedSummary.hasPromotion).toBe(true);
    expect(mixedSummary.label).toBe('↓雀傑1…↑雀豪1 (3件)');

    const singleExternalDemotion = summarizeRankMilestoneGroup([mapped[0]!]);
    expect(singleExternalDemotion.tone).toBe('demotion');
    expect(singleExternalDemotion.label).toBe('↓雀傑3 (他卓)');
  });
});
