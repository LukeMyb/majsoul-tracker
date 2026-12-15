import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { GAME_TYPE_META } from '@majsoul-tracker/shared';
import type {
  ActivityBucket,
  GameType,
  Milestone,
  ModeId,
  TrendGranularity,
  TrendsResponse,
} from '@majsoul-tracker/shared';
import { fetchTrends } from '../lib/api.js';
import {
  formatDecimal,
  formatInteger,
  formatPercent,
  formatSignedInteger,
} from '../lib/format.js';
import { scopedStorageKey } from '../lib/filterScope.js';
import { createEnumParser, usePersistedState } from '../lib/storage.js';
import { EChart } from './EChart.js';

const parseGranularity = createEnumParser(['day', 'week', 'month'] as const);
const parseOverlayMetric = createEnumParser(['avgRank', 'pt'] as const);
const parseOrderMetric = createEnumParser(['lastRate', 'avgRank'] as const);

type OverlayMetric = 'avgRank' | 'pt';
type OrderMetric = 'lastRate' | 'avgRank';

const MIN_SAMPLE_FOR_INSIGHT = 10;
const LOW_SAMPLE_THRESHOLD = 5;

interface TrendsViewProps {
  readonly playerId: number | null;
  readonly gameType: GameType;
  readonly from: string;
  readonly to: string;
  readonly recent: number | null;
  readonly skip?: number | null;
  readonly selectedModes: readonly ModeId[];
  readonly milestones: readonly Milestone[];
  readonly storageScopeKey?: string;
  readonly refreshTick?: number;
}

function getRankPalette(playerCount: number): readonly {
  readonly label: string;
  readonly color: string;
}[] {
  if (playerCount === 3) {
    return [
      { label: '1着', color: 'rgba(16, 185, 129, 0.72)' },
      { label: '2着', color: 'rgba(56, 189, 248, 0.72)' },
      { label: '3着', color: 'rgba(244, 63, 94, 0.72)' },
    ];
  }
  return [
    { label: '1着', color: 'rgba(16, 185, 129, 0.72)' },
    { label: '2着', color: 'rgba(56, 189, 248, 0.72)' },
    { label: '3着', color: 'rgba(245, 158, 11, 0.72)' },
    { label: '4着', color: 'rgba(244, 63, 94, 0.72)' },
  ];
}

function getRankBadgeClass(rank: number, playerCount: number): string {
  if (rank === 1) return 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40';
  if (rank === 2) return 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40';
  if (rank === 3 && playerCount === 4) {
    return 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40';
  }
  return 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40';
}

function formatRankBreakdown(rankCounts: readonly number[]): string {
  return rankCounts.map((c, idx) => `${idx + 1}着:${c}`).join(' / ');
}

function resolveMilestoneBucketIndex(
  buckets: readonly string[],
  dateJst: string,
  granularity: TrendGranularity,
): number {
  const targetKey = granularity === 'month' ? dateJst.slice(0, 7) : dateJst;
  return buckets.findIndex((b) => b >= targetKey);
}

