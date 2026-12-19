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
  formatSignedPercent,
} from '../lib/format.js';
import { scopedStorageKey } from '../lib/filterScope.js';
import { createEnumParser, usePersistedState } from '../lib/storage.js';
import { EChart } from './EChart.js';

const parseGranularity = createEnumParser(['day', 'week', 'month'] as const);
const parseOverlayMetric = createEnumParser(['avgRank', 'pt'] as const);
const parseConditionMetric = createEnumParser([
  'dealInEfficiency',
  'winDealIn',
  'lastRate',
  'avgRank',
] as const);
const parseMentalViewMode = createEnumParser(['content', 'rank'] as const);

type OverlayMetric = 'avgRank' | 'pt';
type ConditionMetric = 'dealInEfficiency' | 'winDealIn' | 'lastRate' | 'avgRank';
type MentalViewMode = 'content' | 'rank';

const CONDITION_METRIC_OPTIONS: readonly { readonly id: ConditionMetric; readonly label: string }[] =
  [
    { id: 'dealInEfficiency', label: '非立直放銃 × 効率' },
    { id: 'winDealIn', label: '和了 × 非立直放銃' },
    { id: 'lastRate', label: 'ラス率' },
    { id: 'avgRank', label: '平均順位' },
  ];

const MIN_SAMPLE_FOR_INSIGHT = 10;
const LOW_SAMPLE_THRESHOLD = 5;
const LOW_ROUND_THRESHOLD = 30;
const RATE_DIFF_DEADBAND = 0.005;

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

function getEfficiencyDeadband(playerCount: number): number {
  return playerCount === 3 ? 60 : 40;
}

function getDeltaTone(
  value: number | null,
  baseline: number | null,
  direction: 1 | -1,
  deadband: number,
): 'good' | 'bad' | 'neutral' {
  if (value === null || baseline === null) return 'neutral';
  const signed = direction * (value - baseline);
  if (signed >= deadband) return 'good';
  if (signed <= -deadband) return 'bad';
  return 'neutral';
}

function getToneTextClass(tone: 'good' | 'bad' | 'neutral'): string {
  if (tone === 'good') return 'text-emerald-300';
  if (tone === 'bad') return 'text-rose-300';
  return 'text-slate-200';
}

function getToneSubTextClass(tone: 'good' | 'bad' | 'neutral'): string {
  if (tone === 'good') return 'text-emerald-400';
  if (tone === 'bad') return 'text-rose-400';
  return 'text-slate-400';
}

function getToneHex(tone: 'good' | 'bad' | 'neutral'): string {
  if (tone === 'good') return '#34d399';
  if (tone === 'bad') return '#fb7185';
  return '#94a3b8';
}

function formatDeltaSpanHtml(
  value: number | null,
  baseline: number | null,
  kind: 'percent' | 'integer',
  direction: 1 | -1 | 0,
  deadband: number,
): string {
  if (value === null || baseline === null) return '';
  const diff = value - baseline;
  const formatted =
    kind === 'percent' ? formatSignedPercent(diff, 1) : formatSignedInteger(diff);
  const color =
    direction === 0
      ? '#94a3b8'
      : getToneHex(getDeltaTone(value, baseline, direction, deadband));
  return ` <span style="color:${color};font-size:11px">(${formatted})</span>`;
}

function isLowSampleBucket(bucket: ActivityBucket, requireRounds: boolean): boolean {
  if (bucket.matchCount < LOW_SAMPLE_THRESHOLD) return true;
  if (requireRounds && bucket.roundCount < LOW_ROUND_THRESHOLD) return true;
  return false;
}

function resolveMilestoneBucketIndex(
  buckets: readonly string[],
  dateJst: string,
  granularity: TrendGranularity,
): number {
  const targetKey = granularity === 'month' ? dateJst.slice(0, 7) : dateJst;
  return buckets.findIndex((b) => b >= targetKey);
}

