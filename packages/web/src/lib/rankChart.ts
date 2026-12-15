import type { CSSProperties } from 'react';
import { formatLevelLabel, getLevelPtSpec } from '@majsoul-tracker/shared';

export const DEFAULT_PT_LINE_COLOR = '#38bdf8';

export interface LevelTierMeta {
  readonly label: string;
  /** グラフの線・境界線・フォールバック用の代表単色 */
  readonly color: string;
  /** 雀魂の段位ロゴに合わせた縦方向のテキストグラデーション */
  readonly textGradient: string;
  /** プログレスバー用の横方向グラデーション */
  readonly barGradient: string;
  /** 段位ロゴの発光ニュアンスを控えめに添えるグロー色 */
  readonly glowColor: string;
}

export const LEVEL_TIER_META: Readonly<Record<number, LevelTierMeta>> = {
  1: {
    label: '初心',
    color: '#b9c94e',
    textGradient: 'linear-gradient(180deg, #f4eb7e 0%, #b9c94e 52%, #869c39 100%)',
    barGradient: 'linear-gradient(90deg, #7c9232 0%, #b9c94e 60%, #edf07e 100%)',
    glowColor: 'rgba(185, 201, 78, 0.3)',
  },
  2: {
    label: '雀士',
    color: '#52ba2c',
    textGradient: 'linear-gradient(180deg, #b5e846 0%, #4cb825 52%, #2d8e20 100%)',
    barGradient: 'linear-gradient(90deg, #277d1c 0%, #52ba2c 60%, #a8e442 100%)',
    glowColor: 'rgba(82, 186, 44, 0.32)',
  },
  3: {
    label: '雀傑',
    color: '#e6bf4d',
    textGradient: 'linear-gradient(180deg, #fff1a8 0%, #ecc654 50%, #c49830 100%)',
    barGradient: 'linear-gradient(90deg, #a88028 0%, #e6bf4d 60%, #fae38c 100%)',
    glowColor: 'rgba(236, 198, 84, 0.3)',
  },
  4: {
    label: '雀豪',
    color: '#dd7f38',
    textGradient: 'linear-gradient(180deg, #f9c76b 0%, #de7e34 50%, #b55422 100%)',
    barGradient: 'linear-gradient(90deg, #98431b 0%, #dd7f38 60%, #f5c266 100%)',
    glowColor: 'rgba(222, 126, 52, 0.32)',
  },
  5: {
    label: '雀聖',
    color: '#eb445a',
    textGradient: 'linear-gradient(180deg, #ff8a7d 0%, #e63953 50%, #bf1f42 100%)',
    barGradient: 'linear-gradient(90deg, #a31839 0%, #e63953 60%, #ff8578 100%)',
    glowColor: 'rgba(235, 68, 90, 0.34)',
  },
  6: {
    label: '魂天',
    color: '#67c9ea',
    textGradient: 'linear-gradient(180deg, #9cecff 0%, #4f92ec 52%, #7263de 100%)',
    barGradient: 'linear-gradient(90deg, #5648c2 0%, #3e80dc 50%, #86e3ff 100%)',
    glowColor: 'rgba(103, 201, 234, 0.38)',
  },
  7: {
    label: '魂天',
    color: '#67c9ea',
    textGradient: 'linear-gradient(180deg, #9cecff 0%, #4f92ec 52%, #7263de 100%)',
    barGradient: 'linear-gradient(90deg, #5648c2 0%, #3e80dc 50%, #86e3ff 100%)',
    glowColor: 'rgba(103, 201, 234, 0.38)',
  },
};

export function getLevelTier(level: number | null | undefined): number | null {
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }
  return Math.floor((level % 1000) / 100);
}

export function getLevelTierMeta(level: number | null | undefined): LevelTierMeta | null {
  const tier = getLevelTier(level);
  if (tier === null) return null;
  return LEVEL_TIER_META[tier] ?? null;
}

export function getLevelColor(level: number | null | undefined): string {
  return getLevelTierMeta(level)?.color ?? DEFAULT_PT_LINE_COLOR;
}

export function getLevelTextStyle(
  level: number | null | undefined,
  fallbackColor = '#94a3b8',
): CSSProperties {
  const meta = getLevelTierMeta(level);
  if (!meta) {
    return { color: fallbackColor };
  }
  return {
    backgroundImage: meta.textGradient,
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
    WebkitTextFillColor: 'transparent',
    filter: `drop-shadow(0 0 6px ${meta.glowColor})`,
  };
}

export function getLevelBarStyle(level: number | null | undefined): CSSProperties {
  const meta = getLevelTierMeta(level);
  if (!meta) {
    return { backgroundColor: DEFAULT_PT_LINE_COLOR };
  }
  return {
    backgroundColor: meta.color,
    backgroundImage: meta.barGradient,
  };
}

