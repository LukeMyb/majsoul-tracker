import { describe, expect, it } from 'vitest';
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
});