function buildConditionTooltipHtml(
  b: ActivityBucket,
  overall: ActivityBucket | undefined,
  playerCount: number,
  requireRounds: boolean,
): string {
  if (b.matchCount === 0) {
    return `<div style="font-weight:600;margin-bottom:4px">${b.label}</div><div style="color:#94a3b8">対局なし</div>`;
  }
  const lowNote = isLowSampleBucket(b, requireRounds)
    ? ' <span style="color:#fbbf24;font-size:11px">(サンプル少)</span>'
    : '';
  const ptColor =
    b.totalGradingScore > 0
      ? '#34d399'
      : b.totalGradingScore < 0
        ? '#fb7185'
        : '#cbd5e1';
  const effDeadband = getEfficiencyDeadband(playerCount);
  const roundSummary = b.roundCount > 0 ? ` / ${formatInteger(b.roundCount)}局` : '';

  const lines: string[] = [
    `<div style="font-weight:600;margin-bottom:4px">${b.label}${lowNote}</div>`,
    `<div style="color:#cbd5e1;margin-bottom:4px">対象: <b>${b.matchCount}戦${roundSummary}</b> <span style="color:#94a3b8">(${formatRankBreakdown(b.rankCounts)})</span></div>`,
  ];

  if (b.roundCount > 0) {
    const nonRiichiDelta = formatDeltaSpanHtml(
      b.nonRiichiDealInRate,
      overall?.nonRiichiDealInRate ?? null,
      'percent',
      -1,
      RATE_DIFF_DEADBAND,
    );
    const effDelta = formatDeltaSpanHtml(
      b.netPointEfficiency,
      overall?.netPointEfficiency ?? null,
      'integer',
      1,
      effDeadband,
    );
    const winDelta = formatDeltaSpanHtml(
      b.winRate,
      overall?.winRate ?? null,
      'percent',
      1,
      RATE_DIFF_DEADBAND,
    );
    const dealInScoreDelta = formatDeltaSpanHtml(
      b.avgDealInScore,
      overall?.avgDealInScore ?? null,
      'integer',
      -1,
      playerCount === 3 ? 300 : 200,
    );
    const riichiDelta = formatDeltaSpanHtml(
      b.riichiRate,
      overall?.riichiRate ?? null,
      'percent',
      0,
      0,
    );
    const callDelta = formatDeltaSpanHtml(
      b.callRate,
      overall?.callRate ?? null,
      'percent',
      0,
      0,
    );

    lines.push(
      `<div>非立直放銃率: <b>${formatPercent(b.nonRiichiDealInRate, 1)}</b>${nonRiichiDelta}</div>`,
      `<div>調整打点効率: <b>${formatSignedInteger(b.netPointEfficiency)}</b>${effDelta}</div>`,
      `<div style="color:#94a3b8;font-size:11px;margin-bottom:2px">　打点効率 ${formatSignedInteger(b.avgPointEfficiency)} / 銃点損失 ${formatInteger(b.dealInPointLoss)}</div>`,
      `<div>和了率 / 平均打点: <b>${formatPercent(b.winRate, 1)}</b>${winDelta} / <b>${formatInteger(b.avgWinScore)}</b></div>`,
      `<div>平均放銃点: <b>${formatInteger(b.avgDealInScore)}</b>${dealInScoreDelta}</div>`,
      `<div>立直率 / 副露率: <b>${formatPercent(b.riichiRate, 1)}</b>${riichiDelta} / <b>${formatPercent(b.callRate, 1)}</b>${callDelta}</div>`,
    );
  } else {
    lines.push(
      `<div style="color:#94a3b8;font-size:11px;margin-bottom:2px">試合別詳細スタッツ未取得</div>`,
    );
  }

  lines.push(
    `<div style="border-top:1px solid #30363d;margin-top:5px;padding-top:4px">ラス率 / 平均順位: <b>${formatPercent(b.lastRate, 1)}</b> / <b>${formatDecimal(b.avgRank, 2)}</b></div>`,
    `<div>合計pt: <b style="color:${ptColor}">${formatSignedInteger(b.totalGradingScore)} pt</b></div>`,
  );

  return lines.join('');
}

