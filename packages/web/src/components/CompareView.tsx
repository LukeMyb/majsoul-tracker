import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, CalendarRange, Flag, X } from 'lucide-react';
import type { EChartsCoreOption } from 'echarts';
import {
  computeRankTopPercent,
  daysAgoJst,
  formatLevelLabel,
  formatTopPercent,
  GAME_TYPE_META,
  todayJst,
} from '@majsoul-tracker/shared';
import type {
  CompareResponse,
  GameType,
  LevelDistributionSnapshot,
  MatchSeriesPoint,
  Milestone,
  ModeId,
} from '@majsoul-tracker/shared';
import { fetchCompare, fetchMatches } from '../lib/api.js';
import {
  formatDecimal,
  formatInteger,
  formatMatchSeriesDateLabel,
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
  getLevelColor,
} from '../lib/rankChart.js';
import { EXTENDED_STAT_CATEGORIES } from '../lib/statsCatalog.js';
import type { BetterDirection, MetricFormat } from '../lib/statsCatalog.js';
import { scopedStorageKey } from '../lib/filterScope.js';
import {
  createEnumParser,
  parseBoolean,
  parseDateString,
  parsePositiveInt,
  usePersistedState,
} from '../lib/storage.js';
import { EChart } from './EChart.js';
import type { BrushIndexRange } from './EChart.js';
import { RankLabel } from './RankLabel.js';

interface CompareViewProps {
  readonly playerId: number | null;
  readonly gameType: GameType;
  readonly selectedModes: readonly ModeId[];
  readonly milestones: readonly Milestone[];
  readonly minDate: string | null;
  readonly maxDate: string | null;
  readonly levelDistribution?: LevelDistributionSnapshot | null;
  readonly storageScopeKey?: string;
  readonly refreshTick?: number;
}

function addDaysJst(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split('-');
  const d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  d.setUTCDate(d.getUTCDate() + deltaDays);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatVal(val: number | null, fmt: MetricFormat): string {
  switch (fmt) {
    case 'percent':
      return formatPercent(val);
    case 'integer':
      return formatInteger(val);
    case 'signedInteger':
      return formatSignedInteger(val);
    case 'decimal2':
      return formatDecimal(val, 2);
    case 'count':
      return formatInteger(val);
  }
}

function formatDiffVal(diff: number | null, fmt: MetricFormat): string {
  switch (fmt) {
    case 'percent':
      return formatSignedPercent(diff);
    case 'integer':
    case 'signedInteger':
    case 'count':
      return formatSignedInteger(diff);
    case 'decimal2':
      return formatSignedDecimal(diff, 2);
  }
}

function getDiffColorClass(diff: number | null, better: BetterDirection): string {
  if (diff === null || Math.abs(diff) < 1e-9 || better === 'neutral') {
    return 'text-slate-400';
  }
  const improved = better === 'higher' ? diff > 0 : diff < 0;
  return improved ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold';
}

type CompareMode = 'date' | 'count';

const parseCompareMode = createEnumParser(['date', 'count'] as const);

function parseNonNegativeInt(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    return undefined;
  }
  return raw;
}

function parseNullableNonNegativeInt(raw: unknown): number | null | undefined {
  if (raw === null) return null;
  return parseNonNegativeInt(raw);
}