function buildConditionChartOption(params: {
  readonly buckets: readonly ActivityBucket[];
  readonly playerCount: number;
  readonly baseAvgRank: number;
  readonly barColor: string;
  readonly lineColor: string;
  readonly metric?: OrderMetric;
  readonly rotateLabels?: boolean;
}): EChartsCoreOption {
  const {
    buckets,
    playerCount,
    baseAvgRank,
    barColor,
    lineColor,
    metric = 'avgRank',
    rotateLabels = false,
  } = params;
  const labels = buckets.map((b) => b.label);

  const isAvgRank = metric === 'avgRank';
  const seriesLabel = isAvgRank ? '平均順位' : 'ラス率';
  const activeLineColor = isAvgRank ? lineColor : '#f43f5e';
  const baseLastRatePct = Number((100 / playerCount).toFixed(1));

  const lineData = buckets.map((b) => {
    const rawVal = isAvgRank
      ? b.avgRank
      : b.lastRate !== null
        ? b.lastRate * 100
        : null;
    if (rawVal === null) return null;
    return {
      value: Number(rawVal.toFixed(isAvgRank ? 3 : 2)),
      symbolSize: b.matchCount < LOW_SAMPLE_THRESHOLD ? 5 : 8,
      itemStyle: {
        color: activeLineColor,
        opacity: b.matchCount < LOW_SAMPLE_THRESHOLD ? 0.5 : 1,
      },
    };
  });

  const markLineData = isAvgRank
    ? [
        {
          yAxis: baseAvgRank,
          lineStyle: { color: '#64748b', type: 'dashed' as const },
          label: {
            formatter: `基準 ${baseAvgRank.toFixed(2)}`,
            color: '#94a3b8',
            fontSize: 10,
          },
        },
      ]
    : [
        {
          yAxis: baseLastRatePct,
          lineStyle: { color: '#64748b', type: 'dashed' as const },
          label: {
            formatter: `均等 ${baseLastRatePct}%`,
            color: '#94a3b8',
            fontSize: 10,
          },
        },
      ];

  return {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#161b22',
      borderColor: '#30363d',
      textStyle: { color: '#e6edf3', fontSize: 12 },
      formatter: (raw: unknown) => {
        const items = Array.isArray(raw) ? raw : [raw];
        const first = items[0] as { dataIndex?: number } | undefined;
        const idx = first?.dataIndex;
        if (typeof idx !== 'number') return '';
        const b = buckets[idx];
        if (!b) return '';
        if (b.matchCount === 0) {
          return `<div style="font-weight:600;margin-bottom:4px">${b.label}</div><div style="color:#94a3b8">対局なし</div>`;
        }
        const lowNote =
          b.matchCount < LOW_SAMPLE_THRESHOLD
            ? ' <span style="color:#fbbf24;font-size:11px">(サンプル少)</span>'
            : '';
        const ptColor =
          b.totalGradingScore > 0
            ? '#34d399'
            : b.totalGradingScore < 0
              ? '#fb7185'
              : '#cbd5e1';
        return [
          `<div style="font-weight:600;margin-bottom:4px">${b.label}${lowNote}</div>`,
          `<div>対局数: <b>${b.matchCount}戦</b> <span style="color:#94a3b8">(${formatRankBreakdown(b.rankCounts)})</span></div>`,
          `<div>ラス率 / 平均順位: <b>${formatPercent(b.lastRate, 1)}</b> / <b>${formatDecimal(b.avgRank, 2)}</b></div>`,
          `<div>トップ率: <b>${formatPercent(b.topRate, 1)}</b></div>`,
          `<div>合計pt: <b style="color:${ptColor}">${formatSignedInteger(b.totalGradingScore)} pt</b></div>`,
        ].join('');
      },
    },
    legend: {
      top: 0,
      right: 12,
      textStyle: { color: '#94a3b8', fontSize: 11 },
    },
    grid: { left: 48, right: 46, top: 42, bottom: rotateLabels ? 38 : 30 },
    xAxis: {
      type: 'category',
      data: labels,
      axisLine: { lineStyle: { color: '#334155' } },
      axisLabel: {
        color: '#94a3b8',
        fontSize: 11,
        interval: 0,
        rotate: rotateLabels ? 30 : 0,
      },
    },
    yAxis: [
      isAvgRank
        ? {
            type: 'value',
            name: '平均順位',
            nameGap: 14,
            nameTextStyle: { color: '#94a3b8', fontSize: 11 },
            inverse: true,
            min: 1,
            max: playerCount,
            axisLabel: { color: '#94a3b8', fontSize: 11 },
            splitLine: { lineStyle: { color: '#1e293b' } },
          }
        : {
            type: 'value',
            name: seriesLabel,
            nameGap: 14,
            nameTextStyle: { color: '#94a3b8', fontSize: 11 },
            min: 0,
            axisLabel: { color: '#94a3b8', fontSize: 11, formatter: '{value}%' },
            splitLine: { lineStyle: { color: '#1e293b' } },
          },
      {
        type: 'value',
        name: '対局数',
        nameGap: 14,
        nameTextStyle: { color: '#64748b', fontSize: 11 },
        min: 0,
        minInterval: 1,
        axisLabel: { color: '#64748b', fontSize: 11 },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '対局数',
        type: 'bar',
        yAxisIndex: 1,
        data: buckets.map((b) => b.matchCount),
        itemStyle: { color: barColor, borderRadius: [3, 3, 0, 0] },
        barMaxWidth: 26,
      },
      {
        name: seriesLabel,
        type: 'line',
        yAxisIndex: 0,
        data: lineData,
        smooth: false,
        connectNulls: false,
        lineStyle: { width: 2.2, color: activeLineColor },
        itemStyle: { color: activeLineColor },
        markLine:
          markLineData.length > 0
            ? {
                symbol: ['none', 'none'],
                data: markLineData,
              }
            : undefined,
      },
    ],
  };
}