export function getLevelDotStyle(level: number | null | undefined): CSSProperties {
  const meta = getLevelTierMeta(level);
  if (!meta) {
    return { backgroundColor: DEFAULT_PT_LINE_COLOR };
  }
  return {
    backgroundColor: meta.color,
    backgroundImage: meta.textGradient,
    boxShadow: `0 0 6px ${meta.glowColor}`,
  };
}

export function formatLevelTooltipHtml(
  level: number | null | undefined,
  label: string,
): string {
  const meta = getLevelTierMeta(level);
  if (!meta) {
    return `<strong style="color:${DEFAULT_PT_LINE_COLOR};">${label}</strong>`;
  }
  return `<strong style="display:inline-block;background-image:${meta.textGradient};-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;filter:drop-shadow(0 0 4px ${meta.glowColor});">${label}</strong>`;
}

export interface VisualMapPiece {
  readonly gte: number;
  readonly lt?: number;
  readonly lte?: number;
  readonly color: string;
}

export interface PresentRankTier {
  readonly label: string;
  readonly color: string;
  readonly textGradient: string;
  readonly glowColor: string;
}

export function buildRankColorPieces(
  series: readonly { readonly level: number | null }[],
): { pieces: VisualMapPiece[]; presentTiers: PresentRankTier[] } {
  if (series.length === 0) {
    return { pieces: [], presentTiers: [] };
  }

  const colors: string[] = [];
  const seenTierLabels = new Map<string, PresentRankTier>();
  let hasAnyLevel = false;
  let lastColor = DEFAULT_PT_LINE_COLOR;

  for (const p of series) {
    const tier = getLevelTier(p.level);
    if (tier !== null && LEVEL_TIER_META[tier]) {
      hasAnyLevel = true;
      const meta = LEVEL_TIER_META[tier]!;
      lastColor = meta.color;
      if (!seenTierLabels.has(meta.label)) {
        seenTierLabels.set(meta.label, {
          label: meta.label,
          color: meta.color,
          textGradient: meta.textGradient,
          glowColor: meta.glowColor,
        });
      }
    }
    colors.push(lastColor);
  }

  if (!hasAnyLevel) {
    return { pieces: [], presentTiers: [] };
  }

  const pieces: VisualMapPiece[] = [];
  let segStart = 0;
  for (let i = 1; i < colors.length; i += 1) {
    if (colors[i] !== colors[segStart]) {
      pieces.push({ gte: segStart, lt: i, color: colors[segStart]! });
      segStart = i;
    }
  }
  pieces.push({ gte: segStart, lte: colors.length - 1, color: colors[segStart]! });

  const presentTiers = [...seenTierLabels.values()];
  return { pieces, presentTiers };
}

export function buildRankBoundaryLines(
  series: readonly { readonly level: number | null }[],
): {
  readonly lines: Array<Record<string, unknown>>;
  readonly rankYMin: number | undefined;
  readonly rankYMax: number | undefined;
} {
  const lines: Array<Record<string, unknown>> = [];
  let rankYMin: number | undefined;
  let rankYMax: number | undefined;

  const uniqueLevels = [
    ...new Set(
      series
        .map((p) => p.level)
        .filter((lv): lv is number => typeof lv === 'number' && lv > 0),
    ),
  ].sort((a, b) => a - b);

  for (const lv of uniqueLevels) {
    const spec = getLevelPtSpec(lv);
    const lbl = formatLevelLabel(lv);
    if (!spec || !lbl) continue;
    const color = getLevelColor(lv);
    if (rankYMin === undefined || spec.stackedBasePt < rankYMin) {
      rankYMin = spec.stackedBasePt;
    }
    const topPt = spec.stackedBasePt + spec.maxPt;
    if (rankYMax === undefined || topPt > rankYMax) {
      rankYMax = topPt;
    }
    lines.push({
      yAxis: spec.stackedBasePt,
      lineStyle: { color, type: 'dashed', width: 1, opacity: 0.45 },
      label: {
        show: true,
        position: 'start',
        formatter: `${lbl} (0pt)`,
        color,
        fontSize: 10,
        distance: 8,
      },
    });
  }

  const topLv = uniqueLevels[uniqueLevels.length - 1];
  if (topLv !== undefined) {
    const topSpec = getLevelPtSpec(topLv);
    const topLbl = formatLevelLabel(topLv);
    if (topSpec && topLbl) {
      lines.push({
        yAxis: topSpec.stackedBasePt + topSpec.maxPt,
        lineStyle: { color: '#64748b', type: 'dashed', width: 1, opacity: 0.45 },
        label: {
          show: true,
          position: 'start',
          formatter: `${topLbl} 昇段`,
          color: '#94a3b8',
          fontSize: 10,
          distance: 8,
        },
      });
    }
  }

  return { lines, rankYMin, rankYMax };
}
