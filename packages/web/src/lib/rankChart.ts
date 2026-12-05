import { formatLevelLabel, getLevelPtSpec } from '@majsoul-tracker/shared';

export const DEFAULT_PT_LINE_COLOR = '#38bdf8';

export const LEVEL_TIER_META: Readonly<
  Record<number, { readonly label: string; readonly color: string }>
> = {
  1: { label: '初心', color: '#94a3b8' },
  2: { label: '雀士', color: '#38bdf8' },
  3: { label: '雀傑', color: '#facc15' },
  4: { label: '雀豪', color: '#c86d2d' },
  5: { label: '雀聖', color: '#e11d48' },
  6: { label: '魂天', color: '#a855f7' },
  7: { label: '魂天', color: '#a855f7' },
};

export function getLevelTier(level: number | null | undefined): number | null {
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }
  return Math.floor((level % 1000) / 100);
}

export function getLevelColor(level: number | null | undefined): string {
  const tier = getLevelTier(level);
  if (tier === null) return DEFAULT_PT_LINE_COLOR;
  return LEVEL_TIER_META[tier]?.color ?? DEFAULT_PT_LINE_COLOR;
}

export interface VisualMapPiece {
  readonly gte: number;
  readonly lt?: number;
  readonly lte?: number;
  readonly color: string;
}

export function buildRankColorPieces(
  series: readonly { readonly level: number | null }[],
): { pieces: VisualMapPiece[]; presentTiers: Array<{ label: string; color: string }> } {
  if (series.length === 0) {
    return { pieces: [], presentTiers: [] };
  }

  const colors: string[] = [];
  const seenTierLabels = new Map<string, string>();
  let hasAnyLevel = false;
  let lastColor = DEFAULT_PT_LINE_COLOR;

  for (const p of series) {
    const tier = getLevelTier(p.level);
    if (tier !== null && LEVEL_TIER_META[tier]) {
      hasAnyLevel = true;
      const meta = LEVEL_TIER_META[tier]!;
      lastColor = meta.color;
      if (!seenTierLabels.has(meta.label)) {
        seenTierLabels.set(meta.label, meta.color);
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

  const presentTiers = [...seenTierLabels.entries()].map(([label, color]) => ({ label, color }));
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