export function TrendsView({
  playerId,
  gameType,
  from,
  to,
  recent,
  skip = null,
  selectedModes,
  milestones,
  storageScopeKey = '',
  refreshTick = 0,
}: TrendsViewProps) {
  const [granularity, setGranularity] = usePersistedState<TrendGranularity>(
    scopedStorageKey('trends.granularity', storageScopeKey),
    'day',
    parseGranularity,
    { fallbackKey: 'trends.granularity' },
  );
  const [overlayMetric, setOverlayMetric] = usePersistedState<OverlayMetric>(
    scopedStorageKey('trends.overlayMetric', storageScopeKey),
    'avgRank',
    parseOverlayMetric,
    { fallbackKey: 'trends.overlayMetric' },
  );
  const [orderMetric, setOrderMetric] = usePersistedState<OrderMetric>(
    scopedStorageKey('trends.orderMetric.v2', storageScopeKey),
    'lastRate',
    parseOrderMetric,
    { fallbackKey: 'trends.orderMetric.v2' },
  );
  const [data, setData] = useState<TrendsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchTrends({
      playerId,
      gameType,
      from,
      to,
      recent,
      skip,
      modeIds: selectedModes,
      granularity,
    })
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
  }, [playerId, gameType, from, to, recent, skip, selectedModes, granularity, refreshTick]);

  const meta = GAME_TYPE_META[gameType];

  const { volumeOption, hourOption, dailyOrderOption, slotHighlights } = useMemo<{
    volumeOption: EChartsCoreOption;
    hourOption: EChartsCoreOption;
    dailyOrderOption: EChartsCoreOption;
    slotHighlights: { bestKey: string | null; worstKey: string | null };
  }>(() => {
    const points = data?.points ?? [];
    const buckets = points.map((p) => p.bucket);
    const palette = getRankPalette(meta.playerCount);

    const milestoneLines = milestones
      .map((ms) => {
        const idx = resolveMilestoneBucketIndex(buckets, ms.dateJst, granularity);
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

    const stackedBarSeries = palette.map((rankMeta, rankIdx) => ({
      name: rankMeta.label,
      type: 'bar',
      stack: 'ranks',
      yAxisIndex: 1,
      data: points.map((p) => p.rankCounts[rankIdx] ?? 0),
      itemStyle: {
        color: rankMeta.color,
        borderRadius: rankIdx === palette.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0],
      },
      barMaxWidth: 28,
    }));

    const isAvgRank = overlayMetric === 'avgRank';

    const volumeOpt: EChartsCoreOption = {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#161b22',
        borderColor: '#30363d',
        textStyle: { color: '#e6edf3', fontSize: 12 },
        formatter: (raw: unknown) => {
          const items = Array.isArray(raw) ? raw : [raw];
          const first = items[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex;
          if (typeof idx !== 'number') return '';
          const p = points[idx];
          if (!p) return '';
          const ptColor =
            p.totalGradingScore > 0
              ? '#34d399'
              : p.totalGradingScore < 0
                ? '#fb7185'
                : '#cbd5e1';
          return [
            `<div style="font-weight:600;margin-bottom:4px">${p.bucket}</div>`,
            `<div>対局数: <b>${p.matchCount}戦</b> <span style="color:#94a3b8">(${formatRankBreakdown(p.rankCounts)})</span></div>`,
            `<div>平均順位: <b>${formatDecimal(p.avgRank, 2)}</b></div>`,
            `<div>収支pt: <b style="color:${ptColor}">${formatSignedInteger(p.totalGradingScore)} pt</b></div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        left: 'center',
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      grid: { left: 52, right: 48, top: 46, bottom: 32 },
      xAxis: {
        type: 'category',
        data: buckets,
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#94a3b8', fontSize: 11 },
      },
      yAxis: [
        isAvgRank
          ? {
              type: 'value',
              name: '平均順位',
              nameGap: 14,
              nameTextStyle: { color: '#94a3b8', fontSize: 11 },
              inverse: true,
              min: 1,
              max: meta.playerCount,
              axisLabel: { color: '#94a3b8', fontSize: 11 },
              splitLine: { lineStyle: { color: '#1e293b' } },
            }
          : {
              type: 'value',
              name: '収支pt',
              nameGap: 14,
              nameTextStyle: { color: '#94a3b8', fontSize: 11 },
              axisLabel: { color: '#94a3b8', fontSize: 11 },
              splitLine: { lineStyle: { color: '#1e293b' } },
            },
        {
          type: 'value',
          name: '対局数',
          nameGap: 14,
          nameTextStyle: { color: '#64748b', fontSize: 11 },
          min: 0,
          minInterval: 1,
          axisLabel: { color: '#64748b', fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        ...stackedBarSeries,
        {
          name: isAvgRank ? '平均順位' : '収支pt',
          type: 'line',
          yAxisIndex: 0,
          data: points.map((p) =>
            isAvgRank
              ? p.avgRank !== null
                ? Number(p.avgRank.toFixed(3))
                : null
              : p.totalGradingScore,
          ),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2.2, color: isAvgRank ? '#e2e8f0' : '#fbbf24' },
          itemStyle: { color: isAvgRank ? '#e2e8f0' : '#fbbf24' },
          z: 5,
          markLine: {
            symbol: ['none', 'none'],
            data: [
              isAvgRank
                ? {
                    yAxis: meta.baseAvgRank,
                    lineStyle: { color: '#64748b', type: 'dashed' },
                    label: {
                      formatter: `基準 ${meta.baseAvgRank.toFixed(2)}`,
                      color: '#94a3b8',
                      fontSize: 10,
                    },
                  }
                : {
                    yAxis: 0,
                    lineStyle: { color: '#64748b', type: 'dashed' },
                    label: {
                      formatter: '0 pt',
                      color: '#94a3b8',
                      fontSize: 10,
                    },
                  },
              ...milestoneLines,
            ],
          },
        },
      ],
    };

    const activity = data?.activity;
    const hourOpt = buildConditionChartOption({
      buckets: activity?.byHour ?? [],
      playerCount: meta.playerCount,
      baseAvgRank: meta.baseAvgRank,
      barColor: 'rgba(56, 189, 248, 0.34)',
      lineColor: '#38bdf8',
      rotateLabels: true,
    });

    const dailyOrderOpt = buildConditionChartOption({
      buckets: activity?.byDailyGameOrder ?? [],
      playerCount: meta.playerCount,
      baseAvgRank: meta.baseAvgRank,
      barColor: 'rgba(167, 139, 250, 0.34)',
      lineColor: '#a78bfa',
      metric: orderMetric,
    });

    // 時間帯ブロック（深夜/朝/昼/夜）の好調・注意ハイライト判定（10戦以上の区分が2つ以上ある場合）
    const eligibleSlots = (activity?.byTimeSlot ?? []).filter(
      (s) => s.matchCount >= MIN_SAMPLE_FOR_INSIGHT && s.avgRank !== null,
    );
    let bestKey: string | null = null;
    let worstKey: string | null = null;
    if (eligibleSlots.length >= 2) {
      const sorted = [...eligibleSlots].sort((a, b) => (a.avgRank ?? 9) - (b.avgRank ?? 9));
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      if (best && (best.avgRank ?? 9) < meta.baseAvgRank) {
        bestKey = best.key;
      }
      if (worst && worst.key !== bestKey && (worst.avgRank ?? 0) > meta.baseAvgRank) {
        worstKey = worst.key;
      }
    }

    return {
      volumeOption: volumeOpt,
      hourOption: hourOpt,
      dailyOrderOption: dailyOrderOpt,
      slotHighlights: { bestKey, worstKey },
    };
  }, [data, milestones, granularity, overlayMetric, orderMetric, meta.playerCount, meta.baseAvgRank]);

  const summary = data?.activity.summary;
  const timeSlots = data?.activity.byTimeSlot ?? [];
  const sessionMental = data?.activity.sessionMental;
  const baseLastRate = 1 / meta.playerCount;

  return (
    <div className="space-y-5">
      {/* ヘッダー */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#161b22] px-3 py-3 sm:px-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-200">
            稼働・コンディション分析（{meta.label}）
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            対局ペース・着順内訳・時間帯・セッション継続傾向・連続対局数ごとのパフォーマンスを分析します（時刻はすべて JST）
          </p>
        </div>
        <div className="inline-flex shrink-0 rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
          {(
            [
              { id: 'day', label: '日次' },
              { id: 'week', label: '週次' },
              { id: 'month', label: '月次' },
            ] as const
          ).map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setGranularity(g.id)}
              className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition ${
                granularity === g.id
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          エラー: {error}
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-xl border border-slate-800 bg-[#161b22] p-12 text-center text-sm text-slate-400">
          稼働データを読み込み中...
        </div>
      ) : (data?.points.length ?? 0) === 0 || !summary || summary.totalMatches === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#161b22] p-12 text-center text-sm text-slate-500">
          対象期間のデータがありません
        </div>
      ) : (
        <>
          {/* 稼働サマリー KPI */}
          <section className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
              <div className="whitespace-nowrap text-[11px] font-medium text-slate-400">
                総対局数 / 稼働日数
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <span className="whitespace-nowrap text-lg font-bold text-slate-100 tabular-nums sm:text-xl">
                  {formatInteger(summary.totalMatches)}戦
                </span>
                <span className="whitespace-nowrap text-xs text-slate-400 tabular-nums">
                  ({formatInteger(summary.activeDays)}日)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
              <div className="whitespace-nowrap text-[11px] font-medium text-slate-400">
                稼働日あたり平均
              </div>
              <div className="mt-1 whitespace-nowrap text-lg font-bold text-sky-300 tabular-nums sm:text-xl">
                {formatDecimal(summary.avgMatchesPerActiveDay, 1)}
                <span className="ml-1 text-xs font-normal text-slate-400">戦 / 日</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
              <div className="whitespace-nowrap text-[11px] font-medium text-slate-400">
                1日最多対局
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                <span className="whitespace-nowrap text-lg font-bold text-emerald-300 tabular-nums sm:text-xl">
                  {formatInteger(summary.maxMatchesInDay)}戦
                </span>
                {summary.maxMatchesDate && (
                  <span className="whitespace-nowrap text-[11px] text-slate-400 tabular-nums sm:text-xs">
                    ({summary.maxMatchesDate})
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-4">
              <div className="whitespace-nowrap text-[11px] font-medium text-slate-400">
                最長連続稼働
              </div>
              <div className="mt-1 whitespace-nowrap text-lg font-bold text-amber-300 tabular-nums sm:text-xl">
                {formatInteger(summary.longestStreakDays)}
                <span className="ml-1 text-xs font-normal text-slate-400">日連続</span>
              </div>
            </div>
          </section>

          {/* 対局数（着順積み上げ）＆ 平均順位 / 収支pt */}
          <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-300">
                  対局数（着順内訳）&amp; {overlayMetric === 'avgRank' ? '平均順位' : '収支pt'}
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  積み上げ棒グラフで各期間の対局数と着順内訳を表示します
                </p>
              </div>
              <div className="inline-flex rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
                {(
                  [
                    { id: 'avgRank', label: '平均順位' },
                    { id: 'pt', label: '収支pt' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setOverlayMetric(m.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      overlayMetric === m.id
                        ? 'bg-slate-800 text-slate-100 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <EChart option={volumeOption} height={300} />
          </section>

          {/* 時間帯別パフォーマンス（4区分サマリー + 0〜23時） */}
          <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
            <div className="mb-3">
              <h3 className="text-xs font-semibold text-slate-300">
                時間帯別パフォーマンス（JST 0時〜23時）
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                対局開始時刻ごとの対局数と平均順位。サンプルが少ない時間帯（5戦未満）は点を小さく表示します
              </p>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {timeSlots.map((slot) => {
                const isBest = slotHighlights.bestKey === slot.key;
                const isWorst = slotHighlights.worstKey === slot.key;
                const avgRankColor =
                  slot.avgRank === null
                    ? 'text-slate-500'
                    : slot.avgRank < meta.baseAvgRank
                      ? 'text-emerald-300'
                      : slot.avgRank > meta.baseAvgRank
                        ? 'text-rose-300'
                        : 'text-slate-200';
                const ptColor =
                  slot.totalGradingScore > 0
                    ? 'text-emerald-400'
                    : slot.totalGradingScore < 0
                      ? 'text-rose-400'
                      : 'text-slate-400';

                return (
                  <div
                    key={slot.key}
                    className={`rounded-lg border bg-slate-900/60 p-2.5 sm:p-3 ${
                      isBest
                        ? 'border-emerald-500/40'
                        : isWorst
                          ? 'border-rose-500/40'
                          : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-xs font-medium text-slate-300">
                        {slot.label}
                      </span>
                      {isBest && (
                        <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          好調
                        </span>
                      )}
                      {isWorst && (
                        <span className="shrink-0 whitespace-nowrap rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                          注意
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-1">
                      <span className={`whitespace-nowrap text-lg font-bold tabular-nums ${avgRankColor}`}>
                        {slot.avgRank !== null ? formatDecimal(slot.avgRank, 2) : '—'}
                      </span>
                      <span className="whitespace-nowrap text-xs text-slate-400 tabular-nums">
                        {slot.matchCount}戦
                      </span>
                    </div>
                    <div className="mt-1 flex flex-col gap-0.5 text-[11px] text-slate-400 tabular-nums sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-1.5">
                      <span className="whitespace-nowrap">1着 {formatPercent(slot.topRate, 0)}</span>
                      <span className="hidden text-slate-600 sm:inline">/</span>
                      <span className="whitespace-nowrap">
                        ラス回避 {formatPercent(slot.lastAvoidRate, 0)}
                      </span>
                    </div>
                    <div className={`mt-0.5 whitespace-nowrap text-[11px] font-medium tabular-nums ${ptColor}`}>
                      {slot.matchCount > 0 ? `${formatSignedInteger(slot.totalGradingScore)} pt` : '—'}
                    </div>
                  </div>
                );
              })}
            </div>

            <EChart option={hourOption} height={260} />
          </section>

          {/* セッション・メンタル分析 & 連続対局数別パフォーマンス */}
          <section className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* 左: セッション・メンタル分析（前戦着順別の継続率＆次戦成績 + 累計収支別） */}
            <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#161b22] p-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-300">
                    セッション・メンタル分析
                    <span className="hidden sm:inline">（止めグセ ＆ 続行時成績）</span>
                  </h3>
                  <span className="whitespace-nowrap rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700 tabular-nums">
                    セッション判定: {data?.activity.sessionGapMinutes ?? 60}分以内
                  </span>
                </div>
                <p className="mb-3 mt-0.5 text-[11px] text-slate-500">
                  前戦の着順ごとの続行率と、続行した次戦のラス率・平均順位・収支を表示します
                </p>

                {/* 前戦着順別テーブル */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                        <th className="whitespace-nowrap py-1.5 pr-2 font-medium">前戦</th>
                        <th className="whitespace-nowrap px-2 py-1.5 font-medium">継続率</th>
                        <th className="whitespace-nowrap px-2 py-1.5 text-right font-medium">
                          ラス率
                        </th>
                        <th className="whitespace-nowrap px-2 py-1.5 text-right font-medium">
                          次戦平均
                        </th>
                        <th className="whitespace-nowrap py-1.5 pl-2 text-right font-medium">
                          合計pt
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 tabular-nums">
                      {(sessionMental?.byPrevRank ?? []).map((row) => {
                        const continuePct =
                          row.continueRate !== null ? Math.round(row.continueRate * 100) : 0;
                        const avgRankColor =
                          row.avgRank === null
                            ? 'text-slate-500'
                            : row.avgRank < meta.baseAvgRank
                              ? 'text-emerald-300'
                              : row.avgRank > meta.baseAvgRank
                                ? 'text-rose-300'
                                : 'text-slate-200';
                        const lastRateColor =
                          row.lastRate === null
                            ? 'text-slate-500'
                            : row.lastRate < baseLastRate
                              ? 'text-emerald-300'
                              : row.lastRate > baseLastRate
                                ? 'text-rose-300'
                                : 'text-slate-200';
                        const ptColor =
                          row.totalGradingScore > 0
                            ? 'text-emerald-400'
                            : row.totalGradingScore < 0
                              ? 'text-rose-400'
                              : 'text-slate-400';

                        return (
                          <tr key={row.key}>
                            <td className="whitespace-nowrap py-2 pr-2">
                              <span
                                className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${getRankBadgeClass(row.prevRank, meta.playerCount)}`}
                              >
                                {row.label}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-2 py-2">
                              <div className="flex items-center gap-1.5 sm:gap-2">
                                <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-slate-800 sm:block">
                                  <div
                                    className="h-full rounded-full bg-sky-400/80"
                                    style={{ width: `${continuePct}%` }}
                                  />
                                </div>
                                <span className="text-[11px] text-slate-200">
                                  {formatPercent(row.continueRate, 1)}
                                </span>
                                <span className="text-[10px] text-slate-500">
                                  ({row.continuedCount}/{row.totalOccurrences})
                                </span>
                              </div>
                            </td>
                            <td
                              className={`whitespace-nowrap px-2 py-2 text-right font-semibold ${lastRateColor}`}
                            >
                              {formatPercent(row.lastRate, 1)}
                            </td>
                            <td className={`whitespace-nowrap px-2 py-2 text-right ${avgRankColor}`}>
                              {row.avgRank !== null ? formatDecimal(row.avgRank, 2) : '—'}
                            </td>
                            <td
                              className={`whitespace-nowrap py-2 pl-2 text-right font-medium ${ptColor}`}
                            >
                              {row.matchCount > 0
                                ? `${formatSignedInteger(row.totalGradingScore)}`
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* セッション累計収支別（勝ち越し中 vs 負け越し中） */}
              <div className="mt-4 border-t border-slate-800 pt-3">
                <div className="mb-2 text-[11px] font-medium text-slate-400">
                  セッション累計収支別の続行成績（直前までのセッション合計pt）
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {(sessionMental?.bySessionBalance ?? []).map((bal) => {
                    const isPlus = bal.key === 'plus';
                    const lastRateColor =
                      bal.lastRate === null
                        ? 'text-slate-500'
                        : bal.lastRate < baseLastRate
                          ? 'text-emerald-300'
                          : bal.lastRate > baseLastRate
                            ? 'text-rose-300'
                            : 'text-slate-200';
                    const ptColor =
                      bal.totalGradingScore > 0
                        ? 'text-emerald-400'
                        : bal.totalGradingScore < 0
                          ? 'text-rose-400'
                          : 'text-slate-400';

                    return (
                      <div
                        key={bal.key}
                        className={`rounded-lg border bg-slate-900/60 p-2.5 sm:p-3 ${
                          isPlus ? 'border-emerald-500/25' : 'border-rose-500/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`truncate text-[11px] font-semibold ${
                              isPlus ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {bal.label}
                          </span>
                          <span className="shrink-0 whitespace-nowrap text-[11px] text-slate-400 tabular-nums">
                            {bal.matchCount}戦
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                          <div className="flex items-baseline gap-1 whitespace-nowrap">
                            <span className="text-[10px] text-slate-400">ラス率</span>
                            <span className={`text-base font-bold tabular-nums sm:text-lg ${lastRateColor}`}>
                              {formatPercent(bal.lastRate, 1)}
                            </span>
                          </div>
                          <span className={`whitespace-nowrap text-[11px] font-medium tabular-nums ${ptColor}`}>
                            {bal.matchCount > 0
                              ? `${formatSignedInteger(bal.totalGradingScore)} pt`
                              : '—'}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-col gap-0.5 text-[11px] text-slate-400 tabular-nums sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-1.5">
                          <span className="whitespace-nowrap">
                            平均順位 {bal.avgRank !== null ? formatDecimal(bal.avgRank, 2) : '—'}
                          </span>
                          <span className="hidden text-slate-600 sm:inline">/</span>
                          <span className="whitespace-nowrap">
                            トップ率 {formatPercent(bal.topRate, 1)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 右: 連続対局数別パフォーマンス（ラス率 / 平均順位 切替付き） */}
            <div className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="whitespace-nowrap text-xs font-semibold text-slate-300">
                    連続対局数別パフォーマンス
                  </h3>
                  <span
                    className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                      data?.activity.sessionGapMode === 'auto'
                        ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'bg-slate-800 text-slate-300 ring-1 ring-slate-700'
                    }`}
                  >
                    {data?.activity.sessionGapMode === 'auto' ? '自動閾値' : '既定閾値'}:{' '}
                    {data?.activity.sessionGapMinutes ?? 60}分以内
                  </span>
                </div>
                <div className="inline-flex shrink-0 rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
                  {(
                    [
                      { id: 'lastRate', label: 'ラス率' },
                      { id: 'avgRank', label: '平均順位' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setOrderMetric(m.id)}
                      className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                        orderMetric === m.id
                          ? 'bg-slate-800 text-slate-100 shadow-sm'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="mb-2 mt-0.5 text-[11px] text-slate-500">
                選択期間の対局間隔分布（4時間以内の75%点）から決定した{' '}
                {data?.activity.sessionGapMinutes ?? 60} 分以内を連戦として集計（日付跨ぎも継続）
              </p>
              <EChart option={dailyOrderOption} height={280} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