export function CompareView({
  playerId,
  gameType,
  selectedModes,
  milestones,
  minDate,
  maxDate,
  levelDistribution = null,
  storageScopeKey = '',
  refreshTick = 0,
}: CompareViewProps) {
  const today = maxDate ?? todayJst();
  const [compareMode, setCompareMode] = usePersistedState<CompareMode>(
    scopedStorageKey('compare.mode', storageScopeKey),
    'date',
    parseCompareMode,
    { fallbackKey: 'compare.mode' },
  );
  const [fromA, setFromA] = usePersistedState<string>(
    scopedStorageKey('compare.fromA', storageScopeKey),
    () => minDate ?? daysAgoJst(59),
    parseDateString,
    { fallbackKey: 'compare.fromA' },
  );
  const [toA, setToA] = usePersistedState<string>(
    scopedStorageKey('compare.toA', storageScopeKey),
    () => daysAgoJst(15),
    parseDateString,
    { fallbackKey: 'compare.toA' },
  );
  const [fromB, setFromB] = usePersistedState<string>(
    scopedStorageKey('compare.fromB', storageScopeKey),
    () => daysAgoJst(14),
    parseDateString,
    { fallbackKey: 'compare.fromB' },
  );
  const [toB, setToB] = usePersistedState<string>(
    scopedStorageKey('compare.toB', storageScopeKey),
    () => today,
    parseDateString,
    { fallbackKey: 'compare.toB' },
  );

  const [countA, setCountA] = usePersistedState<number>(
    scopedStorageKey('compare.countA', storageScopeKey),
    100,
    parsePositiveInt,
    { fallbackKey: 'compare.countA' },
  );
  const [editingCountA, setEditingCountA] = useState<string | null>(null);
  const countAInput = editingCountA ?? String(countA);
  const [allBeforeA, setAllBeforeA] = usePersistedState<boolean>(
    scopedStorageKey('compare.allBeforeA', storageScopeKey),
    false,
    parseBoolean,
    { fallbackKey: 'compare.allBeforeA' },
  );
  const [customSkipA, setCustomSkipA] = usePersistedState<number | null>(
    scopedStorageKey('compare.customSkipA', storageScopeKey),
    null,
    parseNullableNonNegativeInt,
    { fallbackKey: 'compare.customSkipA' },
  );
  const [countB, setCountB] = usePersistedState<number>(
    scopedStorageKey('compare.countB', storageScopeKey),
    100,
    parsePositiveInt,
    { fallbackKey: 'compare.countB' },
  );
  const [editingCountB, setEditingCountB] = useState<string | null>(null);
  const countBInput = editingCountB ?? String(countB);
  const [skipB, setSkipB] = usePersistedState<number>(
    scopedStorageKey('compare.skipB', storageScopeKey),
    0,
    parseNonNegativeInt,
    { fallbackKey: 'compare.skipB' },
  );
  const effectiveSkipA = customSkipA ?? skipB + countB;

  const [data, setData] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [rankSeries, setRankSeries] = useState<readonly MatchSeriesPoint[]>([]);
  const [brushSelection, setBrushSelection] = useState<{
    readonly range: BrushIndexRange;
    readonly seriesRef: readonly MatchSeriesPoint[];
  } | null>(null);
  const [brushResetKey, setBrushResetKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchMatches({
      playerId,
      gameType,
      modeIds: selectedModes,
      limit: 1,
      offset: 0,
    })
      .then((res) => {
        if (cancelled) return;
        setRankSeries(res.series);
      })
      .catch(() => {
        if (cancelled) return;
        setRankSeries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [playerId, gameType, selectedModes, refreshTick]);

  const canBrushSelect = rankSeries.length >= 2;
  const brushRange =
    brushSelection !== null && brushSelection.seriesRef === rankSeries
      ? brushSelection.range
      : null;

  const handleBrushRangeChange = useCallback(
    (range: BrushIndexRange | null) => {
      if (!range) {
        setBrushSelection(null);
        return;
      }
      setBrushSelection({ range, seriesRef: rankSeries });
    },
    [rankSeries],
  );

  const handleClearBrush = useCallback(() => {
    setBrushSelection(null);
    setBrushResetKey((k) => k + 1);
  }, []);

  const isCountMode = compareMode === 'count';

  const brushPreview = useMemo(() => {
    if (!brushRange || rankSeries.length < 2) return null;
    const rawStart = Math.max(0, Math.min(rankSeries.length - 1, brushRange.startIndex));
    const rawEnd = Math.max(0, Math.min(rankSeries.length - 1, brushRange.endIndex));
    const startIdx = Math.min(rawStart, rawEnd);
    const endIdx = Math.max(rawStart, rawEnd);
    const startPoint = rankSeries[startIdx];
    const endPoint = rankSeries[endIdx];
    if (!startPoint || !endPoint) return null;

    const fromDate = startPoint.dateJst <= endPoint.dateJst ? startPoint.dateJst : endPoint.dateJst;
    const toDate = startPoint.dateJst <= endPoint.dateJst ? endPoint.dateJst : startPoint.dateJst;
    const matched = isCountMode
      ? rankSeries.slice(startIdx, endIdx + 1)
      : rankSeries.filter((p) => p.dateJst >= fromDate && p.dateJst <= toDate);
    if (matched.length === 0) return null;

    const totalGradingScore = matched.reduce((acc, p) => acc + p.gradingScore, 0);
    const avgRank = matched.reduce((acc, p) => acc + p.rank, 0) / matched.length;
    const startLevel = matched[0]?.level ?? null;
    const endLevel = matched[matched.length - 1]?.level ?? null;
    const startLevelLabel = formatLevelLabel(startLevel);
    const endLevelLabel = formatLevelLabel(endLevel);
    const nextCount = matched.length;
    const nextSkip = rankSeries.length - 1 - endIdx;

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
      nextCount,
      nextSkip,
    };
  }, [brushRange, rankSeries, isCountMode]);

  const handleApplyBrushToPeriod = useCallback(
    (target: 'A' | 'B') => {
      if (!brushPreview) return;
      if (isCountMode) {
        if (target === 'A') {
          setAllBeforeA(false);
          setCountA(brushPreview.nextCount);
          setEditingCountA(null);
          setCustomSkipA(brushPreview.nextSkip);
        } else {
          setCountB(brushPreview.nextCount);
          setEditingCountB(null);
          setSkipB(brushPreview.nextSkip);
        }
      } else {
        setCompareMode('date');
        if (target === 'A') {
          setFromA(brushPreview.fromDate);
          setToA(brushPreview.toDate);
        } else {
          setFromB(brushPreview.fromDate);
          setToB(brushPreview.toDate);
        }
      }
      setBrushSelection(null);
      setBrushResetKey((k) => k + 1);
    },
    [
      brushPreview,
      isCountMode,
      setAllBeforeA,
      setCountA,
      setCustomSkipA,
      setCountB,
      setSkipB,
      setCompareMode,
      setFromA,
      setToA,
      setFromB,
      setToB,
    ],
  );

  const { pieces: rankColorPieces, presentTiers: presentRankTiers } = useMemo(
    () => buildRankColorPieces(rankSeries),
    [rankSeries],
  );

  const rankChartOption = useMemo<EChartsCoreOption>(() => {
    const series = rankSeries;
    const spansMultipleYears =
      series.length > 1 &&
      series[0]!.dateJst.slice(0, 4) !== series[series.length - 1]!.dateJst.slice(0, 4);
    const xLabels = series.map((p) =>
      spansMultipleYears
        ? `#${p.index} (${p.dateJst.slice(2).replaceAll('-', '/')})`
        : `#${p.index} (${p.dateJst.slice(5)})`,
    );

    const hasRankProgress = series.some((p) => p.rankProgressPt !== null);
    const { lines: rankBoundaryLines, rankYMin, rankYMax } = hasRankProgress
      ? buildRankBoundaryLines(series)
      : { lines: [], rankYMin: undefined, rankYMax: undefined };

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
            fontSize: 10,
          },
          lineStyle: {
            color: '#f59e0b',
            type: 'dashed' as const,
            width: 1.5,
          },
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);

    // 現在の期間A・期間Bの範囲を markArea で可視化
    const findDateIndexRange = (f: string, t: string): [number, number] | null => {
      let first = -1;
      let last = -1;
      for (let i = 0; i < series.length; i += 1) {
        const d = series[i]!.dateJst;
        if (f && d < f) continue;
        if (t && d > t) continue;
        if (first === -1) first = i;
        last = i;
      }
      return first !== -1 && last !== -1 ? [first, last] : null;
    };

    let rangeA: [number, number] | null = null;
    let rangeB: [number, number] | null = null;
    if (series.length > 0) {
      if (compareMode === 'date') {
        rangeA = findDateIndexRange(fromA, toA);
        rangeB = findDateIndexRange(fromB, toB);
      } else {
        const total = series.length;
        const bEnd = total - 1 - skipB;
        const bStart = Math.max(0, bEnd - countB + 1);
        if (countB > 0 && bEnd >= 0 && bStart <= bEnd) {
          rangeB = [bStart, bEnd];
        }
        const aEnd = total - 1 - effectiveSkipA;
        if (aEnd >= 0) {
          const aStart = allBeforeA ? 0 : Math.max(0, aEnd - countA + 1);
          if (aStart <= aEnd) {
            rangeA = [aStart, aEnd];
          }
        }
      }
    }

    const markAreaData: Array<[Record<string, unknown>, Record<string, unknown>]> = [];
    if (rangeA) {
      markAreaData.push([
        {
          name: '期間 A',
          xAxis: rangeA[0],
          itemStyle: {
            color: 'rgba(56, 189, 248, 0.14)',
            borderColor: 'rgba(56, 189, 248, 0.45)',
            borderWidth: 1,
          },
          label: {
            show: true,
            position: 'insideTopLeft',
            color: '#7dd3fc',
            backgroundColor: 'rgba(12, 74, 110, 0.85)',
            padding: [2, 6],
            borderRadius: 3,
            fontSize: 10,
            fontWeight: 600,
          },
        },
        { xAxis: rangeA[1] },
      ]);
    }
    if (rangeB) {
      markAreaData.push([
        {
          name: '期間 B',
          xAxis: rangeB[0],
          itemStyle: {
            color: 'rgba(16, 185, 129, 0.16)',
            borderColor: 'rgba(16, 185, 129, 0.5)',
            borderWidth: 1,
          },
          label: {
            show: true,
            position: 'insideTopRight',
            color: '#6ee7b7',
            backgroundColor: 'rgba(6, 78, 59, 0.85)',
            padding: [2, 6],
            borderRadius: 3,
            fontSize: 10,
            fontWeight: 600,
          },
        },
        { xAxis: rangeB[1] },
      ]);
    }

    return {
      ...(canBrushSelect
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
                color: 'rgba(250, 204, 21, 0.16)',
                borderColor: 'rgba(250, 204, 21, 0.85)',
              },
              outOfBrush: { colorAlpha: 1 },
              throttleType: 'debounce',
              throttleDelay: 50,
            },
          }
        : {}),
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

          const levelLabel = formatLevelLabel(point.level);
          const levelColor = getLevelColor(point.level);
          const deltaStr = formatSignedInteger(point.gradingScore);
          const dateLabel = formatMatchSeriesDateLabel(point.dateJst, point.startTime, todayJst());
          const lines = [
            `<div style="font-weight:600;margin-bottom:4px;">#${point.index} (${dateLabel})</div>`,
          ];
          if (hasRankProgress && levelLabel) {
            const inRankStr =
              point.levelPt !== null && point.levelMaxPt !== null
                ? ` <strong>${point.levelPt.toLocaleString('ja-JP')} / ${point.levelMaxPt.toLocaleString('ja-JP')} pt</strong>`
                : '';
            lines.push(
              `<div>段位: ${formatLevelTooltipHtml(point.level, levelLabel)}${inRankStr} <span style="color:#94a3b8;">(今回 ${deltaStr} pt)</span></div>`,
            );
          } else {
            lines.push(
              `<div>累積段位pt: <strong style="color:${levelColor};">${formatSignedInteger(point.cumulativeGradingScore)} pt</strong> <span style="color:#94a3b8;">(今回 ${deltaStr} pt)</span></div>`,
            );
          }
          return lines.join('');
        },
      },
      grid: { left: hasRankProgress ? 88 : 52, right: 20, top: 28, bottom: 28 },
      xAxis: {
        type: 'category',
        data: xLabels,
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#94a3b8', fontSize: 11 },
      },
      yAxis: hasRankProgress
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
          name: hasRankProgress ? '段位推移' : '累積段位pt',
          type: 'line',
          data: series.map((p) => (hasRankProgress ? p.rankProgressPt : p.cumulativeGradingScore)),
          smooth: false,
          showSymbol: series.length <= 60,
          lineStyle:
            rankColorPieces.length > 0
              ? { width: 2 }
              : { width: 2, color: DEFAULT_PT_LINE_COLOR },
          areaStyle:
            rankColorPieces.length > 0
              ? { opacity: 0.1 }
              : { color: 'rgba(56, 189, 248, 0.1)' },
          markArea: {
            silent: true,
            data: markAreaData,
          },
          markLine: {
            symbol: ['none', 'none'],
            data: [...rankBoundaryLines, ...milestoneLines],
          },
        },
      ],
    };
  }, [
    rankSeries,
    milestones,
    rankColorPieces,
    canBrushSelect,
    compareMode,
    fromA,
    toA,
    fromB,
    toB,
    countA,
    allBeforeA,
    effectiveSkipA,
    countB,
    skipB,
  ]);

  useEffect(() => {
    let cancelled = false;
    const params =
      compareMode === 'date'
        ? {
            playerId,
            gameType,
            fromA,
            toA,
            fromB,
            toB,
            modeIds: selectedModes,
          }
        : {
            playerId,
            gameType,
            recentA: allBeforeA ? null : countA,
            skipA: effectiveSkipA,
            recentB: countB,
            skipB,
            modeIds: selectedModes,
          };

    fetchCompare(params)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    playerId,
    gameType,
    compareMode,
    fromA,
    toA,
    fromB,
    toB,
    countA,
    allBeforeA,
    effectiveSkipA,
    countB,
    skipB,
    selectedModes,
    refreshTick,
  ]);

  const applyMilestoneSplit = (dateJst: string) => {
    setCompareMode('date');
    setFromA(minDate ?? '');
    setToA(addDaysJst(dateJst, -1));
    setFromB(dateJst);
    setToB(maxDate ?? todayJst());
  };

  const applyDatePreset = (
    nextFromA: string,
    nextToA: string,
    nextFromB: string,
    nextToB: string,
  ) => {
    setCompareMode('date');
    setFromA(nextFromA);
    setToA(nextToA);
    setFromB(nextFromB);
    setToB(nextToB);
  };

  const baseDate = todayJst();
  const thisMonthStart = `${baseDate.slice(0, 7)}-01`;
  const prevMonthEnd = addDaysJst(thisMonthStart, -1);
  const prevMonthStart = `${prevMonthEnd.slice(0, 7)}-01`;

  const datePresets = [
    {
      label: '直近7日 vs 前7日',
      fromA: addDaysJst(baseDate, -13),
      toA: addDaysJst(baseDate, -7),
      fromB: addDaysJst(baseDate, -6),
      toB: baseDate,
    },
    {
      label: '直近14日 vs 前14日',
      fromA: addDaysJst(baseDate, -27),
      toA: addDaysJst(baseDate, -14),
      fromB: addDaysJst(baseDate, -13),
      toB: baseDate,
    },
    {
      label: '直近30日 vs 前30日',
      fromA: addDaysJst(baseDate, -59),
      toA: addDaysJst(baseDate, -30),
      fromB: addDaysJst(baseDate, -29),
      toB: baseDate,
    },
    {
      label: '直近30日 vs それ以前すべて',
      fromA: minDate ?? '',
      toA: addDaysJst(baseDate, -30),
      fromB: addDaysJst(baseDate, -29),
      toB: baseDate,
    },
    {
      label: '今月 vs 先月',
      fromA: prevMonthStart,
      toA: prevMonthEnd,
      fromB: thisMonthStart,
      toB: baseDate,
    },
  ] as const;

  const applyCountPreset = (nextCountB: number, nextCountA: number | null) => {
    setCompareMode('count');
    setCountB(nextCountB);
    setEditingCountB(null);
    setSkipB(0);
    setCustomSkipA(null);
    if (nextCountA === null) {
      setAllBeforeA(true);
    } else {
      setAllBeforeA(false);
      setCountA(nextCountA);
      setEditingCountA(null);
    }
  };

  const meta = GAME_TYPE_META[gameType];
  const basicA = data?.periodA.overview.basic;
  const basicB = data?.periodB.overview.basic;
  const basicDiff = data?.diff.basic;
  const rankPerfA = data?.periodA.overview.rankPerformance;
  const rankPerfB = data?.periodB.overview.rankPerformance;
  const expectedPtDiff =
    rankPerfA?.expectedGradingPt !== null &&
    rankPerfA?.expectedGradingPt !== undefined &&
    rankPerfB?.expectedGradingPt !== null &&
    rankPerfB?.expectedGradingPt !== undefined
      ? rankPerfB.expectedGradingPt - rankPerfA.expectedGradingPt
      : null;
  const stableRankDiff =
    rankPerfA?.stableRankIndex !== null &&
    rankPerfA?.stableRankIndex !== undefined &&
    rankPerfB?.stableRankIndex !== null &&
    rankPerfB?.stableRankIndex !== undefined
      ? rankPerfB.stableRankIndex - rankPerfA.stableRankIndex
      : null;
  const extA = data?.periodA.overview.extended;
  const extB = data?.periodB.overview.extended;
  const extDiff = data?.diff.extended;

  const renderStableRankCell = (
    rankPerf: NonNullable<CompareResponse['periodA']['overview']['rankPerformance']> | undefined,
    fallbackColor: string,
  ): ReactNode => {
    if (!rankPerf?.stableRankLabel) return '—';
    const topPct =
      rankPerf.stableRankColorLevel !== null && rankPerf.stableRankColorLevel !== undefined
        ? computeRankTopPercent(
            levelDistribution,
            rankPerf.stableRankColorLevel,
            rankPerf.stableRankProgress,
          )
        : null;
    const topLabel = formatTopPercent(topPct?.topPercent);
    const topTitle =
      topPct && rankPerf.stableRankLabel
        ? `牌譜屋 全サーバー集計（雀士3〜魂天 ${topPct.totalPlayers.toLocaleString('ja-JP')}人基準）・${rankPerf.stableRankLabel}以上: ${formatTopPercent(topPct.tierTopPercent)}`
        : undefined;
    return (
      <span title={topTitle}>
        <RankLabel
          level={rankPerf.stableRankColorLevel}
          className="font-bold"
          fallbackColor={fallbackColor}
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
        {topLabel && (
          <span className="ml-1.5 hidden rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700/80 sm:inline-block">
            {topLabel}
          </span>
        )}
        {rankPerf.isLowSample && <span className="font-normal text-amber-300"> ?</span>}
      </span>
    );
  };

  const basicRows: Array<{
    label: string;
    a: ReactNode;
    b: ReactNode;
    diffText: string;
    diffColor: string;
  }> = [
    {
      label: '対局数',
      a: formatInteger(basicA?.matchCount),
      b: formatInteger(basicB?.matchCount),
      diffText: formatSignedInteger(basicDiff?.matchCount),
      diffColor: 'text-slate-400',
    },
    {
      label: '平均順位',
      a: formatDecimal(basicA?.avgRank, 3),
      b: formatDecimal(basicB?.avgRank, 3),
      diffText: formatSignedDecimal(basicDiff?.avgRank ?? null, 3),
      diffColor: getDiffColorClass(basicDiff?.avgRank ?? null, 'lower'),
    },
    {
      label: '段位pt累計',
      a: formatSignedInteger(basicA?.totalGradingScore),
      b: formatSignedInteger(basicB?.totalGradingScore),
      diffText: formatSignedInteger(basicDiff?.totalGradingScore),
      diffColor: getDiffColorClass(basicDiff?.totalGradingScore ?? null, 'higher'),
    },
    {
      label: '1戦あたりpt期待値',
      a:
        rankPerfA?.expectedGradingPt !== null && rankPerfA?.expectedGradingPt !== undefined
          ? `${formatSignedDecimal(rankPerfA.expectedGradingPt, 1)} pt`
          : '—',
      b:
        rankPerfB?.expectedGradingPt !== null && rankPerfB?.expectedGradingPt !== undefined
          ? `${formatSignedDecimal(rankPerfB.expectedGradingPt, 1)} pt`
          : '—',
      diffText:
        expectedPtDiff !== null ? `${formatSignedDecimal(expectedPtDiff, 1)} pt` : '—',
      diffColor: getDiffColorClass(expectedPtDiff, 'higher'),
    },
    {
      label: '安定段位',
      a: renderStableRankCell(rankPerfA, '#cbd5e1'),
      b: renderStableRankCell(rankPerfB, '#f1f5f9'),
      diffText:
        stableRankDiff !== null ? `${formatSignedDecimal(stableRankDiff, 1)} 段` : '—',
      diffColor: getDiffColorClass(stableRankDiff, 'higher'),
    },
    {
      label: 'トップ率 (1位)',
      a: formatPercent(basicA?.topRate),
      b: formatPercent(basicB?.topRate),
      diffText: formatSignedPercent(basicDiff?.topRate),
      diffColor: getDiffColorClass(basicDiff?.topRate ?? null, 'higher'),
    },
    {
      label: '連対率 (1-2位)',
      a: formatPercent(basicA?.rentaiRate),
      b: formatPercent(basicB?.rentaiRate),
      diffText: formatSignedPercent(basicDiff?.rentaiRate),
      diffColor: getDiffColorClass(basicDiff?.rentaiRate ?? null, 'higher'),
    },
    ...(meta.playerCount === 4
      ? [
          {
            label: 'ラス回避率',
            a: formatPercent(basicA?.lastAvoidRate),
            b: formatPercent(basicB?.lastAvoidRate),
            diffText: formatSignedPercent(basicDiff?.lastAvoidRate),
            diffColor: getDiffColorClass(basicDiff?.lastAvoidRate ?? null, 'higher'),
          },
        ]
      : []),
    {
      label: '飛び率',
      a: formatPercent(basicA?.bustRate),
      b: formatPercent(basicB?.bustRate),
      diffText: formatSignedPercent(basicDiff?.bustRate),
      diffColor: getDiffColorClass(basicDiff?.bustRate ?? null, 'lower'),
    },
    {
      label: '平均素点',
      a: formatInteger(basicA?.avgScore),
      b: formatInteger(basicB?.avgScore),
      diffText: formatSignedInteger(basicDiff?.avgScore),
      diffColor: getDiffColorClass(basicDiff?.avgScore ?? null, 'higher'),
    },
  ];

  return (
    <div className="space-y-5">
      {/* 期間A / 期間B セレクタ */}
      <section className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
        <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start">
            <h2 className="whitespace-nowrap text-sm font-semibold text-slate-200">
              期間比較<span className="hidden sm:inline">（Before / After）</span>— {meta.label}
            </h2>
            <div className="inline-flex shrink-0 rounded-md bg-slate-900 p-0.5 ring-1 ring-slate-800">
              <button
                type="button"
                onClick={() => setCompareMode('date')}
                className={`whitespace-nowrap rounded px-2.5 py-0.5 text-[11px] font-medium transition ${
                  compareMode === 'date'
                    ? 'bg-slate-700 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                日付で指定
              </button>
              <button
                type="button"
                onClick={() => setCompareMode('count')}
                className={`whitespace-nowrap rounded px-2.5 py-0.5 text-[11px] font-medium transition ${
                  compareMode === 'count'
                    ? 'bg-slate-700 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                試合数で指定
              </button>
            </div>
          </div>

          {compareMode === 'date' ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto sm:flex-wrap sm:overflow-visible">
                {datePresets.map((preset) => {
                  const active =
                    fromA === preset.fromA &&
                    toA === preset.toA &&
                    fromB === preset.fromB &&
                    toB === preset.toB;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        applyDatePreset(preset.fromA, preset.toA, preset.fromB, preset.toB)
                      }
                      className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {milestones.length > 0 && (
                <div className="flex min-w-0 items-center gap-1.5">
                  <Flag className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <select
                    aria-label="マイルストーン前後で比較"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) applyMilestoneSplit(e.target.value);
                    }}
                    className="w-full min-w-0 rounded-md border border-amber-500/40 bg-slate-900 px-2.5 py-1 text-xs text-amber-300 focus:border-amber-400 focus:outline-none sm:w-auto"
                  >
                    <option value="">マイルストーン前後で自動設定...</option>
                    {milestones.map((m) => (
                      <option key={m.id} value={m.dateJst}>
                        {m.dateJst}「{m.title}」の前後を比較
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          ) : (
            <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto sm:flex-wrap sm:overflow-visible">
              {(
                [
                  { label: '直近50戦 vs 前50戦', b: 50, a: 50 },
                  { label: '直近100戦 vs 前100戦', b: 100, a: 100 },
                  { label: '直近200戦 vs 前200戦', b: 200, a: 200 },
                  { label: '直近100戦 vs それ以前すべて', b: 100, a: null },
                ] as const
              ).map((preset) => {
                const active =
                  skipB === 0 &&
                  customSkipA === null &&
                  countB === preset.b &&
                  (preset.a === null ? allBeforeA : !allBeforeA && countA === preset.a);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyCountPreset(preset.b, preset.a)}
                    className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
          <div className="rounded-lg border border-slate-800 bg-[#0d1117] p-3">
            <div className="mb-2 text-xs font-semibold text-slate-300">
              期間 A（Before）
              <span className="ml-2 font-normal text-slate-500 tabular-nums">
                {basicA?.matchCount ?? 0}戦 / {extA?.roundCount ?? 0}局
              </span>
            </div>
            {compareMode === 'date' ? (
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2">
                <input
                  type="date"
                  value={fromA}
                  onChange={(e) => setFromA(e.target.value)}
                  className="w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-sky-500 focus:outline-none"
                />
                <span className="text-xs text-slate-500">〜</span>
                <input
                  type="date"
                  value={toA}
                  onChange={(e) => setToA(e.target.value)}
                  className="w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-sky-500 focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                    <span>{customSkipA !== null ? '区間' : 'その前の'}</span>
                    <input
                      type="number"
                      min={1}
                      step={10}
                      disabled={allBeforeA}
                      value={countAInput}
                      onChange={(e) => {
                        setEditingCountA(e.target.value);
                        const parsed = Number(e.target.value);
                        if (Number.isInteger(parsed) && parsed >= 1) {
                          setCountA(parsed);
                        }
                      }}
                      onBlur={() => setEditingCountA(null)}
                      className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-right text-xs text-slate-100 tabular-nums focus:border-sky-500 focus:outline-none disabled:opacity-40"
                    />
                    <span>戦</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setAllBeforeA((v) => !v)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      allBeforeA
                        ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                        : 'bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    それ以前すべて
                  </button>
                  {customSkipA !== null && (
                    <button
                      type="button"
                      onClick={() => setCustomSkipA(null)}
                      className="rounded-md border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-200 transition hover:bg-sky-500/20"
                    >
                      最新から {customSkipA} 戦前まで（解除）
                    </button>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {data?.periodA.from && data?.periodA.to
                    ? `対象日: ${data.periodA.from} 〜 ${data.periodA.to}`
                    : '対象対局なし'}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-center">
            <ArrowRight className="h-5 w-5 rotate-90 text-slate-500 md:rotate-0" />
          </div>

          <div className="rounded-lg border border-emerald-500/30 bg-[#0d1117] p-3">
            <div className="mb-2 text-xs font-semibold text-emerald-300">
              期間 B（After）
              <span className="ml-2 font-normal text-slate-400 tabular-nums">
                {basicB?.matchCount ?? 0}戦 / {extB?.roundCount ?? 0}局
              </span>
            </div>
            {compareMode === 'date' ? (
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2">
                <input
                  type="date"
                  value={fromB}
                  onChange={(e) => setFromB(e.target.value)}
                  className="w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-emerald-500 focus:outline-none"
                />
                <span className="text-xs text-slate-500">〜</span>
                <input
                  type="date"
                  value={toB}
                  onChange={(e) => setToB(e.target.value)}
                  className="w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-emerald-500 focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-200">
                    <span>{skipB > 0 ? '区間' : '直近'}</span>
                    <input
                      type="number"
                      min={1}
                      step={10}
                      value={countBInput}
                      onChange={(e) => {
                        setEditingCountB(e.target.value);
                        const parsed = Number(e.target.value);
                        if (Number.isInteger(parsed) && parsed >= 1) {
                          setCountB(parsed);
                        }
                      }}
                      onBlur={() => setEditingCountB(null)}
                      className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-right text-xs text-slate-100 tabular-nums focus:border-emerald-500 focus:outline-none"
                    />
                    <span>戦</span>
                  </label>
                  {skipB > 0 && (
                    <button
                      type="button"
                      onClick={() => setSkipB(0)}
                      className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-200 transition hover:bg-emerald-500/20"
                    >
                      最新から {skipB} 戦前まで（最新に戻す）
                    </button>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {data?.periodB.from && data?.periodB.to
                    ? `対象日: ${data.periodB.from} 〜 ${data.periodB.to}`
                    : '対象対局なし'}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 段位推移グラフから期間 A / 期間 B を指定 */}
      <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-200">
              段位推移から比較期間を選択
            </h3>
            <div className="flex items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 text-sky-300">
                <span className="h-2.5 w-2.5 rounded-sm border border-sky-400/60 bg-sky-500/25" />
                期間 A (Before)
              </span>
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <span className="h-2.5 w-2.5 rounded-sm border border-emerald-400/60 bg-emerald-500/25" />
                期間 B (After)
              </span>
            </div>
          </div>

          {presentRankTiers.length > 0 && (
            <div className="hidden items-center gap-2 text-[11px] sm:flex">
              {presentRankTiers.map((tier) => (
                <span key={tier.label} className="inline-flex items-center gap-1 text-slate-300">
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
        </div>

        {brushPreview ? (
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-200 tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
                <CalendarRange className="h-3.5 w-3.5" />
                {isCountMode ? (
                  <>
                    #{brushPreview.startMatchIndex} 〜 #{brushPreview.endMatchIndex}
                    <span className="font-normal text-amber-200/80">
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
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleApplyBrushToPeriod('A')}
                className="rounded-md bg-sky-500 px-2.5 py-1 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
              >
                期間 A に設定
              </button>
              <button
                type="button"
                onClick={() => handleApplyBrushToPeriod('B')}
                className="rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                期間 B に設定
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
          canBrushSelect && (
            <div className="mb-2 flex items-center gap-1.5 text-[11px] text-slate-400">
              <CalendarRange className="h-3.5 w-3.5 text-slate-500" />
              グラフ上をドラッグして範囲を選択し、期間 A（Before）または期間 B（After）に設定できます
            </div>
          )
        )}

        {rankSeries.length === 0 ? (
          <div className="flex h-52 items-center justify-center text-sm text-slate-500">
            対局データがありません
          </div>
        ) : (
          <EChart
            option={rankChartOption}
            height={250}
            brushEnabled={canBrushSelect}
            brushResetKey={brushResetKey}
            onBrushRangeChange={handleBrushRangeChange}
          />
        )}
      </section>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          エラー: {error}
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-xl border border-slate-800 bg-[#161b22] p-12 text-center text-sm text-slate-400">
          比較データを計算中...
        </div>
      ) : (
        <>
          {/* 基本戦績比較テーブル */}
          <section className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-200">基本戦績の比較</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="whitespace-nowrap py-2 pr-3 text-left font-medium">指標</th>
                    <th className="whitespace-nowrap px-2 py-2 text-right font-medium">
                      <span className="sm:hidden">期間 A</span>
                      <span className="hidden sm:inline">期間 A (Before)</span>
                    </th>
                    <th className="whitespace-nowrap px-2 py-2 text-right font-medium">
                      <span className="sm:hidden">期間 B</span>
                      <span className="hidden sm:inline">期間 B (After)</span>
                    </th>
                    <th className="whitespace-nowrap py-2 pl-2 text-right font-medium">
                      <span className="sm:hidden">差分</span>
                      <span className="hidden sm:inline">差分 (B - A)</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 tabular-nums">
                  {basicRows.map((row) => (
                    <tr key={row.label} className="hover:bg-slate-800/30">
                      <td className="whitespace-nowrap py-2 pr-3 text-slate-300">{row.label}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-slate-300">
                        {row.a}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right font-medium text-slate-100">
                        {row.b}
                      </td>
                      <td className={`whitespace-nowrap py-2 pl-2 text-right ${row.diffColor}`}>
                        {row.diffText}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 詳細スタッツ比較グリッド */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {EXTENDED_STAT_CATEGORIES.map((category) => (
              <div
                key={category.id}
                className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4"
              >
                <h3 className="mb-3 border-b border-slate-800 pb-2 text-xs font-semibold text-slate-300">
                  {category.title}
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="text-[11px] text-slate-500">
                      <tr>
                        <th className="whitespace-nowrap pb-1.5 pr-2 text-left font-normal">指標</th>
                        <th className="whitespace-nowrap px-2 pb-1.5 text-right font-normal">A</th>
                        <th className="whitespace-nowrap px-2 pb-1.5 text-right font-normal">B</th>
                        <th className="whitespace-nowrap pb-1.5 pl-2 text-right font-normal">差分</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50 tabular-nums">
                      {category.items.map((item) => {
                        const valA = extA ? extA[item.key] : null;
                        const valB = extB ? extB[item.key] : null;
                        const diff = extDiff ? extDiff[item.key] : null;
                        return (
                          <tr key={item.key} className="hover:bg-slate-800/30">
                            <td className="whitespace-nowrap py-1.5 pr-2 text-slate-400">
                              {item.label}
                            </td>
                            <td className="whitespace-nowrap px-2 py-1.5 text-right text-slate-300">
                              {formatVal(valA, item.format)}
                            </td>
                            <td className="whitespace-nowrap px-2 py-1.5 text-right font-medium text-slate-100">
                              {formatVal(valB, item.format)}
                            </td>
                            <td
                              className={`whitespace-nowrap py-1.5 pl-2 text-right ${getDiffColorClass(diff, item.better)}`}
                            >
                              {formatDiffVal(diff, item.format)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