function buildConditionChartOption(params: {
  readonly buckets: readonly ActivityBucket[];
  readonly overall?: ActivityBucket;
  readonly playerCount: number;
  readonly baseAvgRank: number;
  readonly barColor: string;
  readonly lineColor: string;
  readonly metric: ConditionMetric;
  readonly rotateLabels?: boolean;
  readonly showMatchCountInLabel?: boolean;
}): EChartsCoreOption {
  const {
    buckets,
    overall,
    playerCount,
    baseAvgRank,
    barColor,
    lineColor,
    metric,
    rotateLabels = false,
    showMatchCountInLabel = false,
  } = params;

  const labels = buckets.map((b) =>
    showMatchCountInLabel ? `${b.label}\n(${b.matchCount}戦)` : b.label,
  );
  const requireRounds = metric === 'dealInEfficiency' || metric === 'winDealIn';

  const baseTooltip = {
    trigger: 'axis' as const,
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
      return buildConditionTooltipHtml(b, overall, playerCount, requireRounds);
    },
  };

  const baseXAxis = {
    type: 'category' as const,
    data: labels,
    axisLine: { lineStyle: { color: '#334155' } },
    axisLabel: {
      color: '#94a3b8',
      fontSize: 11,
      interval: 0,
      rotate: rotateLabels ? 30 : 0,
      lineHeight: 15,
    },
  };

  if (metric === 'dealInEfficiency') {
    const overallNonRiichi = overall?.nonRiichiDealInRate ?? null;
    const overallEfficiency = overall?.netPointEfficiency ?? null;
    const effDeadband = getEfficiencyDeadband(playerCount);

    const efficiencyBars = buckets.map((b) => {
      if (b.netPointEfficiency === null) return null;
      const low = isLowSampleBucket(b, true);
      const tone = getDeltaTone(b.netPointEfficiency, overallEfficiency, 1, effDeadband);
      const color =
        tone === 'good'
          ? low
            ? 'rgba(16, 185, 129, 0.24)'
            : 'rgba(16, 185, 129, 0.48)'
          : tone === 'bad'
            ? low
              ? 'rgba(244, 63, 94, 0.24)'
              : 'rgba(244, 63, 94, 0.48)'
            : low
              ? 'rgba(148, 163, 184, 0.2)'
              : 'rgba(148, 163, 184, 0.36)';
      return {
        value: Math.round(b.netPointEfficiency),
        itemStyle: {
          color,
          borderRadius: b.netPointEfficiency >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
        },
      };
    });

    const nonRiichiLine = buckets.map((b) => {
      if (b.nonRiichiDealInRate === null) return null;
      const low = isLowSampleBucket(b, true);
      return {
        value: Number((b.nonRiichiDealInRate * 100).toFixed(2)),
        symbolSize: low ? 5 : 8,
        itemStyle: {
          color: '#fb7185',
          opacity: low ? 0.5 : 1,
        },
      };
    });

    const nonRiichiMarkLine =
      overallNonRiichi !== null
        ? {
            symbol: ['none', 'none'],
            data: [
              {
                yAxis: Number((overallNonRiichi * 100).toFixed(2)),
                lineStyle: { color: '#fb7185', type: 'dashed' as const, opacity: 0.65 },
                label: {
                  formatter: `平均 ${(overallNonRiichi * 100).toFixed(1)}%`,
                  color: '#fda4af',
                  fontSize: 10,
                },
              },
            ],
          }
        : undefined;

    return {
      backgroundColor: 'transparent',
      tooltip: baseTooltip,
      legend: {
        top: 0,
        right: 12,
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      grid: {
        left: 50,
        right: 54,
        top: 42,
        bottom: rotateLabels ? 38 : showMatchCountInLabel ? 42 : 30,
      },
      xAxis: baseXAxis,
      yAxis: [
        {
          type: 'value',
          name: '非立直放銃率',
          nameGap: 14,
          nameTextStyle: { color: '#fda4af', fontSize: 11 },
          min: 0,
          axisLabel: { color: '#94a3b8', fontSize: 11, formatter: '{value}%' },
          splitLine: { lineStyle: { color: '#1e293b' } },
        },
        {
          type: 'value',
          name: '調整打点効率',
          nameGap: 14,
          nameTextStyle: { color: '#94a3b8', fontSize: 11 },
          axisLabel: {
            color: '#94a3b8',
            fontSize: 11,
            formatter: (v: number) => (v > 0 ? `+${v}` : String(v)),
          },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: '調整打点効率',
          type: 'bar',
          yAxisIndex: 1,
          data: efficiencyBars,
          barMaxWidth: 26,
        },
        {
          name: '非立直放銃率',
          type: 'line',
          yAxisIndex: 0,
          data: nonRiichiLine,
          smooth: false,
          connectNulls: false,
          z: 5,
          lineStyle: { width: 2.2, color: '#fb7185' },
          itemStyle: { color: '#fb7185' },
          markLine: nonRiichiMarkLine,
        },
      ],
    };
  }

  if (metric === 'winDealIn') {
    const overallWin = overall?.winRate ?? null;
    const overallNonRiichi = overall?.nonRiichiDealInRate ?? null;

    const winLine = buckets.map((b) => {
      if (b.winRate === null) return null;
      const low = isLowSampleBucket(b, true);
      return {
        value: Number((b.winRate * 100).toFixed(2)),
        symbolSize: low ? 5 : 8,
        itemStyle: { color: '#34d399', opacity: low ? 0.5 : 1 },
      };
    });

    const nonRiichiLine = buckets.map((b) => {
      if (b.nonRiichiDealInRate === null) return null;
      const low = isLowSampleBucket(b, true);
      return {
        value: Number((b.nonRiichiDealInRate * 100).toFixed(2)),
        symbolSize: low ? 5 : 8,
        itemStyle: { color: '#fb7185', opacity: low ? 0.5 : 1 },
      };
    });

    return {
      backgroundColor: 'transparent',
      tooltip: baseTooltip,
      legend: {
        top: 0,
        right: 12,
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      grid: {
        left: 48,
        right: 46,
        top: 42,
        bottom: rotateLabels ? 38 : showMatchCountInLabel ? 42 : 30,
      },
      xAxis: baseXAxis,
      yAxis: [
        {
          type: 'value',
          name: '率 (%)',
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
          name: '和了率',
          type: 'line',
          yAxisIndex: 0,
          data: winLine,
          smooth: false,
          connectNulls: false,
          z: 5,
          lineStyle: { width: 2.2, color: '#34d399' },
          itemStyle: { color: '#34d399' },
          markLine:
            overallWin !== null
              ? {
                  symbol: ['none', 'none'],
                  data: [
                    {
                      yAxis: Number((overallWin * 100).toFixed(2)),
                      lineStyle: { color: '#34d399', type: 'dashed' as const, opacity: 0.55 },
                      label: {
                        formatter: `和了 ${(overallWin * 100).toFixed(1)}%`,
                        color: '#6ee7b7',
                        fontSize: 10,
                      },
                    },
                  ],
                }
              : undefined,
        },
        {
          name: '非立直放銃率',
          type: 'line',
          yAxisIndex: 0,
          data: nonRiichiLine,
          smooth: false,
          connectNulls: false,
          z: 6,
          lineStyle: { width: 2.2, color: '#fb7185' },
          itemStyle: { color: '#fb7185' },
          markLine:
            overallNonRiichi !== null
              ? {
                  symbol: ['none', 'none'],
                  data: [
                    {
                      yAxis: Number((overallNonRiichi * 100).toFixed(2)),
                      lineStyle: { color: '#fb7185', type: 'dashed' as const, opacity: 0.6 },
                      label: {
                        formatter: `放銃 ${(overallNonRiichi * 100).toFixed(1)}%`,
                        color: '#fda4af',
                        fontSize: 10,
                      },
                    },
                  ],
                }
              : undefined,
        },
      ],
    };
  }

  // 結果系: avgRank / lastRate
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
    const low = isLowSampleBucket(b, false);
    return {
      value: Number(rawVal.toFixed(isAvgRank ? 3 : 2)),
      symbolSize: low ? 5 : 8,
      itemStyle: {
        color: activeLineColor,
        opacity: low ? 0.5 : 1,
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
    tooltip: baseTooltip,
    legend: {
      top: 0,
      right: 12,
      textStyle: { color: '#94a3b8', fontSize: 11 },
    },
    grid: {
      left: 48,
      right: 46,
      top: 42,
      bottom: rotateLabels ? 38 : showMatchCountInLabel ? 42 : 30,
    },
    xAxis: baseXAxis,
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

function MetricSwitch<T extends string>({
  options,
  value,
  onChange,
}: {
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly value: T;
  readonly onChange: (next: T) => void;
}) {
  return (
    <div className="inline-flex shrink-0 flex-wrap rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
            value === opt.id
              ? 'bg-slate-800 text-slate-100 shadow-sm'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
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
  const [hourMetric, setHourMetric] = usePersistedState<ConditionMetric>(
    scopedStorageKey('trends.hourMetric.v1', storageScopeKey),
    'dealInEfficiency',
    parseConditionMetric,
    { fallbackKey: 'trends.hourMetric.v1' },
  );
  const [orderMetric, setOrderMetric] = usePersistedState<ConditionMetric>(
    scopedStorageKey('trends.orderMetric.v3', storageScopeKey),
    'dealInEfficiency',
    parseConditionMetric,
    { fallbackKey: 'trends.orderMetric.v3' },
  );
  const [mentalViewMode, setMentalViewMode] = usePersistedState<MentalViewMode>(
    scopedStorageKey('trends.mentalViewMode.v1', storageScopeKey),
    'content',
    parseMentalViewMode,
    { fallbackKey: 'trends.mentalViewMode.v1' },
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
  const overall = data?.activity.overall;
  const effDeadband = getEfficiencyDeadband(meta.playerCount);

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
      overall: activity?.overall,
      playerCount: meta.playerCount,
      baseAvgRank: meta.baseAvgRank,
      barColor: 'rgba(56, 189, 248, 0.34)',
      lineColor: '#38bdf8',
      metric: hourMetric,
      rotateLabels: true,
    });

    const dailyOrderOpt = buildConditionChartOption({
      buckets: activity?.byDailyGameOrder ?? [],
      overall: activity?.overall,
      playerCount: meta.playerCount,
      baseAvgRank: meta.baseAvgRank,
      barColor: 'rgba(167, 139, 250, 0.34)',
      lineColor: '#a78bfa',
      metric: orderMetric,
      showMatchCountInLabel: true,
    });

    // 時間帯ブロック（深夜/朝/昼/夜）の好調・注意ハイライト判定（10戦以上の区分が2つ以上ある場合）
    const isContentHourMode = hourMetric === 'dealInEfficiency' || hourMetric === 'winDealIn';
    const overallEff = activity?.overall.netPointEfficiency ?? null;
    let bestKey: string | null = null;
    let worstKey: string | null = null;

    if (isContentHourMode && overallEff !== null) {
      const eligible = (activity?.byTimeSlot ?? []).filter(
        (s) =>
          s.matchCount >= MIN_SAMPLE_FOR_INSIGHT &&
          s.roundCount >= LOW_ROUND_THRESHOLD &&
          s.netPointEfficiency !== null,
      );
      if (eligible.length >= 2) {
        const sorted = [...eligible].sort(
          (a, b) => (b.netPointEfficiency ?? -Infinity) - (a.netPointEfficiency ?? -Infinity),
        );
        const best = sorted[0];
        const worst = sorted[sorted.length - 1];
        if (best && (best.netPointEfficiency ?? -Infinity) > overallEff) {
          bestKey = best.key;
        }
        if (
          worst &&
          worst.key !== bestKey &&
          (worst.netPointEfficiency ?? Infinity) < overallEff
        ) {
          worstKey = worst.key;
        }
      }
    } else {
      const eligibleSlots = (activity?.byTimeSlot ?? []).filter(
        (s) => s.matchCount >= MIN_SAMPLE_FOR_INSIGHT && s.avgRank !== null,
      );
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
    }

    return {
      volumeOption: volumeOpt,
      hourOption: hourOpt,
      dailyOrderOption: dailyOrderOpt,
      slotHighlights: { bestKey, worstKey },
    };
  }, [
    data,
    milestones,
    granularity,
    overlayMetric,
    hourMetric,
    orderMetric,
    meta.playerCount,
    meta.baseAvgRank,
  ]);

  const summary = data?.activity.summary;
  const timeSlots = data?.activity.byTimeSlot ?? [];
  const sessionMental = data?.activity.sessionMental;
  const baseLastRate = 1 / meta.playerCount;
  const hasDetailedStats = (overall?.roundCount ?? 0) > 0;
  const isHourContentMode = hourMetric === 'dealInEfficiency' || hourMetric === 'winDealIn';

  const baselineSummaryText = hasDetailedStats
    ? `期間平均: 非立直放銃 ${formatPercent(overall?.nonRiichiDealInRate, 1)} / 調整打点効率 ${formatSignedInteger(overall?.netPointEfficiency)} / 和了 ${formatPercent(overall?.winRate, 1)}`
    : '試合別詳細スタッツ未取得（同期・再取得で非立直放銃率や調整打点効率が表示されます）';

  return (
    <div className="space-y-5">
      {/* ヘッダー */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#161b22] px-3 py-3 sm:px-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-200">
            稼働・コンディション分析（{meta.label}）
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            時間帯・セッション継続・連続対局数ごとの非立直放銃率・調整打点効率・打ち方の変化を分析します（時刻はすべて JST）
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
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-300">
                  時間帯別パフォーマンス（JST 0時〜23時）
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {baselineSummaryText}（サンプル少は薄く表示・ホバーで立直/副露率や差分を確認）
                </p>
              </div>
              <MetricSwitch
                options={CONDITION_METRIC_OPTIONS}
                value={hourMetric}
                onChange={setHourMetric}
              />
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {timeSlots.map((slot) => {
                const isBest = slotHighlights.bestKey === slot.key;
                const isWorst = slotHighlights.worstKey === slot.key;
                const nonRiichiTone = getDeltaTone(
                  slot.nonRiichiDealInRate,
                  overall?.nonRiichiDealInRate ?? null,
                  -1,
                  RATE_DIFF_DEADBAND,
                );
                const effTone = getDeltaTone(
                  slot.netPointEfficiency,
                  overall?.netPointEfficiency ?? null,
                  1,
                  effDeadband,
                );
                const nonRiichiDiff =
                  slot.nonRiichiDealInRate !== null && overall?.nonRiichiDealInRate != null
                    ? slot.nonRiichiDealInRate - overall.nonRiichiDealInRate
                    : null;
                const effDiff =
                  slot.netPointEfficiency !== null && overall?.netPointEfficiency != null
                    ? slot.netPointEfficiency - overall.netPointEfficiency
                    : null;
                const avgRankColor =
                  slot.avgRank === null
                    ? 'text-slate-500'
                    : slot.avgRank < meta.baseAvgRank
                      ? 'text-emerald-300'
                      : slot.avgRank > meta.baseAvgRank
                        ? 'text-rose-300'
                        : 'text-slate-200';
                const lastRateColor =
                  slot.lastRate === null
                    ? 'text-slate-500'
                    : slot.lastRate < baseLastRate
                      ? 'text-emerald-300'
                      : slot.lastRate > baseLastRate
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
                      <div className="flex shrink-0 items-center gap-1">
                        {isBest && (
                          <span className="whitespace-nowrap rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            好調
                          </span>
                        )}
                        {isWorst && (
                          <span className="whitespace-nowrap rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                            注意
                          </span>
                        )}
                      </div>
                    </div>

                    {isHourContentMode ? (
                      <>
                        <div className="mt-1.5 grid grid-cols-2 gap-2 tabular-nums">
                          <div>
                            <div className="text-[10px] text-slate-500">非立直放銃</div>
                            <div
                              className={`whitespace-nowrap text-base font-bold sm:text-lg ${
                                slot.nonRiichiDealInRate === null
                                  ? 'text-slate-500'
                                  : getToneTextClass(nonRiichiTone)
                              }`}
                            >
                              {formatPercent(slot.nonRiichiDealInRate, 1)}
                            </div>
                            <div
                              className={`whitespace-nowrap text-[10px] ${getToneSubTextClass(nonRiichiTone)}`}
                            >
                              {nonRiichiDiff !== null
                                ? formatSignedPercent(nonRiichiDiff, 1)
                                : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">調整打点効率</div>
                            <div
                              className={`whitespace-nowrap text-base font-bold sm:text-lg ${
                                slot.netPointEfficiency === null
                                  ? 'text-slate-500'
                                  : getToneTextClass(effTone)
                              }`}
                            >
                              {formatSignedInteger(slot.netPointEfficiency)}
                            </div>
                            <div
                              className={`whitespace-nowrap text-[10px] ${getToneSubTextClass(effTone)}`}
                            >
                              {effDiff !== null ? formatSignedInteger(effDiff) : '—'}
                            </div>
                          </div>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-slate-800/80 pt-1.5 text-[10px] text-slate-400 tabular-nums">
                          <span>和了 {formatPercent(slot.winRate, 1)}</span>
                          <span>副露 {formatPercent(slot.callRate, 1)}</span>
                          <span>立直 {formatPercent(slot.riichiRate, 1)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400 tabular-nums">
                          <span>
                            {slot.matchCount}戦
                            {slot.roundCount > 0 ? ` (${formatInteger(slot.roundCount)}局)` : ''}
                          </span>
                          <span className={`font-medium ${ptColor}`}>
                            {slot.matchCount > 0
                              ? `平均${formatDecimal(slot.avgRank, 2)} / ${formatSignedInteger(slot.totalGradingScore)}pt`
                              : '—'}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="mt-1.5 flex items-baseline justify-between gap-1">
                          {hourMetric === 'lastRate' ? (
                            <span
                              className={`whitespace-nowrap text-lg font-bold tabular-nums ${lastRateColor}`}
                            >
                              {formatPercent(slot.lastRate, 1)}
                            </span>
                          ) : (
                            <span
                              className={`whitespace-nowrap text-lg font-bold tabular-nums ${avgRankColor}`}
                            >
                              {slot.avgRank !== null ? formatDecimal(slot.avgRank, 2) : '—'}
                            </span>
                          )}
                          <span className="whitespace-nowrap text-xs text-slate-400 tabular-nums">
                            {slot.matchCount}戦
                          </span>
                        </div>
                        <div className="mt-1 flex flex-col gap-0.5 text-[11px] text-slate-400 tabular-nums sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-1.5">
                          <span className="whitespace-nowrap">
                            非立直放銃 {formatPercent(slot.nonRiichiDealInRate, 1)}
                          </span>
                          <span className="hidden text-slate-600 sm:inline">/</span>
                          <span className="whitespace-nowrap">
                            効率 {formatSignedInteger(slot.netPointEfficiency)}
                          </span>
                        </div>
                        <div
                          className={`mt-0.5 whitespace-nowrap text-[11px] font-medium tabular-nums ${ptColor}`}
                        >
                          {slot.matchCount > 0
                            ? `${formatSignedInteger(slot.totalGradingScore)} pt`
                            : '—'}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <EChart option={hourOption} height={275} />
          </section>

          {/* セッション・メンタル分析 & 連続対局数別パフォーマンス */}
          <section className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* 左: セッション・メンタル分析（前戦着順別の継続率＆次戦成績 + 累計収支別） */}
            <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#161b22] p-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xs font-semibold text-slate-300">
                      セッション・メンタル分析
                      <span className="hidden sm:inline">（止めグセ ＆ 続行時内容）</span>
                    </h3>
                    <span className="whitespace-nowrap rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700 tabular-nums">
                      {data?.activity.sessionGapMinutes ?? 60}分以内
                    </span>
                  </div>
                  <MetricSwitch
                    options={[
                      { id: 'content', label: '内容（放銃・効率）' },
                      { id: 'rank', label: '着順・pt' },
                    ]}
                    value={mentalViewMode}
                    onChange={setMentalViewMode}
                  />
                </div>
                <p className="mb-3 mt-0.5 text-[11px] text-slate-500">
                  {mentalViewMode === 'content'
                    ? '前戦の着順ごとの継続率と、続行した次戦の非立直放銃率・調整打点効率・和了/副露率を表示します（下段は期間平均比）'
                    : '前戦の着順ごとの継続率と、続行した次戦のラス率・平均順位・収支を表示します'}
                </p>

                {/* 前戦着順別テーブル */}
                <div className="overflow-x-auto">
                  {mentalViewMode === 'content' ? (
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                          <th className="whitespace-nowrap py-1.5 pr-2 font-medium">前戦</th>
                          <th className="whitespace-nowrap px-2 py-1.5 font-medium">継続率</th>
                          <th className="whitespace-nowrap px-2 py-1.5 text-right font-medium">
                            非立直放銃
                          </th>
                          <th className="whitespace-nowrap px-2 py-1.5 text-right font-medium">
                            調整効率
                          </th>
                          <th className="whitespace-nowrap px-2 py-1.5 text-right font-medium">
                            和了率
                          </th>
                          <th className="whitespace-nowrap py-1.5 pl-2 text-right font-medium">
                            副露率
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70 tabular-nums">
                        {(sessionMental?.byPrevRank ?? []).map((row) => {
                          const continuePct =
                            row.continueRate !== null ? Math.round(row.continueRate * 100) : 0;
                          const nonRiichiTone = getDeltaTone(
                            row.nonRiichiDealInRate,
                            overall?.nonRiichiDealInRate ?? null,
                            -1,
                            RATE_DIFF_DEADBAND,
                          );
                          const effTone = getDeltaTone(
                            row.netPointEfficiency,
                            overall?.netPointEfficiency ?? null,
                            1,
                            effDeadband,
                          );
                          const winTone = getDeltaTone(
                            row.winRate,
                            overall?.winRate ?? null,
                            1,
                            RATE_DIFF_DEADBAND,
                          );
                          const nonRiichiDiff =
                            row.nonRiichiDealInRate !== null &&
                            overall?.nonRiichiDealInRate != null
                              ? row.nonRiichiDealInRate - overall.nonRiichiDealInRate
                              : null;
                          const effDiff =
                            row.netPointEfficiency !== null && overall?.netPointEfficiency != null
                              ? row.netPointEfficiency - overall.netPointEfficiency
                              : null;
                          const callDiff =
                            row.callRate !== null && overall?.callRate != null
                              ? row.callRate - overall.callRate
                              : null;

                          const rowTitle =
                            row.matchCount > 0
                              ? `${row.label}: ${row.matchCount}戦 (${row.roundCount}局) / 立直率 ${formatPercent(row.riichiRate, 1)} / 平均放銃点 ${formatInteger(row.avgDealInScore)} / ラス率 ${formatPercent(row.lastRate, 1)} / 平均順位 ${formatDecimal(row.avgRank, 2)}`
                              : `${row.label}: 続行データなし`;

                          return (
                            <tr key={row.key} title={rowTitle}>
                              <td className="whitespace-nowrap py-2 pr-2">
                                <span
                                  className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${getRankBadgeClass(row.prevRank, meta.playerCount)}`}
                                >
                                  {row.label}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-2 py-2">
                                <div className="flex items-center gap-1.5">
                                  <div className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-slate-800 sm:block">
                                    <div
                                      className="h-full rounded-full bg-sky-400/80"
                                      style={{ width: `${continuePct}%` }}
                                    />
                                  </div>
                                  <span className="text-[11px] text-slate-200">
                                    {formatPercent(row.continueRate, 0)}
                                  </span>
                                  <span className="text-[10px] text-slate-500">
                                    ({row.continuedCount}/{row.totalOccurrences})
                                  </span>
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-2 py-2 text-right">
                                <div
                                  className={`font-semibold ${
                                    row.nonRiichiDealInRate === null
                                      ? 'text-slate-500'
                                      : getToneTextClass(nonRiichiTone)
                                  }`}
                                >
                                  {formatPercent(row.nonRiichiDealInRate, 1)}
                                </div>
                                {nonRiichiDiff !== null && (
                                  <div
                                    className={`text-[10px] ${getToneSubTextClass(nonRiichiTone)}`}
                                  >
                                    {formatSignedPercent(nonRiichiDiff, 1)}
                                  </div>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-2 py-2 text-right">
                                <div
                                  className={`font-semibold ${
                                    row.netPointEfficiency === null
                                      ? 'text-slate-500'
                                      : getToneTextClass(effTone)
                                  }`}
                                >
                                  {formatSignedInteger(row.netPointEfficiency)}
                                </div>
                                {effDiff !== null && (
                                  <div className={`text-[10px] ${getToneSubTextClass(effTone)}`}>
                                    {formatSignedInteger(effDiff)}
                                  </div>
                                )}
                              </td>
                              <td
                                className={`whitespace-nowrap px-2 py-2 text-right ${
                                  row.winRate === null
                                    ? 'text-slate-500'
                                    : getToneTextClass(winTone)
                                }`}
                              >
                                {formatPercent(row.winRate, 1)}
                              </td>
                              <td className="whitespace-nowrap py-2 pl-2 text-right text-slate-300">
                                <div>{formatPercent(row.callRate, 1)}</div>
                                {callDiff !== null && (
                                  <div className="text-[10px] text-slate-500">
                                    {formatSignedPercent(callDiff, 1)}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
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
                              <td
                                className={`whitespace-nowrap px-2 py-2 text-right ${avgRankColor}`}
                              >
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
                  )}
                </div>
              </div>

              {/* セッション累計収支別（勝ち越し中 vs 負け越し中） */}
              <div className="mt-4 border-t border-slate-800 pt-3">
                <div className="mb-2 text-[11px] font-medium text-slate-400">
                  セッション累計収支別の続行内容（直前までのセッション合計pt）
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {(sessionMental?.bySessionBalance ?? []).map((bal) => {
                    const isPlus = bal.key === 'plus';
                    const nonRiichiTone = getDeltaTone(
                      bal.nonRiichiDealInRate,
                      overall?.nonRiichiDealInRate ?? null,
                      -1,
                      RATE_DIFF_DEADBAND,
                    );
                    const effTone = getDeltaTone(
                      bal.netPointEfficiency,
                      overall?.netPointEfficiency ?? null,
                      1,
                      effDeadband,
                    );
                    const nonRiichiDiff =
                      bal.nonRiichiDealInRate !== null && overall?.nonRiichiDealInRate != null
                        ? bal.nonRiichiDealInRate - overall.nonRiichiDealInRate
                        : null;
                    const effDiff =
                      bal.netPointEfficiency !== null && overall?.netPointEfficiency != null
                        ? bal.netPointEfficiency - overall.netPointEfficiency
                        : null;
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

                        {mentalViewMode === 'content' ? (
                          <>
                            <div className="mt-1.5 grid grid-cols-2 gap-1.5 tabular-nums">
                              <div>
                                <div className="text-[10px] text-slate-500">非立直放銃</div>
                                <div
                                  className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                    bal.nonRiichiDealInRate === null
                                      ? 'text-slate-500'
                                      : getToneTextClass(nonRiichiTone)
                                  }`}
                                >
                                  {formatPercent(bal.nonRiichiDealInRate, 1)}
                                </div>
                                <div
                                  className={`text-[10px] ${getToneSubTextClass(nonRiichiTone)}`}
                                >
                                  {nonRiichiDiff !== null
                                    ? formatSignedPercent(nonRiichiDiff, 1)
                                    : '—'}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500">調整効率</div>
                                <div
                                  className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                    bal.netPointEfficiency === null
                                      ? 'text-slate-500'
                                      : getToneTextClass(effTone)
                                  }`}
                                >
                                  {formatSignedInteger(bal.netPointEfficiency)}
                                </div>
                                <div className={`text-[10px] ${getToneSubTextClass(effTone)}`}>
                                  {effDiff !== null ? formatSignedInteger(effDiff) : '—'}
                                </div>
                              </div>
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400 tabular-nums">
                              <span>和了 {formatPercent(bal.winRate, 1)}</span>
                              <span>副露 {formatPercent(bal.callRate, 1)}</span>
                              <span>立直 {formatPercent(bal.riichiRate, 1)}</span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500 tabular-nums">
                              <span>ラス率 {formatPercent(bal.lastRate, 1)}</span>
                              <span className={ptColor}>
                                {bal.matchCount > 0
                                  ? `${formatSignedInteger(bal.totalGradingScore)} pt`
                                  : '—'}
                              </span>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-1.5 gap-y-0.5">
                              <div className="flex items-baseline gap-1 whitespace-nowrap">
                                <span className="text-[10px] text-slate-400">ラス率</span>
                                <span
                                  className={`text-base font-bold tabular-nums sm:text-lg ${lastRateColor}`}
                                >
                                  {formatPercent(bal.lastRate, 1)}
                                </span>
                              </div>
                              <span
                                className={`whitespace-nowrap text-[11px] font-medium tabular-nums ${ptColor}`}
                              >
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
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 右: 連続対局数別パフォーマンス（非立直放銃 × 効率 / 和了 × 非立直放銃 / ラス率 / 平均順位） */}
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
                <MetricSwitch
                  options={CONDITION_METRIC_OPTIONS}
                  value={orderMetric}
                  onChange={setOrderMetric}
                />
              </div>
              <p className="mb-2 mt-0.5 text-[11px] text-slate-500">
                前局終了から {data?.activity.sessionGapMinutes ?? 60} 分以内を連戦として集計（日付跨ぎも継続）。{baselineSummaryText}
              </p>
              <EChart option={dailyOrderOption} height={310} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
