import { useCallback, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Flag,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type { EChartsCoreOption } from 'echarts';
import {
  computeRankTopPercent,
  formatLevelLabel,
  formatTopPercent,
  GAME_TYPE_META,
  getModeDefinition,
} from '@majsoul-tracker/shared';
import type {
  CurrentRankStatus,
  GameType,
  LevelDistributionSnapshot,
  MatchesResponse,
  Milestone,
  ModeId,
  OverviewResponse,
  StyleShiftsResponse,
  StyleShiftSuggestion,
} from '@majsoul-tracker/shared';
import {
  formatDecimal,
  formatInteger,
  formatJstDateTime,
  formatPercent,
  formatSignedDecimal,
  formatSignedInteger,
  formatSignedPercent,
} from '../lib/format.js';
import {
  buildRankBoundaryLines,
  buildRankColorPieces,
  DEFAULT_PT_LINE_COLOR,
  formatLevelTooltipHtml,
  getLevelBarStyle,
  getLevelColor,
  resolveRankMilestoneEvents,
  summarizeRankMilestoneGroup,
} from '../lib/rankChart.js';
import type { RankMilestoneEvent } from '../lib/rankChart.js';
import { EXTENDED_STAT_CATEGORIES } from '../lib/statsCatalog.js';
import type { MetricFormat } from '../lib/statsCatalog.js';
import { scopedStorageKey } from '../lib/filterScope.js';
import { createEnumParser, parseBoolean, usePersistedState } from '../lib/storage.js';
import { EChart } from './EChart.js';
import type { BrushIndexRange } from './EChart.js';
import type { RangeMode } from './GlobalFilters.js';
import { RankLabel } from './RankLabel.js';

interface DashboardViewProps {
  readonly gameType: GameType;
  readonly overview: OverviewResponse | null;
  readonly matches: MatchesResponse | null;
  readonly styleShifts?: StyleShiftsResponse | null;
  readonly milestones: readonly Milestone[];
  readonly currentRank?: CurrentRankStatus | null;
  readonly levelDistribution?: LevelDistributionSnapshot | null;
  readonly playedModes?: readonly ModeId[];
  readonly storageScopeKey?: string;
  readonly loading: boolean;
  readonly pageOffset: number;
  readonly pageLimit: number;
  readonly onChangePageOffset: (nextOffset: number) => void;
  readonly rangeMode?: RangeMode;
  readonly skipMatches?: number;
  readonly isRangeFiltered?: boolean;
  readonly onApplyDateRange?: (from: string, to: string) => void;
  readonly onApplyMatchCountRange?: (recent: number | null, skip: number) => void;
  readonly onCompareStyleShift?: (suggestion: StyleShiftSuggestion) => void;
  readonly onCreateMilestoneFromStyleShift?: (suggestion: StyleShiftSuggestion) => Promise<void>;
}

type MaWindow = 'ma20' | 'ma50' | 'ma100';
type ChartMode = 'rank' | 'pt' | 'rankProgress';

const parseMaWindow = createEnumParser(['ma20', 'ma50', 'ma100'] as const);
const parseChartMode = createEnumParser(['rank', 'pt', 'rankProgress'] as const);

interface DateGapMilestoneEvent {
  readonly idx: number;
  readonly fromDateJst: string;
  readonly toDateJst: string;
  readonly gapDays: number;
  readonly gapLabel: string;
}

const DATE_GAP_THRESHOLD_DAYS = 30;

function formatDateGapLabel(gapDays: number): string {
  if (gapDays >= 365) {
    const years = Math.floor(gapDays / 365);
    const months = Math.floor((gapDays % 365) / 30);
    return months > 0 ? `+${years}年${months}ヶ月` : `+${years}年`;
  }
  const months = Math.max(1, Math.round(gapDays / 30));
  return `+${months}ヶ月`;
}

/**
 * 期間ブランク日数（30日〜365日+）を対数スケールで 0〜1 に正規化し、
 * ブランクが長いほど濃く・太く・鮮やかなバイオレット寄りの線スタイルを返す。
 */
function getDateGapLineStyle(gapDays: number): {
  readonly color: string;
  readonly width: number;
} {
  const ratio = Math.max(
    0,
    Math.min(1, Math.log(Math.max(gapDays, DATE_GAP_THRESHOLD_DAYS) / DATE_GAP_THRESHOLD_DAYS) / Math.log(365 / DATE_GAP_THRESHOLD_DAYS)),
  );
  const r = Math.round(129 + (167 - 129) * ratio);
  const g = Math.round(140 + (139 - 140) * ratio);
  const b = Math.round(248 + (250 - 248) * ratio);
  const alpha = Number((0.32 + 0.63 * ratio).toFixed(2));
  const width = Number((1.0 + 1.4 * ratio).toFixed(1));
  return {
    color: `rgba(${r}, ${g}, ${b}, ${alpha})`,
    width,
  };
}

function formatMetric(value: number | null, fmt: MetricFormat): string {
  switch (fmt) {
    case 'percent':
      return formatPercent(value);
    case 'integer':
      return formatInteger(value);
    case 'signedInteger':
      return formatSignedInteger(value);
    case 'decimal2':
      return formatDecimal(value, 2);
    case 'count':
      return formatInteger(value);
  }
}

function getRankColors(playerCount: 3 | 4): readonly string[] {
  return playerCount === 3
    ? ['#10b981', '#38bdf8', '#f43f5e']
    : ['#10b981', '#38bdf8', '#f59e0b', '#f43f5e'];
}

function getRankPointBorderColor(rank: number, playerCount: 3 | 4): string {
  if (rank === 1) return '#22c55e';
  if (rank === playerCount) return '#ef4444';
  if (playerCount === 4 && rank === 2) return '#38bdf8';
  return '#94a3b8';
}

function getRankBadgeClass(rank: number, playerCount: 3 | 4): string {
  if (rank === 1) return 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40';
  if (rank === 2) return 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40';
  if (playerCount === 4 && rank === 3) {
    return 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40';
  }
  return 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40';
}

interface BreakdownSlice {
  readonly label: string;
  readonly count: number;
  readonly color: string;
}

const BREAKDOWN_COLORS = {
  riichi: '#38bdf8',
  riichiInstant: '#fb7185',
  call: '#a78bfa',
  dama: '#f59e0b',
} as const;

function buildBreakdownPieOption(
  slices: readonly BreakdownSlice[],
  total: number,
  centerLabel: string,
): EChartsCoreOption {
  return {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      backgroundColor: '#161b22',
      borderColor: '#30363d',
      textStyle: { color: '#e6edf3', fontSize: 12 },
      formatter: (params: unknown) => {
        const p = params as { name?: string; value?: number; percent?: number; color?: string };
        const count = typeof p.value === 'number' ? p.value : 0;
        const pct = total > 0 ? ((count / total) * 100).toFixed(1) : '0.0';
        const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:9999px;background:${p.color ?? '#94a3b8'};margin-right:6px;vertical-align:middle;"></span>`;
        return `${dot}<strong>${p.name ?? ''}</strong>: ${pct}% <span style="color:#94a3b8;">(${count.toLocaleString('ja-JP')}回)</span>`;
      },
    },
    title: {
      text: total.toLocaleString('ja-JP'),
      subtext: centerLabel,
      left: 'center',
      top: '38%',
      itemGap: 2,
      textStyle: {
        color: '#f1f5f9',
        fontSize: 18,
        fontWeight: 700,
      },
      subtextStyle: {
        color: '#94a3b8',
        fontSize: 11,
      },
    },
    series: [
      {
        type: 'pie',
        radius: ['52%', '82%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: false,
        itemStyle: {
          borderColor: '#161b22',
          borderWidth: 2,
          borderRadius: 4,
        },
        label: { show: false },
        labelLine: { show: false },
        emphasis: {
          scale: true,
          scaleSize: 4,
        },
        data: slices.map((s) => ({
          name: s.label,
          value: s.count,
          itemStyle: { color: s.color },
        })),
      },
    ],
  };
}

export function DashboardView({
  gameType,
  overview,
  matches,
  styleShifts = null,
  milestones,
  currentRank = null,
  levelDistribution = null,
  playedModes,
  storageScopeKey = '',
  loading,
  pageOffset,
  pageLimit,
  onChangePageOffset,
  rangeMode = 'date',
  skipMatches = 0,
  isRangeFiltered = false,
  onApplyDateRange,
  onApplyMatchCountRange,
  onCompareStyleShift,
  onCreateMilestoneFromStyleShift,
}: DashboardViewProps) {
  const [maWindow, setMaWindow] = usePersistedState<MaWindow>(
    scopedStorageKey('dashboard.maWindow', storageScopeKey),
    'ma20',
    parseMaWindow,
    { fallbackKey: 'dashboard.maWindow' },
  );
  const [chartMode, setChartMode] = usePersistedState<ChartMode>(
    scopedStorageKey('dashboard.chartMode', storageScopeKey),
    'rank',
    parseChartMode,
    { fallbackKey: 'dashboard.chartMode' },
  );
  const [showRankMilestones, setShowRankMilestones] = usePersistedState<boolean>(
    scopedStorageKey('dashboard.showRankMilestones', storageScopeKey),
    true,
    parseBoolean,
    { fallbackKey: 'dashboard.showRankMilestones' },
  );
  const [showDateMilestones, setShowDateMilestones] = usePersistedState<boolean>(
    scopedStorageKey('dashboard.showDateMilestones', storageScopeKey),
    true,
    parseBoolean,
    { fallbackKey: 'dashboard.showDateMilestones' },
  );
  const [showStyleShifts, setShowStyleShifts] = usePersistedState<boolean>(
    scopedStorageKey('dashboard.showStyleShifts', storageScopeKey),
    true,
    parseBoolean,
    { fallbackKey: 'dashboard.showStyleShifts' },
  );
  const [savingShiftId, setSavingShiftId] = useState<string | null>(null);
  const [savedShiftIds, setSavedShiftIds] = useState<ReadonlySet<string>>(() => new Set());
  const [shiftSaveError, setShiftSaveError] = useState<string | null>(null);
  const [brushSelection, setBrushSelection] = useState<{
    readonly range: BrushIndexRange;
    readonly seriesRef: MatchesResponse['series'] | undefined;
    readonly chartMode: ChartMode;
  } | null>(null);
  const [brushResetKey, setBrushResetKey] = useState(0);

  const isCountMode = rangeMode === 'count';
  const canBrushSelect =
    (isCountMode ? onApplyMatchCountRange !== undefined : onApplyDateRange !== undefined) &&
    (matches?.series.length ?? 0) >= 2;

  const brushRange =
    brushSelection !== null &&
    brushSelection.seriesRef === matches?.series &&
    brushSelection.chartMode === chartMode
      ? brushSelection.range
      : null;

  const handleBrushRangeChange = useCallback(
    (range: BrushIndexRange | null) => {
      if (!range) {
        setBrushSelection(null);
        return;
      }
      setBrushSelection({
        range,
        seriesRef: matches?.series,
        chartMode,
      });
    },
    [matches?.series, chartMode],
  );

  const handleClearBrush = useCallback(() => {
    setBrushSelection(null);
    setBrushResetKey((k) => k + 1);
  }, []);

  const brushPreview = useMemo(() => {
    if (!brushRange) return null;
    const series = matches?.series ?? [];
    if (series.length < 2) return null;
    const rawStart = Math.max(0, Math.min(series.length - 1, brushRange.startIndex));
    const rawEnd = Math.max(0, Math.min(series.length - 1, brushRange.endIndex));
    const startIdx = Math.min(rawStart, rawEnd);
    const endIdx = Math.max(rawStart, rawEnd);
    const startPoint = series[startIdx];
    const endPoint = series[endIdx];
    if (!startPoint || !endPoint) return null;

    const fromDate = startPoint.dateJst <= endPoint.dateJst ? startPoint.dateJst : endPoint.dateJst;
    const toDate = startPoint.dateJst <= endPoint.dateJst ? endPoint.dateJst : startPoint.dateJst;
    const matched = isCountMode
      ? series.slice(startIdx, endIdx + 1)
      : series.filter((p) => p.dateJst >= fromDate && p.dateJst <= toDate);
    if (matched.length === 0) return null;

    const totalGradingScore = matched.reduce((acc, p) => acc + p.gradingScore, 0);
    const avgRank = matched.reduce((acc, p) => acc + p.rank, 0) / matched.length;
    const startLevel = matched[0]?.level ?? null;
    const endLevel = matched[matched.length - 1]?.level ?? null;
    const startLevelLabel = formatLevelLabel(startLevel);
    const endLevelLabel = formatLevelLabel(endLevel);
    const nextRecent = matched.length;
    const nextSkip = skipMatches + (series.length - 1 - endIdx);

    return {
      fromDate,
      toDate,
      startMatchIndex: startPoint.index,
      endMatchIndex: endPoint.index,
      matchCount: matched.length,
      totalGradingScore,
      avgRank,
      startLevel,
      endLevel,
      startLevelLabel,
      endLevelLabel,
      nextRecent,
      nextSkip,
    };
  }, [brushRange, matches, isCountMode, skipMatches]);

  const handleApplyBrushRange = useCallback(() => {
    if (!brushPreview) return;
    if (isCountMode && onApplyMatchCountRange) {
      onApplyMatchCountRange(brushPreview.nextRecent, brushPreview.nextSkip);
    } else if (onApplyDateRange) {
      onApplyDateRange(brushPreview.fromDate, brushPreview.toDate);
    } else {
      return;
    }
    setBrushSelection(null);
    setBrushResetKey((k) => k + 1);
  }, [brushPreview, isCountMode, onApplyMatchCountRange, onApplyDateRange]);

  const meta = GAME_TYPE_META[gameType];
  const rankColors = getRankColors(meta.playerCount);

  const rankMilestones = useMemo<readonly RankMilestoneEvent[]>(
    () => resolveRankMilestoneEvents(matches?.series ?? [], matches?.rankEvents),
    [matches],
  );

  const dateGapMilestones = useMemo<readonly DateGapMilestoneEvent[]>(() => {
    const series = matches?.series ?? [];
    const events: DateGapMilestoneEvent[] = [];
    for (let i = 1; i < series.length; i += 1) {
      const prev = series[i - 1]!;
      const curr = series[i]!;
      if (prev.dateJst === curr.dateJst) continue;
      const prevMs = Date.parse(`${prev.dateJst}T00:00:00Z`);
      const currMs = Date.parse(`${curr.dateJst}T00:00:00Z`);
      if (!Number.isFinite(prevMs) || !Number.isFinite(currMs)) continue;
      const gapDays = Math.round((currMs - prevMs) / 86_400_000);
      if (gapDays >= DATE_GAP_THRESHOLD_DAYS) {
        events.push({
          idx: i,
          fromDateJst: prev.dateJst,
          toDateJst: curr.dateJst,
          gapDays,
          gapLabel: formatDateGapLabel(gapDays),
        });
      }
    }
    return events;
  }, [matches]);

  const styleShiftSuggestions = useMemo(
    () => styleShifts?.suggestions ?? [],
    [styleShifts],
  );

  const milestoneDateSet = useMemo(
    () => new Set(milestones.map((m) => m.dateJst)),
    [milestones],
  );

  const handleRegisterStyleShiftMilestone = useCallback(
    async (suggestion: StyleShiftSuggestion) => {
      if (!onCreateMilestoneFromStyleShift) return;
      setSavingShiftId(suggestion.id);
      setShiftSaveError(null);
      try {
        await onCreateMilestoneFromStyleShift(suggestion);
        setSavedShiftIds((prev) => {
          const next = new Set(prev);
          next.add(suggestion.id);
          return next;
        });
      } catch (err: unknown) {
        setShiftSaveError(err instanceof Error ? err.message : String(err));
      } finally {
        setSavingShiftId(null);
      }
    },
    [onCreateMilestoneFromStyleShift],
  );

  const { pieces: rankColorPieces, presentTiers: presentRankTiers } = useMemo(
    () => buildRankColorPieces(matches?.series ?? []),
    [matches],
  );

  const chartOption = useMemo<EChartsCoreOption>(() => {
    const series = matches?.series ?? [];
    const brushOption: Record<string, unknown> = canBrushSelect
      ? {
          toolbox: { show: false },
          brush: {
            toolbox: ['lineX'],
            xAxisIndex: 0,
            brushType: 'lineX',
            brushMode: 'single',
            transformable: true,
            removeOnClick: true,
            brushStyle: {
              borderWidth: 1,
              color: 'rgba(16, 185, 129, 0.16)',
              borderColor: 'rgba(16, 185, 129, 0.8)',
            },
            outOfBrush: {
              colorAlpha: 1,
            },
            throttleType: 'debounce',
            throttleDelay: 50,
          },
        }
      : {};
    const spansMultipleYears =
      series.length > 1 &&
      series[0]!.dateJst.slice(0, 4) !== series[series.length - 1]!.dateJst.slice(0, 4);
    const xLabels = series.map((p) =>
      spansMultipleYears
        ? `#${p.index} (${p.dateJst.slice(2).replaceAll('-', '/')})`
        : `#${p.index} (${p.dateJst.slice(5)})`,
    );

    // マイルストーン日付に該当する最初の対局インデックスを探す
    const milestoneLines = milestones
      .map((ms) => {
        const idx = series.findIndex((p) => p.dateJst >= ms.dateJst);
        if (idx === -1) return null;
        return {
          xAxis: idx,
          name: `${ms.dateJst} ${ms.title}`,
          label: {
            formatter: ms.title,
            color: '#fbbf24',
            backgroundColor: 'rgba(15, 23, 42, 0.85)',
            padding: [2, 5],
            borderRadius: 3,
            fontSize: 11,
          },
          lineStyle: {
            color: '#f59e0b',
            type: 'dashed' as const,
            width: 1.5,
          },
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);

    const dateGapEventByIdx = new Map<number, DateGapMilestoneEvent>();
    for (const ev of dateGapMilestones) {
      dateGapEventByIdx.set(ev.idx, ev);
    }

    const dateGapLines = showDateMilestones
      ? dateGapMilestones.map((ev) => {
          const style = getDateGapLineStyle(ev.gapDays);
          return {
            xAxis: ev.idx,
            name: `${ev.fromDateJst} → ${ev.toDateJst} (${ev.gapLabel})`,
            label: {
              show: false,
              position: 'insideStartTop' as const,
              rotate: 0,
              offset: [0, 4],
              formatter: `${ev.toDateJst.slice(2).replaceAll('-', '/')} (${ev.gapLabel})`,
              color: '#e0e7ff',
              backgroundColor: 'rgba(49, 46, 129, 0.92)',
              borderColor: 'rgba(167, 139, 250, 0.65)',
              borderWidth: 1,
              padding: [2, 6],
              borderRadius: 3,
              fontSize: 10,
            },
            lineStyle: {
              color: style.color,
              type: 'dashed' as const,
              width: style.width,
            },
            emphasis: {
              label: {
                show: true,
              },
              lineStyle: {
                color: '#c4b5fd',
                width: Number((style.width + 0.8).toFixed(1)),
              },
            },
          };
        })
      : [];

    const styleShiftEventByIdx = new Map<number, StyleShiftSuggestion>();
    const styleShiftLines = showStyleShifts
      ? styleShiftSuggestions
          .filter((s) => s.kind === 'shift')
          .map((s) => {
            const idx = series.findIndex((p) => p.dateJst >= s.dateJst);
            if (idx === -1) return null;
            styleShiftEventByIdx.set(idx, s);
            return {
              xAxis: idx,
              name: `${s.dateJst} 打ち方変化: ${s.headline}`,
              label: {
                show: false,
                position: 'insideStartTop' as const,
                rotate: 0,
                offset: [0, 18],
                formatter: `変化 ${s.dateJst.slice(5)} (${s.headline})`,
                color: '#cffafe',
                backgroundColor: 'rgba(8, 51, 68, 0.94)',
                borderColor: 'rgba(34, 211, 238, 0.7)',
                borderWidth: 1,
                padding: [2, 6],
                borderRadius: 3,
                fontSize: 10,
              },
              lineStyle: {
                color: s.confidence === 'high' ? 'rgba(34, 211, 238, 0.85)' : 'rgba(34, 211, 238, 0.55)',
                type: 'dotted' as const,
                width: s.confidence === 'high' ? 2 : 1.5,
              },
              emphasis: {
                label: { show: true },
                lineStyle: { color: '#67e8f9', width: 2.5 },
              },
            };
          })
          .filter((v): v is NonNullable<typeof v> => v !== null)
      : [];

    const styleAnomalyRanges: Array<{
      readonly startIdx: number;
      readonly endIdx: number;
      readonly suggestion: StyleShiftSuggestion;
    }> = [];
    if (showStyleShifts) {
      for (const s of styleShiftSuggestions) {
        if (s.kind !== 'anomaly' || !s.endDateJst) continue;
        const startIdx = series.findIndex((p) => p.dateJst >= s.dateJst);
        if (startIdx === -1) continue;
        let endIdx = -1;
        for (let i = series.length - 1; i >= startIdx; i -= 1) {
          if (series[i]!.dateJst <= s.endDateJst) {
            endIdx = i;
            break;
          }
        }
        if (endIdx < startIdx) continue;
        styleAnomalyRanges.push({ startIdx, endIdx, suggestion: s });
      }
    }

    const styleAnomalyAreas = styleAnomalyRanges.map((r) => [
      {
        xAxis: r.startIdx,
        name: `一時的変化: ${r.suggestion.headline}`,
        itemStyle: {
          color:
            r.suggestion.confidence === 'high'
              ? 'rgba(20, 184, 166, 0.14)'
              : 'rgba(20, 184, 166, 0.09)',
          borderColor: 'rgba(45, 212, 191, 0.35)',
          borderWidth: 1,
          borderType: 'dashed' as const,
        },
        label: {
          show: false,
        },
      },
      {
        xAxis: r.endIdx,
      },
    ]);

    const formatStyleShiftTooltipLines = (idx: number): string[] => {
      if (!showStyleShifts) return [];
      const extra: string[] = [];
      const shiftEv = styleShiftEventByIdx.get(idx);
      if (shiftEv) {
        extra.push(
          `<div style="margin-top:4px;color:#67e8f9;font-weight:600;">打ち方変化候補: ${shiftEv.headline}</div>`,
        );
      }
      for (const r of styleAnomalyRanges) {
        if (idx >= r.startIdx && idx <= r.endIdx) {
          extra.push(
            `<div style="margin-top:4px;color:#5eead4;font-weight:600;">一時的変化期間 (${r.suggestion.dateJst}〜${r.suggestion.endDateJst}): ${r.suggestion.headline}</div>`,
          );
        }
      }
      return extra;
    };

    if (chartMode === 'pt' || chartMode === 'rankProgress') {
      const isRankProgress = chartMode === 'rankProgress';
      const rankEventsByIdx = new Map<number, RankMilestoneEvent[]>();
      for (const ev of rankMilestones) {
        const list = rankEventsByIdx.get(ev.idx);
        if (list) {
          list.push(ev);
        } else {
          rankEventsByIdx.set(ev.idx, [ev]);
        }
      }

      const rankMilestoneLines = showRankMilestones
        ? [...rankEventsByIdx.entries()].map(([idx, evs]) => {
            const summary = summarizeRankMilestoneGroup(evs);
            const isPromoOnly = summary.tone === 'promotion';
            return {
              xAxis: idx,
              name: summary.name,
              label: {
                show: false,
                position: 'end' as const,
                rotate: 0,
                offset: [0, 22],
                formatter: summary.label,
                color: isPromoOnly ? '#6ee7b7' : '#fda4af',
                backgroundColor: isPromoOnly
                  ? 'rgba(6, 78, 59, 0.92)'
                  : 'rgba(136, 19, 55, 0.92)',
                borderColor: isPromoOnly
                  ? 'rgba(16, 185, 129, 0.55)'
                  : 'rgba(244, 63, 94, 0.55)',
                borderWidth: 1,
                padding: [2, 6],
                borderRadius: 3,
                fontSize: 10,
              },
              lineStyle: {
                color: isPromoOnly ? 'rgba(16, 185, 129, 0.55)' : 'rgba(244, 63, 94, 0.55)',
                type: 'dotted' as const,
                width: 1.5,
              },
              emphasis: {
                label: {
                  show: true,
                },
                lineStyle: {
                  color: isPromoOnly ? '#10b981' : '#f43f5e',
                  width: 2.2,
                },
              },
            };
          })
        : [];

      const rankMilestonePoints: Array<Record<string, unknown>> = [];
      if (showRankMilestones) {
        for (const [idx, evs] of rankEventsByIdx.entries()) {
          const anchorEv = evs[0]!;
          const yVal = isRankProgress ? anchorEv.rankProgressPt : anchorEv.cumulativeGradingScore;
          if (yVal === null) continue;
          const summary = summarizeRankMilestoneGroup(evs);
          if (summary.hasDemotion && summary.hasPromotion) {
            rankMilestonePoints.push(
              {
                name: `${summary.name} (降段あり)`,
                coord: [idx, yVal],
                symbol: 'circle',
                symbolSize: 8,
                symbolOffset: [-5, 0],
                itemStyle: {
                  color: '#f43f5e',
                  borderColor: '#0d1117',
                  borderWidth: 1.5,
                },
                label: { show: false },
              },
              {
                name: `${summary.name} (昇段あり)`,
                coord: [idx, yVal],
                symbol: 'circle',
                symbolSize: 8,
                symbolOffset: [5, 0],
                itemStyle: {
                  color: '#10b981',
                  borderColor: '#0d1117',
                  borderWidth: 1.5,
                },
                label: { show: false },
              },
            );
          } else {
            const isPromo = summary.tone === 'promotion';
            rankMilestonePoints.push({
              name: summary.name,
              coord: [idx, yVal],
              symbol: 'circle',
              symbolSize: 8,
              itemStyle: {
                color: isPromo ? '#10b981' : '#f43f5e',
                borderColor: '#0d1117',
                borderWidth: 1.5,
              },
              label: { show: false },
            });
          }
        }
      }

      // 段位推移モード用: 各段位の境界線とY軸レンジを構築
      const {
        lines: rankBoundaryLines,
        rankYMin,
        rankYMax,
      } = isRankProgress
        ? buildRankBoundaryLines(series)
        : { lines: [], rankYMin: undefined, rankYMax: undefined };

      const ptSeriesName = isRankProgress ? '段位推移' : '累積段位pt';

      return {
        ...brushOption,
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          backgroundColor: '#161b22',
          borderColor: '#30363d',
          textStyle: { color: '#e6edf3', fontSize: 12 },
          formatter: (params: unknown) => {
            const list = Array.isArray(params) ? params : [params];
            const first = list[0] as { dataIndex?: number } | undefined;
            const idx = first?.dataIndex;
            if (typeof idx !== 'number') return '';
            const point = series[idx];
            if (!point) return '';

            const cumStr = formatSignedInteger(point.cumulativeGradingScore);
            const deltaStr = formatSignedInteger(point.gradingScore);
            const levelLabel = formatLevelLabel(point.level);
            const levelColor = getLevelColor(point.level);
            const rankEventsAtIdx = rankEventsByIdx.get(idx);

            const lines = [
              `<div style="font-weight:600;margin-bottom:4px;">#${point.index} (${point.dateJst})</div>`,
            ];

            if (isRankProgress && levelLabel) {
              const inRankStr =
                point.levelPt !== null && point.levelMaxPt !== null
                  ? ` <strong>${point.levelPt.toLocaleString('ja-JP')} / ${point.levelMaxPt.toLocaleString('ja-JP')} pt</strong>`
                  : '';
              lines.push(
                `<div>段位: ${formatLevelTooltipHtml(point.level, levelLabel)}${inRankStr} <span style="color:#94a3b8;">(今回 ${deltaStr} pt)</span></div>`,
              );
              if (point.levelPt !== null && point.levelMaxPt !== null) {
                const remain = Math.max(0, point.levelMaxPt - point.levelPt);
                lines.push(
                  `<div style="color:#94a3b8;">昇段まであと ${remain.toLocaleString('ja-JP')} pt / 期間累積 ${cumStr} pt</div>`,
                );
              }
            } else {
              lines.push(
                `<div>累積段位pt: <strong style="color:${levelColor};">${cumStr} pt</strong> <span style="color:#94a3b8;">(今回 ${deltaStr} pt)</span></div>`,
              );
              if (levelLabel) {
                const inRankStr =
                  point.levelPt !== null && point.levelMaxPt !== null
                    ? ` <span style="color:#94a3b8;">(${point.levelPt.toLocaleString('ja-JP')} / ${point.levelMaxPt.toLocaleString('ja-JP')} pt)</span>`
                    : '';
                lines.push(
                  `<div>段位: ${formatLevelTooltipHtml(point.level, levelLabel)}${inRankStr}</div>`,
                );
              }
            }

            if (rankEventsAtIdx && rankEventsAtIdx.length === 1) {
              const ev = rankEventsAtIdx[0]!;
              const color = ev.isPromotion ? '#6ee7b7' : '#fda4af';
              const badge = ev.isPromotion ? '↑ 昇段' : '↓ 降段';
              const extraMeta = !ev.inFilteredMatches
                ? ` <span style="color:#94a3b8;font-weight:400;">(${ev.dateJst}${ev.modeShortLabel ? `・${ev.modeShortLabel}` : '・他卓'})</span>`
                : '';
              lines.push(
                `<div style="margin-top:4px;color:${color};font-weight:600;">${badge}: ${ev.fromLabel} → ${ev.toLabel}${extraMeta}</div>`,
              );
            } else if (rankEventsAtIdx && rankEventsAtIdx.length > 1) {
              const hasExternal = rankEventsAtIdx.some((e) => !e.inFilteredMatches);
              lines.push(
                `<div style="margin-top:4px;color:#e2e8f0;font-weight:600;">昇降段履歴（${hasExternal ? '他卓含む ' : ''}${rankEventsAtIdx.length}件）:</div>`,
              );
              const MAX_VISIBLE = 16;
              const itemsToRender =
                rankEventsAtIdx.length <= MAX_VISIBLE
                  ? rankEventsAtIdx
                  : [
                      ...rankEventsAtIdx.slice(0, 6),
                      null,
                      ...rankEventsAtIdx.slice(rankEventsAtIdx.length - 6),
                    ];
              for (const ev of itemsToRender) {
                if (ev === null) {
                  lines.push(
                    `<div style="color:#64748b;font-size:11px;padding-left:6px;">… 他 ${rankEventsAtIdx.length - 12} 件 …</div>`,
                  );
                  continue;
                }
                const color = ev.isPromotion ? '#6ee7b7' : '#fda4af';
                const arrow = ev.isPromotion ? '↑' : '↓';
                const modeNote =
                  !ev.inFilteredMatches && ev.modeShortLabel
                    ? ` <span style="color:#64748b;">(${ev.modeShortLabel})</span>`
                    : '';
                lines.push(
                  `<div style="font-size:11px;line-height:1.35;padding-left:6px;"><span style="color:#94a3b8;">${ev.dateJst}</span> <span style="color:${color};font-weight:600;">${arrow} ${ev.fromLabel} → ${ev.toLabel}</span>${modeNote}</div>`,
                );
              }
            }
            const dateGapEvent = dateGapEventByIdx.get(idx);
            if (dateGapEvent) {
              lines.push(
                `<div style="margin-top:4px;color:#c7d2fe;font-weight:600;">期間ブランク: ${dateGapEvent.fromDateJst} → ${dateGapEvent.toDateJst} (${dateGapEvent.gapLabel} / ${dateGapEvent.gapDays}日)</div>`,
              );
            }
            lines.push(...formatStyleShiftTooltipLines(idx));
            return lines.join('');
          },
        },
        grid: { left: isRankProgress ? 88 : 52, right: 20, top: 36, bottom: 32 },
        xAxis: {
          type: 'category',
          data: xLabels,
          axisLine: { lineStyle: { color: '#334155' } },
          axisLabel: { color: '#94a3b8', fontSize: 11 },
        },
        yAxis: isRankProgress
          ? {
              type: 'value',
              min: rankYMin,
              max: rankYMax,
              axisLabel: { show: false },
              axisTick: { show: false },
              splitLine: { lineStyle: { color: '#1e293b' } },
            }
          : {
              type: 'value',
              axisLabel: { color: '#94a3b8', fontSize: 11 },
              splitLine: { lineStyle: { color: '#1e293b' } },
            },
        ...(rankColorPieces.length > 0
          ? {
              visualMap: {
                type: 'piecewise',
                show: false,
                dimension: 0,
                seriesIndex: 0,
                pieces: rankColorPieces,
                outOfRange: { color: DEFAULT_PT_LINE_COLOR },
              },
            }
          : {}),
        series: [
          {
            name: ptSeriesName,
            type: 'line',
            data: series.map((p) =>
              isRankProgress ? p.rankProgressPt : p.cumulativeGradingScore,
            ),
            smooth: false,
            showSymbol: series.length <= 60,
            lineStyle:
              rankColorPieces.length > 0
                ? { width: 2 }
                : { width: 2, color: DEFAULT_PT_LINE_COLOR },
            areaStyle:
              rankColorPieces.length > 0
                ? { opacity: 0.14 }
                : { color: 'rgba(56, 189, 248, 0.12)' },
            markPoint: {
              silent: true,
              data: rankMilestonePoints,
            },
            markLine: {
              symbol: ['none', 'none'],
              data: [
                ...(isRankProgress
                  ? rankBoundaryLines
                  : [
                      {
                        yAxis: 0,
                        lineStyle: { color: '#475569', type: 'dashed' },
                        label: { show: false },
                      },
                    ]),
                ...rankMilestoneLines,
                ...dateGapLines,
                ...styleShiftLines,
                ...milestoneLines,
              ],
            },
            ...(styleAnomalyAreas.length > 0
              ? {
                  markArea: {
                    silent: true,
                    data: styleAnomalyAreas,
                  },
                }
              : {}),
          },
        ],
      };
    }

    const maLabel = maWindow === 'ma20' ? '20戦移動平均' : maWindow === 'ma50' ? '50戦移動平均' : '100戦移動平均';
    const maData = series.map((p) => {
      const val = p[maWindow];
      return val !== null ? Number(val.toFixed(3)) : null;
    });
    const pointSymbolSize =
      series.length <= 50 ? 9 : series.length <= 100 ? 7.5 : series.length <= 200 ? 5.5 : 4;
    const pointBorderWidth = series.length <= 100 ? 2.5 : 1.8;

    return {
      ...brushOption,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#161b22',
        borderColor: '#30363d',
        textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex;
          if (typeof idx !== 'number') return '';
          const point = series[idx];
          if (!point) return '';

          const rankColor = getRankPointBorderColor(point.rank, meta.playerCount);
          const maVal = maData[idx];
          const lines = [
            `<div style="font-weight:600;margin-bottom:4px;">#${point.index} (${point.dateJst})</div>`,
            `<div><span style="display:inline-block;width:8px;height:8px;border-radius:9999px;border:2px solid ${rankColor};background:#161b22;margin-right:6px;vertical-align:middle;"></span>対局順位: <strong style="color:${rankColor};">${point.rank}位</strong></div>`,
          ];
          if (maVal !== null && maVal !== undefined) {
            lines.push(
              `<div style="color:#94a3b8;"><span style="display:inline-block;width:10px;border-top:1.5px dashed rgba(148,163,184,0.7);margin-right:6px;vertical-align:middle;"></span>${maLabel}: <strong style="color:#cbd5e1;">${maVal.toFixed(3)}</strong></div>`,
            );
          }
          lines.push(...formatStyleShiftTooltipLines(idx));
          return lines.join('');
        },
      },
      legend: {
        top: 0,
        right: 12,
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      grid: { left: 42, right: 20, top: 28, bottom: 26 },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#94a3b8', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        inverse: true,
        min: 1,
        max: meta.playerCount,
        interval: 1,
        axisLabel: { color: '#94a3b8', fontSize: 11, formatter: '{value}位' },
        splitLine: { lineStyle: { color: '#1e293b' } },
      },
      series: [
        {
          name: maLabel,
          type: 'line',
          z: 1,
          data: maData,
          smooth: false,
          showSymbol: false,
          lineStyle: { width: 1.5, color: 'rgba(148, 163, 184, 0.38)', type: 'dashed' },
          itemStyle: { color: 'rgba(148, 163, 184, 0.55)' },
          markLine: {
            symbol: ['none', 'none'],
            data: [
              {
                yAxis: meta.baseAvgRank,
                lineStyle: { color: '#475569', type: 'dashed' },
                label: {
                  formatter: `基準 ${meta.baseAvgRank.toFixed(2)}`,
                  color: '#94a3b8',
                  fontSize: 10,
                },
              },
              ...dateGapLines,
              ...styleShiftLines,
              ...milestoneLines,
            ],
          },
          ...(styleAnomalyAreas.length > 0
            ? {
                markArea: {
                  silent: true,
                  data: styleAnomalyAreas,
                },
              }
            : {}),
        },
        {
          name: '対局順位',
          type: 'line',
          z: 3,
          symbol: 'circle',
          showSymbol: true,
          showAllSymbol: true,
          symbolSize: pointSymbolSize,
          lineStyle: {
            width: series.length <= 100 ? 2 : 1.5,
            color: 'rgba(148, 163, 184, 0.65)',
          },
          itemStyle: {
            color: '#161b22',
            borderColor: '#94a3b8',
            borderWidth: pointBorderWidth,
          },
          data: series.map((p) => ({
            value: p.rank,
            itemStyle: {
              color: '#161b22',
              borderColor: getRankPointBorderColor(p.rank, meta.playerCount),
              borderWidth: pointBorderWidth,
            },
          })),
        },
      ],
    };
  }, [
    matches,
    milestones,
    rankMilestones,
    dateGapMilestones,
    rankColorPieces,
    showRankMilestones,
    showDateMilestones,
    showStyleShifts,
    styleShiftSuggestions,
    maWindow,
    chartMode,
    canBrushSelect,
    meta.playerCount,
    meta.baseAvgRank,
  ]);

  const winBreakdown = useMemo(() => {
    const ext = overview?.extended;
    const slices: readonly BreakdownSlice[] = [
      { label: '立直', count: ext?.riichiWinCount ?? 0, color: BREAKDOWN_COLORS.riichi },
      { label: '副露', count: ext?.callWinCount ?? 0, color: BREAKDOWN_COLORS.call },
      { label: 'ダマ', count: ext?.damaWinCount ?? 0, color: BREAKDOWN_COLORS.dama },
    ];
    const total = slices.reduce((acc, s) => acc + s.count, 0);
    return {
      slices,
      total,
      option: buildBreakdownPieOption(slices, total, '和了'),
    };
  }, [overview]);

  const dealInBreakdown = useMemo(() => {
    const ext = overview?.extended;
    const slices: readonly BreakdownSlice[] = [
      { label: '立直', count: ext?.dealInToRiichiCount ?? 0, color: BREAKDOWN_COLORS.riichi },
      { label: '副露', count: ext?.dealInToCallCount ?? 0, color: BREAKDOWN_COLORS.call },
      { label: 'ダマ', count: ext?.dealInToDamaCount ?? 0, color: BREAKDOWN_COLORS.dama },
    ];
    const total = slices.reduce((acc, s) => acc + s.count, 0);
    return {
      slices,
      total,
      option: buildBreakdownPieOption(slices, total, '放銃'),
    };
  }, [overview]);

  const dealInSelfStateBreakdown = useMemo(() => {
    const ext = overview?.extended;
    const estDealIns =
      ext && ext.roundCount > 0 && ext.dealInRate !== null
        ? Math.round(ext.roundCount * ext.dealInRate)
        : 0;

    if (
      !ext ||
      estDealIns <= 0 ||
      ext.dealInWhileRiichiRate === null ||
      ext.dealInWhileCallRate === null
    ) {
      const emptySlices: readonly BreakdownSlice[] = [
        { label: '立直（宣言牌）', count: 0, color: BREAKDOWN_COLORS.riichiInstant },
        { label: '立直（宣言牌除く）', count: 0, color: BREAKDOWN_COLORS.riichi },
        { label: '副露', count: 0, color: BREAKDOWN_COLORS.call },
        { label: '門前', count: 0, color: BREAKDOWN_COLORS.dama },
      ];
      return {
        slices: emptySlices,
        total: 0,
        option: buildBreakdownPieOption(emptySlices, 0, '放銃'),
      };
    }

    const riichiTotalCount = Math.round(estDealIns * ext.dealInWhileRiichiRate);
    const nonInstantRatio =
      ext.riichiDealInRate !== null &&
      ext.riichiDealInRate > 0 &&
      ext.riichiNonInstantDealInRate !== null
        ? Math.min(1, Math.max(0, ext.riichiNonInstantDealInRate / ext.riichiDealInRate))
        : 0;
    const riichiNonInstantCount = Math.round(riichiTotalCount * nonInstantRatio);
    const riichiInstantCount = Math.max(0, riichiTotalCount - riichiNonInstantCount);
    const callCount = Math.round(estDealIns * ext.dealInWhileCallRate);
    const menzenCount = Math.max(
      0,
      estDealIns - riichiInstantCount - riichiNonInstantCount - callCount,
    );

    const slices: readonly BreakdownSlice[] = [
      { label: '立直（宣言牌）', count: riichiInstantCount, color: BREAKDOWN_COLORS.riichiInstant },
      { label: '立直（宣言牌除く）', count: riichiNonInstantCount, color: BREAKDOWN_COLORS.riichi },
      { label: '副露', count: callCount, color: BREAKDOWN_COLORS.call },
      { label: '門前', count: menzenCount, color: BREAKDOWN_COLORS.dama },
    ];
    const total = slices.reduce((acc, s) => acc + s.count, 0);
    return {
      slices,
      total,
      option: buildBreakdownPieOption(slices, total, '放銃'),
    };
  }, [overview]);

  if (loading && !overview) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#161b22] p-12 text-center text-sm text-slate-400">
        データを読み込み中...
      </div>
    );
  }

  const basic = overview?.basic;
  const extended = overview?.extended;
  const rankPerf = overview?.rankPerformance;
  const winDealInDiff =
    extended?.winRate !== null &&
    extended?.winRate !== undefined &&
    extended?.dealInRate !== null &&
    extended?.dealInRate !== undefined
      ? extended.winRate - extended.dealInRate
      : null;
  const availableModeCount =
    playedModes !== undefined ? playedModes.length : meta.modeIds.length;
  const isModeFiltered =
    overview !== null &&
    availableModeCount > 0 &&
    overview.modeIds.length > 0 &&
    overview.modeIds.length < availableModeCount;
  const resolvedPeriodText =
    overview?.from && overview?.to
      ? overview.from === overview.to
        ? overview.from
        : `${overview.from} 〜 ${overview.to}`
      : null;
  const totalMatches = matches?.total ?? 0;
  const currentPage = Math.floor(pageOffset / pageLimit) + 1;
  const totalPages = Math.max(1, Math.ceil(totalMatches / pageLimit));

  return (
    <div className="space-y-5">
      {/* 1. 基本戦績サマリー */}
      <section className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-200">
            基本戦績サマリー（{meta.label}）
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
            {resolvedPeriodText && (
              <span className="whitespace-nowrap rounded bg-slate-900/90 px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-slate-800">
                {resolvedPeriodText}
              </span>
            )}
            <span className="whitespace-nowrap">
              {basic?.matchCount ?? 0} 戦 / {extended?.roundCount ?? 0} 局
            </span>
          </div>
        </div>

        {/* KPI カード群 */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-6">
          <div className="rounded-lg border border-slate-800/80 bg-[#0d1117] p-2.5 sm:p-3">
            <div className="whitespace-nowrap text-[11px] text-slate-400">平均順位</div>
            <div
              className={`mt-1 whitespace-nowrap text-lg font-bold tabular-nums sm:text-xl ${
                basic?.avgRank !== null && basic?.avgRank !== undefined
                  ? basic.avgRank < meta.baseAvgRank
                    ? 'text-emerald-400'
                    : basic.avgRank > meta.baseAvgRank
                      ? 'text-rose-400'
                      : 'text-slate-100'
                  : 'text-slate-400'
              }`}
            >
              {formatDecimal(basic?.avgRank, 3)}
            </div>
            <div className="mt-0.5 whitespace-nowrap text-[10px] text-slate-500">
              基準 {meta.baseAvgRank.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-[#0d1117] p-2.5 sm:p-3">
            <div className="whitespace-nowrap text-[11px] text-slate-400">
              和銃差<span className="hidden sm:inline">（和了−放銃）</span>
            </div>
            <div
              className={`mt-1 whitespace-nowrap text-lg font-bold tabular-nums sm:text-xl ${
                winDealInDiff === null
                  ? 'text-slate-400'
                  : winDealInDiff > 0
                    ? 'text-emerald-300'
                    : winDealInDiff < 0
                      ? 'text-rose-400'
                      : 'text-slate-100'
              }`}
            >
              {formatSignedPercent(winDealInDiff)}
            </div>
            <div className="mt-0.5 whitespace-nowrap text-[10px] text-slate-500 tabular-nums">
              調整打点効率 {formatSignedInteger(extended?.netPointEfficiency)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-[#0d1117] p-2.5 sm:p-3">
            <div className="whitespace-nowrap text-[11px] text-slate-400">和了率</div>
            <div className="mt-1 whitespace-nowrap text-lg font-bold text-emerald-300 tabular-nums sm:text-xl">
              {formatPercent(extended?.winRate)}
            </div>
            <div className="mt-0.5 whitespace-nowrap text-[10px] text-slate-500 tabular-nums">
              平均打点 {formatInteger(extended?.avgWinScore)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-[#0d1117] p-2.5 sm:p-3">
            <div className="whitespace-nowrap text-[11px] text-slate-400">放銃率</div>
            <div className="mt-1 whitespace-nowrap text-lg font-bold text-rose-300 tabular-nums sm:text-xl">
              {formatPercent(extended?.dealInRate)}
            </div>
            <div className="mt-0.5 whitespace-nowrap text-[10px] text-slate-500 tabular-nums">
              平均放銃点 {formatInteger(extended?.avgDealInScore)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-[#0d1117] p-2.5 sm:p-3">
            <div className="whitespace-nowrap text-[11px] text-slate-400">立直率</div>
            <div className="mt-1 whitespace-nowrap text-lg font-bold text-sky-300 tabular-nums sm:text-xl">
              {formatPercent(extended?.riichiRate)}
            </div>
            <div className="mt-0.5 whitespace-nowrap text-[10px] text-slate-500 tabular-nums">
              立直和了率 {formatPercent(extended?.riichiWinRate)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/80 bg-[#0d1117] p-2.5 sm:p-3">
            <div className="whitespace-nowrap text-[11px] text-slate-400">副露率</div>
            <div className="mt-1 whitespace-nowrap text-lg font-bold text-violet-300 tabular-nums sm:text-xl">
              {formatPercent(extended?.callRate)}
            </div>
            <div className="mt-0.5 whitespace-nowrap text-[10px] text-slate-500 tabular-nums">
              副露後和了率 {formatPercent(extended?.callWinRate)}
            </div>
          </div>
        </div>

        {/* 着順分布 ＋ 段位パフォーマンス（横並び・高さ揃え） */}
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-[2fr_1fr]">
          {/* 着順分布 横向き棒グラフ */}
          <div className="flex flex-col justify-between rounded-lg border border-slate-800/80 bg-[#0d1117] p-3.5">
            {(() => {
              const counts = basic?.rankCounts ?? Array.from({ length: meta.playerCount }, () => 0);
              const rates = basic?.rankRates ?? Array.from({ length: meta.playerCount }, () => null);
              const maxPct = Math.max(...rates.map((r) => (r !== null ? r * 100 : 0)), 0);
              const scaleMax = Math.min(100, Math.max(50, Math.ceil((maxPct + 5) / 10) * 10));
              const evenPct = 100 / meta.playerCount;
              const evenLeft = (evenPct / scaleMax) * 100;
              const rentaiRate = basic?.rentaiRate ?? null;
              const rentaiBase = 2 / meta.playerCount;
              const rentaiBadgeClass =
                rentaiRate === null
                  ? 'bg-slate-800/80 text-slate-400 ring-1 ring-slate-700'
                  : rentaiRate > rentaiBase + 1e-9
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                    : rentaiRate < rentaiBase - 1e-9
                      ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40'
                      : 'bg-slate-800/80 text-slate-200 ring-1 ring-slate-600/80';

              return (
                <>
                  <div className="mb-2.5 grid grid-cols-[40px_1fr_92px] items-center gap-2 text-xs sm:grid-cols-[44px_1fr_112px] sm:gap-3">
                    <span className="whitespace-nowrap font-medium text-slate-300">着順分布</span>
                    <div className="relative h-5">
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded bg-slate-800/95 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200 ring-1 ring-slate-600/80 tabular-nums"
                        style={{ left: `${evenLeft}%` }}
                        title={`均等基準 ${evenPct.toFixed(1)}%`}
                      >
                        {evenPct.toFixed(1)}%
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <span
                        title={`${meta.playerCount === 3 ? '連対率（ラス回避率）' : '連対率（1-2位率）'}: 基準 ${(rentaiBase * 100).toFixed(1)}%`}
                        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums sm:px-2 ${rentaiBadgeClass}`}
                      >
                        <span className="font-normal opacity-85">連対</span>
                        <span>{formatPercent(rentaiRate)}</span>
                      </span>
                    </div>
                  </div>

                  <div className="relative">
                    {/* 均等基準の連続ガイドライン（全着順バーを貫通） */}
                    <div className="pointer-events-none absolute inset-0 grid grid-cols-[40px_1fr_92px] gap-2 sm:grid-cols-[44px_1fr_112px] sm:gap-3">
                      <div />
                      <div className="relative">
                        <div
                          className="absolute inset-y-0 z-10 border-l-2 border-dashed border-slate-100/80 drop-shadow-[0_0_2px_rgba(0,0,0,0.95)]"
                          style={{ left: `${evenLeft}%` }}
                        />
                      </div>
                      <div />
                    </div>

                    <div className="space-y-2">
                      {counts.map((cnt, idx) => {
                        const rate = rates[idx] ?? null;
                        const pct = rate !== null ? rate * 100 : 0;
                        const barWidth = scaleMax > 0 ? Math.min(100, (pct / scaleMax) * 100) : 0;
                        return (
                          <div
                            key={idx}
                            className="grid grid-cols-[40px_1fr_92px] items-center gap-2 sm:grid-cols-[44px_1fr_112px] sm:gap-3"
                          >
                            <span
                              className={`inline-flex justify-center whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${getRankBadgeClass(idx + 1, meta.playerCount)}`}
                            >
                              {idx + 1}位
                            </span>
                            <div className="relative h-5 w-full overflow-hidden rounded bg-slate-900/90">
                              <div
                                style={{ width: `${barWidth}%`, backgroundColor: rankColors[idx] }}
                                title={`${idx + 1}位: ${pct.toFixed(2)}% (${cnt}戦)`}
                                className="h-full rounded-r transition-all duration-300"
                              />
                            </div>
                            <div className="whitespace-nowrap text-right text-xs tabular-nums">
                              <span className="font-semibold text-slate-100">{formatPercent(rate)}</span>
                              <span className="ml-1 text-[11px] text-slate-400 sm:ml-1.5">({cnt})</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>

          {/* 段位パフォーマンス（現在段位ptバー1本 ＋ 安定段位・期待値フラット2列） */}
          {(() => {
            const curBarStyle = getLevelBarStyle(currentRank?.level);
            const curPct = currentRank ? Math.round(currentRank.progress * 100) : null;
            const curTopPct = currentRank
              ? computeRankTopPercent(levelDistribution, currentRank.level, currentRank.progress)
              : null;
            const curTopPctLabel = formatTopPercent(curTopPct?.topPercent);
            const curTopPctTooltip =
              curTopPct && currentRank
                ? `牌譜屋 全サーバー集計（雀士3〜魂天 ${curTopPct.totalPlayers.toLocaleString('ja-JP')}人基準）・${currentRank.levelLabel}以上: ${formatTopPercent(curTopPct.tierTopPercent)}${!currentRank.isKonten ? ` / 現在pt加味: ${formatTopPercent(curTopPct.topPercent)}` : ''}`
                : undefined;

            const stableTopPct =
              rankPerf?.stableRankColorLevel !== null &&
              rankPerf?.stableRankColorLevel !== undefined
                ? computeRankTopPercent(
                    levelDistribution,
                    rankPerf.stableRankColorLevel,
                    rankPerf.stableRankProgress,
                  )
                : null;
            const stableTopPctLabel = formatTopPercent(stableTopPct?.topPercent);
            const stableTopPctTooltip =
              stableTopPct && rankPerf?.stableRankLabel
                ? `牌譜屋 全サーバー集計（雀士3〜魂天 ${stableTopPct.totalPlayers.toLocaleString('ja-JP')}人基準）・${rankPerf.stableRankLabel}以上: ${formatTopPercent(stableTopPct.tierTopPercent)}${rankPerf.stableRankLabel !== '魂天' ? ` / 進捗加味: ${formatTopPercent(stableTopPct.topPercent)}` : ''}`
                : undefined;
            const refMode =
              rankPerf?.referenceModeId !== null && rankPerf?.referenceModeId !== undefined
                ? getModeDefinition(rankPerf.referenceModeId)
                : undefined;
            const matchUnit =
              refMode?.length === 'south'
                ? '半荘'
                : refMode?.length === 'east'
                  ? '東風'
                  : '戦';
            const expPt = rankPerf?.expectedGradingPt ?? null;
            const matchesToPromote =
              currentRank &&
              !currentRank.isKonten &&
              currentRank.remainingPt > 0 &&
              expPt !== null &&
              expPt > 0
                ? Math.ceil(currentRank.remainingPt / expPt)
                : null;

            const stableProgressPct =
              rankPerf?.stableRankProgress !== null &&
              rankPerf?.stableRankProgress !== undefined
                ? Math.round(rankPerf.stableRankProgress * 100)
                : null;
            const tooltipParts: string[] = [];
            if (
              rankPerf?.stableRankLabel &&
              rankPerf.stableRankCurrentPt !== null &&
              rankPerf.stableRankCurrentPt !== undefined
            ) {
              const baseLabel =
                rankPerf.stableRankLabel === '魂天'
                  ? '雀聖3'
                  : rankPerf.stableRankLabel === '初心'
                    ? '雀士1'
                    : rankPerf.stableRankLabel;
              tooltipParts.push(
                `${baseLabel}基準: ${formatSignedDecimal(rankPerf.stableRankCurrentPt, 1)} pt/戦`,
              );
            }
            if (
              rankPerf?.nextStableRankLabel &&
              rankPerf.stableRankNextPt !== null &&
              rankPerf.stableRankNextPt !== undefined &&
              rankPerf.stableRankLabel !== '初心'
            ) {
              tooltipParts.push(
                `${rankPerf.nextStableRankLabel}基準: ${formatSignedDecimal(rankPerf.stableRankNextPt, 1)} pt/戦`,
              );
            }
            const stableTooltip = tooltipParts.join(' / ');

            return (
              <div className="flex flex-col justify-between rounded-lg border border-slate-800/80 bg-[#0d1117] p-3.5">
                {/* 上段: 現在段位 ＋ 段位ptプログレスバー（1本のみ） */}
                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-slate-400">現在段位</span>
                      <RankLabel
                        level={currentRank?.level}
                        className="text-sm font-bold tabular-nums"
                      >
                        {currentRank?.levelLabel ?? '—'}
                      </RankLabel>
                      {curTopPctLabel && (
                        <span
                          title={curTopPctTooltip}
                          className="whitespace-nowrap rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700/80 tabular-nums"
                        >
                          {curTopPctLabel}
                        </span>
                      )}
                    </div>
                    {currentRank && !currentRank.isKonten ? (
                      <div className="text-xs tabular-nums">
                        <strong className="font-semibold text-slate-100">
                          {currentRank.currentPt.toLocaleString('ja-JP')}
                        </strong>
                        <span className="text-slate-500">
                          {' '}
                          / {currentRank.maxPt.toLocaleString('ja-JP')} pt
                        </span>
                      </div>
                    ) : currentRank?.isKonten ? (
                      <span
                        className="text-[11px] font-medium"
                        style={{ color: getLevelColor(currentRank.level) }}
                      >
                        魂天到達済み
                      </span>
                    ) : null}
                  </div>

                  {currentRank && !currentRank.isKonten && curPct !== null && (
                    <div className="mt-1.5 space-y-1">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${curPct}%`, ...curBarStyle }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] tabular-nums">
                        <span className="whitespace-nowrap text-slate-400">
                          {curPct}%・あと {currentRank.remainingPt.toLocaleString('ja-JP')} pt
                        </span>
                        {currentRank.remainingPt === 0 ? (
                          <span className="whitespace-nowrap font-medium text-emerald-300">
                            昇段ライン到達
                          </span>
                        ) : matchesToPromote !== null ? (
                          <span
                            className="whitespace-nowrap font-medium text-emerald-300"
                            title={`選択期間の期待値（${formatSignedDecimal(expPt, 1)} pt/${matchUnit}）が続いた場合の昇段見込み`}
                          >
                            昇段まで約 {matchesToPromote.toLocaleString('ja-JP')} {matchUnit}
                          </span>
                        ) : expPt !== null && expPt <= 0 ? (
                          <span className="whitespace-nowrap text-slate-500">
                            現在ペースでは昇段圏外
                          </span>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>

                {/* 下段: 安定段位 & 1戦あたりpt期待値（バーなしフラット2列） */}
                <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-slate-800/80 pt-2.5 sm:gap-3">
                  <div className="min-w-0" title={stableTooltip || undefined}>
                    <div className="flex items-center gap-1 whitespace-nowrap text-[11px] text-slate-400">
                      <span>安定段位</span>
                      {rankPerf?.isLowSample && rankPerf.stableRankLabel && (
                        <span
                          title="対局数が100戦未満のため、安定段位のブレが大きくなります"
                          className="rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-300"
                        >
                          ?
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-col gap-0.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-1.5 sm:gap-y-1">
                      <RankLabel
                        level={rankPerf?.stableRankColorLevel}
                        className="text-base font-bold tabular-nums"
                      >
                        {rankPerf?.stableRankLabel ?? '—'}
                      </RankLabel>
                      {stableTopPctLabel && (
                        <span
                          title={stableTopPctTooltip}
                          className="w-fit whitespace-nowrap rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700/80 tabular-nums"
                        >
                          {stableTopPctLabel}
                        </span>
                      )}
                      {rankPerf?.nextStableRankLabel &&
                        stableProgressPct !== null &&
                        rankPerf.stableRankLabel !== '初心' && (
                          <span className="whitespace-nowrap text-[10px] text-slate-400 tabular-nums">
                            {stableProgressPct}% → {rankPerf.nextStableRankLabel}
                          </span>
                        )}
                      {rankPerf?.isNoLast && (
                        <span className="whitespace-nowrap text-[10px] text-slate-500">ラス0回</span>
                      )}
                      {rankPerf?.stableRankLabel === '魂天' &&
                        !rankPerf.isNoLast &&
                        rankPerf.stableRankCurrentPt !== null && (
                          <span className="whitespace-nowrap text-[10px] text-slate-400 tabular-nums">
                            聖3基準 {formatSignedDecimal(rankPerf.stableRankCurrentPt, 1)}pt
                          </span>
                        )}
                    </div>
                  </div>

                  <div className="min-w-0 border-l border-slate-800/80 pl-2.5 sm:pl-3">
                    <div className="flex items-center justify-between gap-1 text-[11px] text-slate-400">
                      <span className="shrink-0 whitespace-nowrap">pt期待値 / 戦</span>
                      {rankPerf?.referenceModeLabel && (
                        <span
                          title="対象期間内で直近に打った卓のルールを基準に算出しています"
                          className="min-w-0 truncate text-[10px] text-slate-500"
                        >
                          {rankPerf.referenceModeLabel}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-col gap-0.5 tabular-nums sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-1.5">
                      <span
                        className={`whitespace-nowrap text-base font-bold ${
                          expPt === null
                            ? 'text-slate-400'
                            : expPt > 0
                              ? 'text-emerald-400'
                              : expPt < 0
                                ? 'text-rose-400'
                                : 'text-slate-100'
                        }`}
                      >
                        {expPt !== null ? `${formatSignedDecimal(expPt, 1)} pt` : '—'}
                      </span>
                      {rankPerf?.referenceLevelLabel && (
                        <span className="whitespace-nowrap text-[10px] text-slate-500">
                          {rankPerf.referenceLevelLabel}換算
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </section>

      {/* 2. 和了・放銃の内訳（円グラフ） */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {[
          {
            id: 'win',
            title: '和了内訳',
            titleSuffix: '（立直・副露・ダマ）',
            emptyText: '対象期間の和了データがありません',
            data: winBreakdown,
          },
          {
            id: 'dealin',
            title: '放銃相手内訳',
            titleSuffix: '（立直・副露・ダマ）',
            emptyText: '対象期間の放銃データがありません',
            data: dealInBreakdown,
          },
          {
            id: 'dealin-self',
            title: '放銃時の自分の状態',
            titleSuffix: '',
            emptyText: '対象期間の放銃データがありません',
            data: dealInSelfStateBreakdown,
          },
        ].map(({ id, title, titleSuffix, emptyText, data }) => (
          <div key={id} className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-200">
                {title}
                {titleSuffix && <span className="hidden sm:inline">{titleSuffix}</span>}
              </h2>
              <span className="shrink-0 whitespace-nowrap text-xs text-slate-400 tabular-nums">
                計 {formatInteger(data.total)} 回
              </span>
            </div>

            {data.total === 0 ? (
              <div className="flex h-44 items-center justify-center text-sm text-slate-500">
                {emptyText}
              </div>
            ) : (
              <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[156px_1fr]">
                <EChart option={data.option} height={168} />
                <div className="space-y-2.5 text-xs">
                  {data.slices.map((slice) => {
                    const ratio = data.total > 0 ? slice.count / data.total : 0;
                    const widthPct = Math.min(100, ratio * 100);
                    return (
                      <div key={slice.label} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex min-w-0 items-center gap-2 font-medium text-slate-200">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate">{slice.label}</span>
                          </span>
                          <span className="shrink-0 whitespace-nowrap tabular-nums">
                            <span className="font-semibold text-slate-100">
                              {formatPercent(ratio, 1)}
                            </span>
                            <span className="ml-1.5 text-[11px] text-slate-400">
                              ({formatInteger(slice.count)}回)
                            </span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/90">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${widthPct}%`, backgroundColor: slice.color }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ))}
      </section>

      {/* 3. 順位・ポイント推移グラフ (ECharts) */}
      <section className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
        <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start">
            <h2 className="whitespace-nowrap text-sm font-semibold text-slate-200">
              {chartMode === 'rank'
                ? '順位推移・移動平均'
                : chartMode === 'pt'
                  ? '累積段位pt推移'
                  : '段位推移'}
            </h2>
            <div className="inline-flex shrink-0 rounded-md bg-slate-900 p-0.5 ring-1 ring-slate-800">
              <button
                type="button"
                onClick={() => setChartMode('rank')}
                className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium ${
                  chartMode === 'rank' ? 'bg-slate-700 text-slate-100' : 'text-slate-400'
                }`}
              >
                順位
              </button>
              <button
                type="button"
                onClick={() => setChartMode('pt')}
                className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium ${
                  chartMode === 'pt' ? 'bg-slate-700 text-slate-100' : 'text-slate-400'
                }`}
              >
                累積pt
              </button>
              <button
                type="button"
                onClick={() => setChartMode('rankProgress')}
                className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium ${
                  chartMode === 'rankProgress' ? 'bg-slate-700 text-slate-100' : 'text-slate-400'
                }`}
              >
                段位推移
              </button>
            </div>
          </div>

          {chartMode === 'rank' ? (
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">
              {(['ma20', 'ma50', 'ma100'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setMaWindow(w)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    maWindow === w
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                      : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {w === 'ma20' ? '20戦MA' : w === 'ma50' ? '50戦MA' : '100戦MA'}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowDateMilestones((v) => !v)}
                title="30日以上対局が空いた箇所に区切り線を表示します"
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  showDateMilestones
                    ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40'
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="sm:hidden">日付区切り ({dateGapMilestones.length})</span>
                <span className="hidden sm:inline">
                  日付マイルストーン ({dateGapMilestones.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowStyleShifts((v) => !v)}
                title="副露率・立直率・非立直放銃率などから推測した打ち方の変化点・一時的変化期間の表示を切り替えます"
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  showStyleShifts
                    ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sparkles className="h-3 w-3 shrink-0" />
                <span className="sm:hidden">変化点 ({styleShiftSuggestions.length})</span>
                <span className="hidden sm:inline">
                  打ち方変化サジェスト ({styleShiftSuggestions.length})
                </span>
              </button>
            </div>
          ) : (
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:gap-2 sm:overflow-visible">
              {presentRankTiers.length > 0 && (
                <div className="hidden items-center gap-2 text-[11px] sm:flex">
                  {presentRankTiers.map((tier) => (
                    <span
                      key={tier.label}
                      className="inline-flex items-center gap-1 whitespace-nowrap text-slate-300"
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: tier.color,
                          backgroundImage: tier.textGradient,
                          boxShadow: `0 0 6px ${tier.glowColor}`,
                        }}
                      />
                      {tier.label}
                    </span>
                  ))}
                </div>
              )}
              {showRankMilestones && rankMilestones.length > 0 && (
                <div className="hidden items-center gap-2 border-l border-slate-700/80 pl-2 text-[11px] sm:flex">
                  <span className="inline-flex items-center gap-1 whitespace-nowrap text-emerald-300">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    ↑昇段
                  </span>
                  <span className="inline-flex items-center gap-1 whitespace-nowrap text-rose-300">
                    <span className="h-2 w-2 rounded-full bg-rose-500" />
                    ↓降段
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowDateMilestones((v) => !v)}
                title="30日以上対局が空いた箇所に区切り線を表示します"
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  showDateMilestones
                    ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40'
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="sm:hidden">日付区切り ({dateGapMilestones.length})</span>
                <span className="hidden sm:inline">
                  日付マイルストーン ({dateGapMilestones.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowRankMilestones((v) => !v)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  showRankMilestones
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="sm:hidden">昇降段 ({rankMilestones.length})</span>
                <span className="hidden sm:inline">
                  段位マイルストーン ({rankMilestones.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowStyleShifts((v) => !v)}
                title="副露率・立直率・非立直放銃率などから推測した打ち方の変化点・一時的変化期間の表示を切り替えます"
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  showStyleShifts
                    ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                    : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sparkles className="h-3 w-3 shrink-0" />
                <span className="sm:hidden">変化点 ({styleShiftSuggestions.length})</span>
                <span className="hidden sm:inline">
                  打ち方変化サジェスト ({styleShiftSuggestions.length})
                </span>
              </button>
            </div>
          )}
        </div>

        {(chartMode === 'pt' || chartMode === 'rankProgress') &&
          isModeFiltered &&
          (matches?.series.length ?? 0) > 0 && (
            <p className="mb-2 text-[11px] text-slate-400">
              ※ 選択中の卓のみ表示しています。段位pt・昇降段マイルストーンは全卓の履歴に基づくため、除外卓の対局を挟むと段位ptが飛ぶことがあります。
            </p>
          )}

        {brushPreview && (isCountMode ? onApplyMatchCountRange : onApplyDateRange) ? (
          <div
            data-export-ignore
            className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-200 tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                <CalendarRange className="h-3.5 w-3.5" />
                {isCountMode ? (
                  <>
                    #{brushPreview.startMatchIndex} 〜 #{brushPreview.endMatchIndex}
                    <span className="font-normal text-emerald-200/80">
                      (
                      {brushPreview.fromDate === brushPreview.toDate
                        ? brushPreview.fromDate
                        : `${brushPreview.fromDate} 〜 ${brushPreview.toDate}`}
                      )
                    </span>
                  </>
                ) : brushPreview.fromDate === brushPreview.toDate ? (
                  brushPreview.fromDate
                ) : (
                  `${brushPreview.fromDate} 〜 ${brushPreview.toDate}`
                )}
              </span>
              <span className="text-slate-300">{formatInteger(brushPreview.matchCount)} 戦</span>
              <span className="text-slate-400">
                平均順位{' '}
                <strong className="text-slate-100">{formatDecimal(brushPreview.avgRank, 2)}</strong>
              </span>
              <span className="text-slate-400">
                段位pt{' '}
                <strong
                  className={
                    brushPreview.totalGradingScore > 0
                      ? 'text-emerald-300'
                      : brushPreview.totalGradingScore < 0
                        ? 'text-rose-300'
                        : 'text-slate-200'
                  }
                >
                  {formatSignedInteger(brushPreview.totalGradingScore)} pt
                </strong>
              </span>
              {brushPreview.startLevelLabel && brushPreview.endLevelLabel && (
                <span className="inline-flex items-center gap-1 text-slate-400">
                  {brushPreview.startLevelLabel === brushPreview.endLevelLabel ? (
                    <RankLabel
                      level={brushPreview.startLevel}
                      className="font-bold"
                      fallbackColor="#cbd5e1"
                    >
                      {brushPreview.startLevelLabel}
                    </RankLabel>
                  ) : (
                    <>
                      <RankLabel
                        level={brushPreview.startLevel}
                        className="font-bold"
                        fallbackColor="#cbd5e1"
                      >
                        {brushPreview.startLevelLabel}
                      </RankLabel>
                      <span>→</span>
                      <RankLabel
                        level={brushPreview.endLevel}
                        className="font-bold"
                        fallbackColor="#cbd5e1"
                      >
                        {brushPreview.endLevelLabel}
                      </RankLabel>
                    </>
                  )}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleApplyBrushRange}
                title="ダッシュボード・推移・運と実力の全タブにこの日付範囲を適用します"
                className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                この期間で分析
              </button>
              <button
                type="button"
                onClick={handleClearBrush}
                aria-label="選択範囲をクリア"
                className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-3.5 w-3.5" />
                クリア
              </button>
            </div>
          </div>
        ) : (
          (canBrushSelect || (isRangeFiltered && onApplyDateRange)) && (
            <div
              data-export-ignore
              className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400"
            >
              {canBrushSelect ? (
                <span className="inline-flex items-center gap-1.5">
                  <CalendarRange className="h-3.5 w-3.5 text-slate-500" />
                  グラフ上をドラッグして期間を選択すると、全タブの分析期間に一括指定できます
                </span>
              ) : (
                <span />
              )}
              {isRangeFiltered && (isCountMode ? onApplyMatchCountRange : onApplyDateRange) && (
                <button
                  type="button"
                  onClick={() => {
                    if (isCountMode && onApplyMatchCountRange) {
                      onApplyMatchCountRange(null, 0);
                    } else if (onApplyDateRange) {
                      onApplyDateRange('', '');
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
                >
                  <RotateCcw className="h-3 w-3" />
                  全期間に戻す
                </button>
              )}
            </div>
          )
        )}

        {(matches?.series.length ?? 0) === 0 ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-500">
            対象期間の対局データがありません
          </div>
        ) : (
          <EChart
            option={chartOption}
            height={chartMode === 'rank' ? 160 : 300}
            brushEnabled={canBrushSelect}
            brushResetKey={brushResetKey}
            onBrushRangeChange={handleBrushRangeChange}
          />
        )}

        {showStyleShifts && styleShifts && (
          <div className="mt-3 rounded-lg border border-cyan-500/25 bg-[#0d1117]/90 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-semibold text-cyan-300">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>打ち方変化サジェスト</span>
                </span>
                <span className="text-[11px] font-normal text-slate-400">
                  （副露率・立直率・非立直放銃率などの統計的変化から推測）
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowStyleShifts(false)}
                data-export-ignore
                className="shrink-0 whitespace-nowrap text-[11px] text-slate-400 transition hover:text-slate-200"
              >
                非表示にする
              </button>
            </div>

            {shiftSaveError && (
              <p className="mt-2 text-xs text-rose-300">マイルストーン登録エラー: {shiftSaveError}</p>
            )}

            {!styleShifts.sufficientData ? (
              <p className="mt-2 text-xs text-slate-400">
                打ち方変化の推測には約500局以上のデータが必要です（現在{' '}
                <span className="tabular-nums text-slate-300">
                  {formatInteger(styleShifts.totalRounds)}
                </span>{' '}
                局 /{' '}
                <span className="tabular-nums text-slate-300">
                  {formatInteger(styleShifts.totalMatches)}
                </span>{' '}
                戦）。
              </p>
            ) : styleShiftSuggestions.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">
                対象期間内で統計的に顕著な打ち方の変化は検出されませんでした（
                <span className="tabular-nums text-slate-300">
                  {formatInteger(styleShifts.totalMatches)}
                </span>{' '}
                戦 /{' '}
                <span className="tabular-nums text-slate-300">
                  {formatInteger(styleShifts.totalRounds)}
                </span>{' '}
                局）。
              </p>
            ) : (
              <div className="mt-2.5 grid grid-cols-1 gap-2 lg:grid-cols-2">
                {styleShiftSuggestions.map((s) => {
                  const isShift = s.kind === 'shift';
                  const isSaved = savedShiftIds.has(s.id) || milestoneDateSet.has(s.dateJst);
                  const isSaving = savingShiftId === s.id;
                  return (
                    <div
                      key={s.id}
                      className="flex flex-col justify-between gap-2 rounded-lg border border-slate-800 bg-[#161b22]/85 p-2.5 text-xs"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isShift
                                  ? 'bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40'
                                  : 'bg-teal-500/20 text-teal-300 ring-1 ring-teal-500/40'
                              }`}
                            >
                              {isShift ? '打ち方変化' : '一時的変化'}
                            </span>
                            <span className="font-semibold text-slate-100 tabular-nums">
                              {isShift
                                ? `${s.dateJst} 〜`
                                : `${s.dateJst} 〜 ${s.endDateJst ?? s.dateJst}`}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                s.confidence === 'high'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              信頼度: {s.confidence === 'high' ? '高' : '中'}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {isShift
                              ? `前 ${formatInteger(s.beforeMatches)}戦 → 後 ${formatInteger(s.afterMatches)}戦`
                              : `対象 ${formatInteger(s.afterMatches)}戦 (${formatInteger(s.afterRounds)}局)`}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {s.metrics.slice(0, 3).map((m) => {
                            const diffPct = `${m.diff >= 0 ? '+' : ''}${(m.diff * 100).toFixed(1)}%`;
                            return (
                              <span
                                key={m.key}
                                className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-900/90 px-2 py-0.5 text-[11px] tabular-nums"
                                title={`Z=${m.zScore.toFixed(2)}`}
                              >
                                <span className="text-slate-300">{m.label}</span>
                                <span className="text-slate-400">
                                  {(m.before * 100).toFixed(1)}%→{(m.after * 100).toFixed(1)}%
                                </span>
                                <span
                                  className={
                                    m.diff >= 0
                                      ? 'font-semibold text-cyan-300'
                                      : 'font-semibold text-amber-300'
                                  }
                                >
                                  ({diffPct})
                                </span>
                              </span>
                            );
                          })}
                        </div>

                        {s.startingShantenNote && s.startingShantenDiff !== null && (
                          <p className="text-[11px] text-amber-300/90 tabular-nums">
                            ※ 配牌差（平均起手向聴 {s.startingShantenDiff >= 0 ? '+' : ''}
                            {s.startingShantenDiff.toFixed(2)}）の影響が含まれる可能性があります
                          </p>
                        )}
                      </div>

                      <div
                        data-export-ignore
                        className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-2"
                      >
                        {onCompareStyleShift && (
                          <button
                            type="button"
                            onClick={() => onCompareStyleShift(s)}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-500/25"
                          >
                            <ArrowLeftRight className="h-3 w-3 shrink-0" />
                            {isShift ? '前後を比較' : '通常期と比較'}
                          </button>
                        )}
                        {!isShift && onApplyDateRange && (
                          <button
                            type="button"
                            onClick={() => onApplyDateRange(s.afterFrom, s.afterTo)}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
                          >
                            <CalendarRange className="h-3 w-3 shrink-0" />
                            この期間で絞り込む
                          </button>
                        )}
                        {onCreateMilestoneFromStyleShift && (
                          <button
                            type="button"
                            disabled={isSaving || isSaved}
                            onClick={() => void handleRegisterStyleShiftMilestone(s)}
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition ${
                              isSaved
                                ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                : 'border border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 disabled:opacity-50'
                            }`}
                          >
                            {isSaved ? (
                              <>
                                <Check className="h-3 w-3 shrink-0" />
                                マイルストーン登録済
                              </>
                            ) : (
                              <>
                                <Flag className="h-3 w-3 shrink-0" />
                                {isSaving ? '登録中...' : 'マイルストーン登録'}
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. 詳細スタッツパネル */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-200">詳細スタッツ</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
            <h3 className="mb-3 border-b border-slate-800 pb-2 text-xs font-semibold tracking-wide text-slate-300">
              対局・素点・段位
            </h3>
            <dl className="divide-y divide-slate-800/60 text-xs">
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">対局数</dt>
                <dd className="font-semibold text-slate-100 tabular-nums">
                  {formatInteger(basic?.matchCount ?? 0)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">段位pt累計</dt>
                <dd
                  className={`font-semibold tabular-nums ${
                    (basic?.totalGradingScore ?? 0) > 0
                      ? 'text-emerald-400'
                      : (basic?.totalGradingScore ?? 0) < 0
                        ? 'text-rose-400'
                        : 'text-slate-100'
                  }`}
                >
                  {basic ? `${formatSignedInteger(basic.totalGradingScore)} pt` : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">1戦あたりpt期待値</dt>
                <dd
                  className={`font-semibold tabular-nums ${
                    (rankPerf?.expectedGradingPt ?? 0) > 0
                      ? 'text-emerald-400'
                      : (rankPerf?.expectedGradingPt ?? 0) < 0
                        ? 'text-rose-400'
                        : 'text-slate-100'
                  }`}
                >
                  {rankPerf?.expectedGradingPt !== null &&
                  rankPerf?.expectedGradingPt !== undefined
                    ? `${formatSignedDecimal(rankPerf.expectedGradingPt, 1)} pt`
                    : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">安定段位</dt>
                {(() => {
                  const detailStableTopPct =
                    rankPerf?.stableRankColorLevel !== null &&
                    rankPerf?.stableRankColorLevel !== undefined
                      ? computeRankTopPercent(
                          levelDistribution,
                          rankPerf.stableRankColorLevel,
                          rankPerf.stableRankProgress,
                        )
                      : null;
                  const detailStableTopLabel = formatTopPercent(detailStableTopPct?.topPercent);
                  const detailStableTopTitle =
                    detailStableTopPct && rankPerf?.stableRankLabel
                      ? `牌譜屋 全サーバー集計（雀士3〜魂天 ${detailStableTopPct.totalPlayers.toLocaleString('ja-JP')}人基準）・${rankPerf.stableRankLabel}以上: ${formatTopPercent(detailStableTopPct.tierTopPercent)}`
                      : undefined;
                  return (
                    <dd className="font-semibold tabular-nums" title={detailStableTopTitle}>
                      {rankPerf?.stableRankLabel ? (
                        <>
                          <RankLabel
                            level={rankPerf.stableRankColorLevel}
                            className="font-bold"
                            fallbackColor="#cbd5e1"
                          >
                            {rankPerf.stableRankLabel}
                          </RankLabel>
                          {rankPerf.nextStableRankLabel &&
                            rankPerf.stableRankLabel !== '初心' &&
                            rankPerf.stableRankProgress !== null && (
                              <span className="font-normal text-slate-400">
                                {' '}
                                ({Math.round(rankPerf.stableRankProgress * 100)}%)
                              </span>
                            )}
                          {detailStableTopLabel && (
                            <span className="ml-1.5 whitespace-nowrap rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700/80">
                              {detailStableTopLabel}
                            </span>
                          )}
                          {rankPerf.isLowSample && (
                            <span className="font-normal text-amber-300"> ?</span>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </dd>
                  );
                })()}
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">トップ率</dt>
                <dd className="font-semibold text-slate-100 tabular-nums">
                  {formatPercent(basic?.topRate)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">
                  {meta.playerCount === 4 ? '連対率' : '連対率（ラス回避）'}
                </dt>
                <dd className="font-semibold text-slate-100 tabular-nums">
                  {formatPercent(basic?.rentaiRate)}
                </dd>
              </div>
              {meta.playerCount === 4 && (
                <div className="flex items-center justify-between py-1.5">
                  <dt className="text-slate-400">ラス回避率</dt>
                  <dd className="font-semibold text-slate-100 tabular-nums">
                    {formatPercent(basic?.lastAvoidRate)}
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">平均素点</dt>
                <dd className="font-semibold text-slate-100 tabular-nums">
                  {formatInteger(basic?.avgScore)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">最高素点</dt>
                <dd className="font-semibold text-slate-100 tabular-nums">
                  {formatInteger(basic?.maxScore)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">最低素点</dt>
                <dd className="font-semibold text-slate-100 tabular-nums">
                  {formatInteger(basic?.minScore)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-1.5">
                <dt className="text-slate-400">飛び率</dt>
                <dd className="font-semibold text-slate-100 tabular-nums">
                  {formatPercent(basic?.bustRate)}
                </dd>
              </div>
            </dl>
          </div>
          {EXTENDED_STAT_CATEGORIES.map((category) => (
            <div
              key={category.id}
              className="rounded-xl border border-slate-800 bg-[#161b22] p-4"
            >
              <h3 className="mb-3 border-b border-slate-800 pb-2 text-xs font-semibold tracking-wide text-slate-300">
                {category.title}
              </h3>
              <dl className="divide-y divide-slate-800/60 text-xs">
                {category.items.map((item) => {
                  const val = extended ? extended[item.key] : null;
                  return (
                    <div key={item.key} className="flex items-center justify-between gap-2 py-1.5">
                      <dt className="text-slate-400">{item.label}</dt>
                      <dd className="shrink-0 whitespace-nowrap font-semibold text-slate-100 tabular-nums">
                        {formatMetric(val, item.format)}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          ))}
        </div>
      </section>

      {/* 4. 対局履歴テーブル */}
      <section
        data-export-section="match-history"
        className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="whitespace-nowrap text-sm font-semibold text-slate-200">
            対局履歴（全 {totalMatches} 戦）
          </h2>
          <div
            data-export-ignore
            className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-slate-400 tabular-nums"
          >
            <span>
              {currentPage} / {totalPages} ページ
            </span>
            <button
              type="button"
              disabled={pageOffset <= 0}
              onClick={() => onChangePageOffset(Math.max(0, pageOffset - pageLimit))}
              className="inline-flex items-center rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={pageOffset + pageLimit >= totalMatches}
              onClick={() => onChangePageOffset(pageOffset + pageLimit)}
              className="inline-flex items-center rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="whitespace-nowrap py-2 pr-3 font-medium sm:pr-4">日時 (JST)</th>
                <th className="whitespace-nowrap py-2 pr-3 font-medium sm:pr-4">卓</th>
                <th className="whitespace-nowrap py-2 pr-3 font-medium sm:pr-4">順位</th>
                <th className="whitespace-nowrap py-2 pr-3 text-right font-medium sm:pr-4">素点</th>
                <th className="whitespace-nowrap py-2 pr-3 text-right font-medium sm:pr-4">
                  段位pt
                </th>
                <th
                  data-export-sensitive="paifu"
                  className="whitespace-nowrap py-2 text-right font-medium"
                >
                  牌譜
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 tabular-nums">
              {(matches?.items ?? []).map((m) => (
                <tr key={m.uuid} className="hover:bg-slate-800/40">
                  <td className="whitespace-nowrap py-2 pr-3 text-slate-300 sm:pr-4">
                    {formatJstDateTime(m.startTime)}
                  </td>
                  <td className="whitespace-nowrap py-2 pr-3 text-slate-300 sm:pr-4">
                    {m.modeLabel}
                  </td>
                  <td className="whitespace-nowrap py-2 pr-3 sm:pr-4">
                    <span
                      className={`inline-flex whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-semibold ${getRankBadgeClass(m.rank, meta.playerCount)}`}
                    >
                      {m.rank}位
                    </span>
                  </td>
                  <td
                    className={`whitespace-nowrap py-2 pr-3 text-right font-medium sm:pr-4 ${
                      m.score < 0 ? 'text-rose-400' : 'text-slate-100'
                    }`}
                  >
                    {m.score.toLocaleString('ja-JP')}
                  </td>
                  <td
                    className={`whitespace-nowrap py-2 pr-3 text-right font-medium sm:pr-4 ${
                      m.gradingScore > 0
                        ? 'text-emerald-400'
                        : m.gradingScore < 0
                          ? 'text-rose-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {formatSignedInteger(m.gradingScore)}
                  </td>
                  <td
                    data-export-sensitive="paifu"
                    className="whitespace-nowrap py-2 text-right"
                  >
                    <a
                      href={m.paifuUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 whitespace-nowrap text-sky-400 hover:text-sky-300 hover:underline"
                    >
                      開く
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  </td>
                </tr>
              ))}
              {(matches?.items.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    対局履歴がありません
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
