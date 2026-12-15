import type { CSSProperties } from 'react';
import { formatLevelLabel, getLevelPtSpec, getModeDefinition } from '@majsoul-tracker/shared';
import type { MatchRankEvent, MatchSeriesPoint } from '@majsoul-tracker/shared';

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
    color: '#aebd54',
    textGradient: 'linear-gradient(180deg, #ede27c 12%, #a8b94d 54%, #7a8a35 92%)',
    barGradient: 'linear-gradient(90deg, #748430 0%, #aebd54 60%, #e8de78 100%)',
    glowColor: 'rgba(174, 189, 84, 0.24)',
  },
  2: {
    label: '雀士',
    color: '#4fa834',
    textGradient: 'linear-gradient(180deg, #a8d957 12%, #47a32b 54%, #267524 92%)',
    barGradient: 'linear-gradient(90deg, #256e22 0%, #4fa834 60%, #a2d454 100%)',
    glowColor: 'rgba(79, 168, 52, 0.25)',
  },
  3: {
    label: '雀傑',
    color: '#d6b14e',
    textGradient: 'linear-gradient(180deg, #f0dc8c 12%, #d2ab48 54%, #9b782b 92%)',
    barGradient: 'linear-gradient(90deg, #947128 0%, #d6b14e 60%, #eed988 100%)',
    glowColor: 'rgba(214, 177, 78, 0.25)',
  },
  4: {
    label: '雀豪',
    color: '#ce7e3e',
    textGradient: 'linear-gradient(180deg, #e8b366 12%, #c97838 54%, #914a22 92%)',
    barGradient: 'linear-gradient(90deg, #8a441e 0%, #ce7e3e 60%, #e5ae60 100%)',
    glowColor: 'rgba(206, 126, 62, 0.26)',
  },
  5: {
    label: '雀聖',
    color: '#d14b65',
    textGradient: 'linear-gradient(180deg, #f3988e 12%, #cb415c 54%, #942745 92%)',
    barGradient: 'linear-gradient(90deg, #8b223e 0%, #cb415c 60%, #f0958b 100%)',
    glowColor: 'rgba(209, 75, 101, 0.25)',
  },
  6: {
    label: '魂天',
    color: '#64b8d6',
    textGradient: 'linear-gradient(180deg, #8ed8ed 12%, #4a7ec7 54%, #6258b5 92%)',
    barGradient: 'linear-gradient(90deg, #564da6 0%, #487bc4 52%, #8ad4ea 100%)',
    glowColor: 'rgba(100, 184, 214, 0.28)',
  },
  7: {
    label: '魂天',
    color: '#64b8d6',
    textGradient: 'linear-gradient(180deg, #8ed8ed 12%, #4a7ec7 54%, #6258b5 92%)',
    barGradient: 'linear-gradient(90deg, #564da6 0%, #487bc4 52%, #8ad4ea 100%)',
    glowColor: 'rgba(100, 184, 214, 0.28)',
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
    lineHeight: 1.15,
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
  return `<strong style="display:inline-block;line-height:1.15;background-image:${meta.textGradient};-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;filter:drop-shadow(0 0 4px ${meta.glowColor});">${label}</strong>`;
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

export interface RankMilestoneEvent {
  readonly idx: number;
  readonly matchIndex: number;
  readonly dateJst: string;
  readonly fromLevel: number;
  readonly toLevel: number;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly isPromotion: boolean;
  readonly inFilteredMatches: boolean;
  readonly modeShortLabel: string | null;
  readonly cumulativeGradingScore: number;
  readonly rankProgressPt: number | null;
}

/**
 * サーバーから返された全卓ベースの昇降段イベント（rankEvents）を、
 * 現在表示中の series（卓フィルタ済み含む）のX軸インデックスへマッピングする。
 * 除外卓で発生した昇降段は、直後の表示対局（存在しない場合は末尾対局）の位置に配置する。
 */
export function resolveRankMilestoneEvents(
  series: readonly MatchSeriesPoint[],
  rankEvents?: readonly MatchRankEvent[],
): RankMilestoneEvent[] {
  if (series.length === 0) {
    return [];
  }

  if (rankEvents !== undefined) {
    const uuidToIdx = new Map<string, number>();
    for (let i = 0; i < series.length; i += 1) {
      uuidToIdx.set(series[i]!.uuid, i);
    }

    const events: RankMilestoneEvent[] = [];
    for (const ev of rankEvents) {
      let idx = uuidToIdx.get(ev.matchUuid) ?? -1;
      if (idx === -1) {
        idx = series.findIndex((p) => p.startTime >= ev.startTime);
        if (idx === -1) {
          idx = series.length - 1;
        }
      }
      const point = series[idx]!;
      events.push({
        idx,
        matchIndex: point.index,
        dateJst: ev.dateJst,
        fromLevel: ev.fromLevel,
        toLevel: ev.toLevel,
        fromLabel: formatLevelLabel(ev.fromLevel) ?? String(ev.fromLevel),
        toLabel: formatLevelLabel(ev.toLevel) ?? String(ev.toLevel),
        isPromotion: ev.isPromotion,
        inFilteredMatches: ev.inFilteredMatches,
        modeShortLabel: getModeDefinition(ev.modeId)?.shortLabel ?? null,
        cumulativeGradingScore: point.cumulativeGradingScore,
        rankProgressPt: point.rankProgressPt,
      });
    }
    return events;
  }

  const events: RankMilestoneEvent[] = [];
  let prevLevel: number | null = null;
  for (let i = 0; i < series.length; i += 1) {
    const p = series[i]!;
    if (p.level === null) continue;
    if (prevLevel !== null && p.level !== prevLevel) {
      events.push({
        idx: i,
        matchIndex: p.index,
        dateJst: p.dateJst,
        fromLevel: prevLevel,
        toLevel: p.level,
        fromLabel: formatLevelLabel(prevLevel) ?? String(prevLevel),
        toLabel: formatLevelLabel(p.level) ?? String(p.level),
        isPromotion: p.level > prevLevel,
        inFilteredMatches: true,
        modeShortLabel: getModeDefinition(p.modeId)?.shortLabel ?? null,
        cumulativeGradingScore: p.cumulativeGradingScore,
        rankProgressPt: p.rankProgressPt,
      });
    }
    prevLevel = p.level;
  }
  return events;
}

export interface RankMilestoneGroupSummary {
  readonly label: string;
  readonly name: string;
  readonly tone: 'promotion' | 'demotion' | 'mixed';
  readonly hasPromotion: boolean;
  readonly hasDemotion: boolean;
}

export function summarizeRankMilestoneGroup(
  events: readonly RankMilestoneEvent[],
): RankMilestoneGroupSummary {
  const first = events[0]!;
  const last = events[events.length - 1]!;
  const hasPromotion = events.some((e) => e.isPromotion);
  const hasDemotion = events.some((e) => !e.isPromotion);

  if (events.length === 1) {
    const arrow = first.isPromotion ? '↑' : '↓';
    const suffix = first.inFilteredMatches ? '' : ' (他卓)';
    return {
      label: `${arrow}${first.toLabel}${suffix}`,
      name: `${first.dateJst} ${first.fromLabel} → ${first.toLabel}${suffix}`,
      tone: first.isPromotion ? 'promotion' : 'demotion',
      hasPromotion,
      hasDemotion,
    };
  }

  if (hasDemotion && hasPromotion) {
    if (events.length === 2) {
      const a1 = first.isPromotion ? '↑' : '↓';
      const a2 = last.isPromotion ? '↑' : '↓';
      return {
        label: `${a1}${first.toLabel}→${a2}${last.toLabel}`,
        name: `${first.dateJst}〜${last.dateJst} 昇降段 (${events.length}件)`,
        tone: 'mixed',
        hasPromotion,
        hasDemotion,
      };
    }
    if (last.isPromotion) {
      let lowest = first;
      for (const e of events) {
        if (e.toLevel < lowest.toLevel) lowest = e;
      }
      return {
        label: `↓${lowest.toLabel}…↑${last.toLabel} (${events.length}件)`,
        name: `${first.dateJst}〜${last.dateJst} 昇降段 (${events.length}件)`,
        tone: 'mixed',
        hasPromotion,
        hasDemotion,
      };
    }
    let highest = first;
    for (const e of events) {
      if (e.toLevel > highest.toLevel) highest = e;
    }
    return {
      label: `↑${highest.toLabel}…↓${last.toLabel} (${events.length}件)`,
      name: `${first.dateJst}〜${last.dateJst} 昇降段 (${events.length}件)`,
      tone: 'mixed',
      hasPromotion,
      hasDemotion,
    };
  }

  if (hasDemotion) {
    return {
      label: `↓${last.toLabel} (${events.length}件)`,
      name: `${first.dateJst}〜${last.dateJst} 降段 (${events.length}件)`,
      tone: 'demotion',
      hasPromotion,
      hasDemotion,
    };
  }

  return {
    label: `↑${last.toLabel} (${events.length}件)`,
    name: `${first.dateJst}〜${last.dateJst} 昇段 (${events.length}件)`,
    tone: 'promotion',
    hasPromotion,
    hasDemotion,
  };
}
