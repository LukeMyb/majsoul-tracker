import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import {
  evaluateAvgRankSignificance,
  evaluateEfficiencySignificance,
  evaluateRateSignificance,
  GAME_TYPE_META,
} from '@majsoul-tracker/shared';
import type {
  ActivityBucket,
  GameType,
  Milestone,
  ModeId,
  SignificanceEvaluation,
  SignificanceLevel,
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
const parseCardViewMode = createEnumParser(['content', 'rank'] as const);

type OverlayMetric = 'avgRank' | 'pt';
type ConditionMetric = 'dealInEfficiency' | 'winDealIn' | 'lastRate' | 'avgRank';
type CardViewMode = 'content' | 'rank';

const CONDITION_METRIC_OPTIONS: readonly { readonly id: ConditionMetric; readonly label: string }[] =
  [
    { id: 'dealInEfficiency', label: '非立直放銃 × 効率' },
    { id: 'winDealIn', label: '和了 × 非立直放銃' },
    { id: 'lastRate', label: 'ラス率' },
    { id: 'avgRank', label: '平均順位' },
  ];

const LOW_SAMPLE_THRESHOLD = 10;
const LOW_ROUND_THRESHOLD = 80;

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

function getSignificanceLabel(level: SignificanceLevel): string {
  switch (level) {
    case 'significant':
      return '有意差あり (p<0.05)';
    case 'trend':
      return 'やや傾向あり';
    case 'noise':
      return '誤差範囲';
    case 'insufficient':
      return 'サンプル少';
  }
}

function getSignificanceShortLabel(level: SignificanceLevel): string {
  switch (level) {
    case 'significant':
      return '有意差あり';
    case 'trend':
      return 'やや傾向';
    case 'noise':
      return '誤差範囲';
    case 'insufficient':
      return 'サンプル少';
  }
}

function getSigTextClass(sig: SignificanceEvaluation | null, isLowSample = false): string {
  if (isLowSample || sig?.level === 'insufficient') return 'text-slate-400';
  if (!sig || sig.tone === 'neutral') return 'text-slate-200';
  if (sig.tone === 'good') {
    return sig.level === 'significant' ? 'text-emerald-300' : 'text-emerald-300/80';
  }
  return sig.level === 'significant' ? 'text-rose-300' : 'text-rose-300/80';
}

function getSigSubTextClass(sig: SignificanceEvaluation | null, isLowSample = false): string {
  if (isLowSample || sig?.level === 'insufficient') return 'text-slate-500';
  if (!sig || sig.tone === 'neutral') return 'text-slate-400';
  if (sig.tone === 'good') {
    return sig.level === 'significant' ? 'text-emerald-400' : 'text-emerald-400/80';
  }
  return sig.level === 'significant' ? 'text-rose-400' : 'text-rose-400/80';
}

function getSigHex(sig: SignificanceEvaluation | null): string {
  if (!sig || sig.tone === 'neutral') return '#94a3b8';
  return sig.tone === 'good' ? '#34d399' : '#fb7185';
}

function formatSigSpanHtml(
  sig: SignificanceEvaluation | null,
  kind: 'percent' | 'integer' | 'decimal2',
): string {
  if (!sig) return '';
  const formatted =
    kind === 'percent'
      ? formatSignedPercent(sig.diff, 1)
      : kind === 'integer'
        ? formatSignedInteger(sig.diff)
        : `${sig.diff > 0 ? '+' : ''}${sig.diff.toFixed(2)}`;
  const color = getSigHex(sig);
  const tagColor =
    sig.level === 'significant'
      ? color
      : sig.level === 'trend'
        ? color
        : sig.level === 'insufficient'
          ? '#fbbf24'
          : '#64748b';
  const tag = getSignificanceShortLabel(sig.level);
  return ` <span style="color:${color};font-size:11px">(${formatted})</span> <span style="color:${tagColor};font-size:10px">[${tag}]</span>`;
}

function formatPlainDeltaSpanHtml(
  value: number | null,
  baseline: number | null,
  kind: 'percent' | 'integer',
): string {
  if (value === null || baseline === null) return '';
  const diff = value - baseline;
  const formatted =
    kind === 'percent' ? formatSignedPercent(diff, 1) : formatSignedInteger(diff);
  return ` <span style="color:#94a3b8;font-size:11px">(${formatted})</span>`;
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
  gameType: GameType,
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
  const roundSummary = b.roundCount > 0 ? ` / ${formatInteger(b.roundCount)}局` : '';

  const lines: string[] = [
    `<div style="font-weight:600;margin-bottom:4px">${b.label}${lowNote}</div>`,
    `<div style="color:#cbd5e1;margin-bottom:4px">対象: <b>${b.matchCount}戦${roundSummary}</b> <span style="color:#94a3b8">(${formatRankBreakdown(b.rankCounts)})</span></div>`,
  ];

  if (b.roundCount > 0) {
    const nonRiichiSig = evaluateRateSignificance({
      actual: b.nonRiichiDealInRate,
      actualN: b.roundCount,
      reference: overall?.nonRiichiDealInRate ?? null,
      referenceN: overall?.roundCount ?? 0,
      mode: 'subset',
      direction: -1,
      minSampleN: LOW_ROUND_THRESHOLD,
      actualMatches: b.matchCount,
      referenceMatches: overall?.matchCount ?? 0,
      minMatches: LOW_SAMPLE_THRESHOLD,
    });
    const effSig = evaluateEfficiencySignificance({
      gameType,
      actual: b.netPointEfficiency,
      actualRounds: b.roundCount,
      reference: overall?.netPointEfficiency ?? null,
      referenceRounds: overall?.roundCount ?? 0,
      mode: 'subset',
      minRounds: LOW_ROUND_THRESHOLD,
      actualMatches: b.matchCount,
      referenceMatches: overall?.matchCount ?? 0,
      minMatches: LOW_SAMPLE_THRESHOLD,
    });
    const winSig = evaluateRateSignificance({
      actual: b.winRate,
      actualN: b.roundCount,
      reference: overall?.winRate ?? null,
      referenceN: overall?.roundCount ?? 0,
      mode: 'subset',
      direction: 1,
      minSampleN: LOW_ROUND_THRESHOLD,
      actualMatches: b.matchCount,
      referenceMatches: overall?.matchCount ?? 0,
      minMatches: LOW_SAMPLE_THRESHOLD,
    });
    const dealInScoreDelta = formatPlainDeltaSpanHtml(
      b.avgDealInScore,
      overall?.avgDealInScore ?? null,
      'integer',
    );
    const riichiDelta = formatPlainDeltaSpanHtml(
      b.riichiRate,
      overall?.riichiRate ?? null,
      'percent',
    );
    const callDelta = formatPlainDeltaSpanHtml(b.callRate, overall?.callRate ?? null, 'percent');

    lines.push(
      `<div>非立直放銃率: <b>${formatPercent(b.nonRiichiDealInRate, 1)}</b>${formatSigSpanHtml(nonRiichiSig, 'percent')}</div>`,
      `<div>調整打点効率: <b>${formatSignedInteger(b.netPointEfficiency)}</b>${formatSigSpanHtml(effSig, 'integer')}</div>`,
      `<div style="color:#94a3b8;font-size:11px;margin-bottom:2px">　打点効率 ${formatSignedInteger(b.avgPointEfficiency)} / 銃点損失 ${formatInteger(b.dealInPointLoss)}</div>`,
      `<div>和了率 / 平均打点: <b>${formatPercent(b.winRate, 1)}</b>${formatSigSpanHtml(winSig, 'percent')} / <b>${formatInteger(b.avgWinScore)}</b></div>`,
      `<div>平均放銃点: <b>${formatInteger(b.avgDealInScore)}</b>${dealInScoreDelta}</div>`,
      `<div>立直率 / 副露率: <b>${formatPercent(b.riichiRate, 1)}</b>${riichiDelta} / <b>${formatPercent(b.callRate, 1)}</b>${callDelta}</div>`,
    );
  } else {
    lines.push(
      `<div style="color:#94a3b8;font-size:11px;margin-bottom:2px">試合別詳細スタッツ未取得</div>`,
    );
  }

  const lastSig = evaluateRateSignificance({
    actual: b.lastRate,
    actualN: b.matchCount,
    reference: overall?.lastRate ?? null,
    referenceN: overall?.matchCount ?? 0,
    mode: 'subset',
    direction: -1,
    minSampleN: LOW_SAMPLE_THRESHOLD,
  });
  const avgRankSig = evaluateAvgRankSignificance({
    gameType,
    actual: b.avgRank,
    actualMatches: b.matchCount,
    reference: overall?.avgRank ?? null,
    referenceMatches: overall?.matchCount ?? 0,
    mode: 'subset',
    minMatches: LOW_SAMPLE_THRESHOLD,
  });

  lines.push(
    `<div style="border-top:1px solid #30363d;margin-top:5px;padding-top:4px">ラス率: <b>${formatPercent(b.lastRate, 1)}</b>${formatSigSpanHtml(lastSig, 'percent')}</div>`,
    `<div>平均順位: <b>${formatDecimal(b.avgRank, 2)}</b>${formatSigSpanHtml(avgRankSig, 'decimal2')}</div>`,
    `<div>合計pt: <b style="color:${ptColor}">${formatSignedInteger(b.totalGradingScore)} pt</b></div>`,
  );

  return lines.join('');
}

function buildConditionChartOption(params: {
  readonly buckets: readonly ActivityBucket[];
  readonly overall?: ActivityBucket;
  readonly gameType: GameType;
  readonly playerCount: number;
  readonly baseAvgRank: number;
  readonly barColor: string;
  readonly lineColor: string;
  readonly metric: ConditionMetric;
  readonly showMatchCountInLabel?: boolean;
}): EChartsCoreOption {
  const {
    buckets,
    overall,
    gameType,
    playerCount,
    baseAvgRank,
    barColor,
    lineColor,
    metric,
    showMatchCountInLabel = false,
  } = params;

  const requireRounds = metric === 'dealInEfficiency' || metric === 'winDealIn';
  const labels = buckets.map((b) => {
    if (!showMatchCountInLabel) return b.label;
    const lowSuffix = b.matchCount > 0 && isLowSampleBucket(b, requireRounds) ? '・少' : '';
    return `${b.label}\n(${b.matchCount}戦${lowSuffix})`;
  });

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
      return buildConditionTooltipHtml(b, overall, gameType, requireRounds);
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
      lineHeight: 15,
    },
  };

  const sharedLegend = {
    top: 2,
    left: 'center' as const,
    textStyle: { color: '#94a3b8', fontSize: 11 },
  };

  const sharedGrid = {
    left: 52,
    right: 56,
    top: 56,
    bottom: showMatchCountInLabel ? 44 : 30,
  };

  if (metric === 'dealInEfficiency') {
    const overallNonRiichi = overall?.nonRiichiDealInRate ?? null;
    const overallEfficiency = overall?.netPointEfficiency ?? null;
    const overallRounds = overall?.roundCount ?? 0;
    const overallMatches = overall?.matchCount ?? 0;

    const efficiencyBars = buckets.map((b) => {
      if (b.netPointEfficiency === null) return null;
      const low = isLowSampleBucket(b, true);
      const effSig = evaluateEfficiencySignificance({
        gameType,
        actual: b.netPointEfficiency,
        actualRounds: b.roundCount,
        reference: overallEfficiency,
        referenceRounds: overallRounds,
        mode: 'subset',
        minRounds: LOW_ROUND_THRESHOLD,
        actualMatches: b.matchCount,
        referenceMatches: overallMatches,
        minMatches: LOW_SAMPLE_THRESHOLD,
      });
      const isInsufficient = low || effSig?.level === 'insufficient';
      const color =
        effSig?.tone === 'good'
          ? effSig.level === 'significant'
            ? 'rgba(16, 185, 129, 0.52)'
            : 'rgba(16, 185, 129, 0.34)'
          : effSig?.tone === 'bad'
            ? effSig.level === 'significant'
              ? 'rgba(244, 63, 94, 0.52)'
              : 'rgba(244, 63, 94, 0.34)'
            : isInsufficient
              ? 'rgba(148, 163, 184, 0.10)'
              : 'rgba(148, 163, 184, 0.36)';
      return {
        value: Math.round(b.netPointEfficiency),
        itemStyle: {
          color,
          borderRadius: b.netPointEfficiency >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
          ...(isInsufficient
            ? {
                borderColor: 'rgba(148, 163, 184, 0.55)',
                borderWidth: 1.2,
                borderType: 'dashed' as const,
              }
            : {}),
        },
      };
    });

    const nonRiichiLine = buckets.map((b) => {
      if (b.nonRiichiDealInRate === null) return null;
      const low = isLowSampleBucket(b, true);
      const sig = evaluateRateSignificance({
        actual: b.nonRiichiDealInRate,
        actualN: b.roundCount,
        reference: overallNonRiichi,
        referenceN: overallRounds,
        mode: 'subset',
        direction: -1,
        minSampleN: LOW_ROUND_THRESHOLD,
        actualMatches: b.matchCount,
        referenceMatches: overallMatches,
        minMatches: LOW_SAMPLE_THRESHOLD,
      });
      const isInsufficient = low || sig?.level === 'insufficient';
      if (isInsufficient) {
        return {
          value: Number((b.nonRiichiDealInRate * 100).toFixed(2)),
          symbol: 'circle',
          symbolSize: 7,
          itemStyle: {
            color: '#161b22',
            borderColor: '#94a3b8',
            borderWidth: 2,
          },
        };
      }
      const pointColor =
        sig?.tone === 'good' ? '#34d399' : sig?.tone === 'bad' ? '#fb7185' : '#cbd5e1';
      return {
        value: Number((b.nonRiichiDealInRate * 100).toFixed(2)),
        symbol: 'circle',
        symbolSize: sig?.level === 'significant' ? 10 : 7,
        itemStyle: {
          color: pointColor,
          borderColor: '#0f172a',
          borderWidth: sig?.level === 'significant' ? 1.5 : 0,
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
                lineStyle: { color: '#fb7185', type: 'dashed' as const, opacity: 0.6 },
                label: {
                  position: 'insideStartTop' as const,
                  formatter: `平均 ${(overallNonRiichi * 100).toFixed(1)}%`,
                  color: '#fda4af',
                  backgroundColor: 'rgba(15, 23, 42, 0.85)',
                  padding: [2, 5],
                  borderRadius: 3,
                  fontSize: 10,
                },
              },
            ],
          }
        : undefined;

    return {
      backgroundColor: 'transparent',
      tooltip: baseTooltip,
      legend: sharedLegend,
      grid: sharedGrid,
      xAxis: baseXAxis,
      yAxis: [
        {
          type: 'value',
          name: '非立直放銃率',
          nameGap: 16,
          nameTextStyle: { color: '#fda4af', fontSize: 11 },
          min: 0,
          axisLabel: { color: '#94a3b8', fontSize: 11, formatter: '{value}%' },
          splitLine: { lineStyle: { color: '#1e293b' } },
        },
        {
          type: 'value',
          name: '調整打点効率',
          nameGap: 16,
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
          itemStyle: { color: 'rgba(148, 163, 184, 0.45)' },
          barMaxWidth: 32,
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
        symbol: 'circle',
        symbolSize: low ? 7 : 8,
        itemStyle: low
          ? { color: '#161b22', borderColor: '#34d399', borderWidth: 2 }
          : { color: '#34d399' },
      };
    });

    const nonRiichiLine = buckets.map((b) => {
      if (b.nonRiichiDealInRate === null) return null;
      const low = isLowSampleBucket(b, true);
      return {
        value: Number((b.nonRiichiDealInRate * 100).toFixed(2)),
        symbol: 'circle',
        symbolSize: low ? 7 : 8,
        itemStyle: low
          ? { color: '#161b22', borderColor: '#fb7185', borderWidth: 2 }
          : { color: '#fb7185' },
      };
    });

    return {
      backgroundColor: 'transparent',
      tooltip: baseTooltip,
      legend: sharedLegend,
      grid: sharedGrid,
      xAxis: baseXAxis,
      yAxis: [
        {
          type: 'value',
          name: '率 (%)',
          nameGap: 16,
          nameTextStyle: { color: '#94a3b8', fontSize: 11 },
          min: 0,
          axisLabel: { color: '#94a3b8', fontSize: 11, formatter: '{value}%' },
          splitLine: { lineStyle: { color: '#1e293b' } },
        },
        {
          type: 'value',
          name: '対局数',
          nameGap: 16,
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
          barMaxWidth: 32,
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
                        position: 'insideStartTop' as const,
                        formatter: `和了 ${(overallWin * 100).toFixed(1)}%`,
                        color: '#6ee7b7',
                        backgroundColor: 'rgba(15, 23, 42, 0.85)',
                        padding: [2, 5],
                        borderRadius: 3,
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
                        position: 'insideStartTop' as const,
                        formatter: `放銃 ${(overallNonRiichi * 100).toFixed(1)}%`,
                        color: '#fda4af',
                        backgroundColor: 'rgba(15, 23, 42, 0.85)',
                        padding: [2, 5],
                        borderRadius: 3,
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
  const overallAvgRank = overall?.avgRank ?? baseAvgRank;
  const overallLastRatePct =
    overall?.lastRate != null
      ? Number((overall.lastRate * 100).toFixed(1))
      : Number((100 / playerCount).toFixed(1));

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
      symbol: 'circle',
      symbolSize: low ? 7 : 8,
      itemStyle: low
        ? { color: '#161b22', borderColor: activeLineColor, borderWidth: 2 }
        : { color: activeLineColor },
    };
  });

  const markLineData = isAvgRank
    ? [
        {
          yAxis: Number(overallAvgRank.toFixed(3)),
          lineStyle: { color: '#64748b', type: 'dashed' as const },
          label: {
            position: 'insideStartTop' as const,
            formatter: `平均 ${overallAvgRank.toFixed(2)}`,
            color: '#cbd5e1',
            backgroundColor: 'rgba(15, 23, 42, 0.85)',
            padding: [2, 5],
            borderRadius: 3,
            fontSize: 10,
          },
        },
      ]
    : [
        {
          yAxis: overallLastRatePct,
          lineStyle: { color: '#64748b', type: 'dashed' as const },
          label: {
            position: 'insideStartTop' as const,
            formatter: `平均 ${overallLastRatePct}%`,
            color: '#cbd5e1',
            backgroundColor: 'rgba(15, 23, 42, 0.85)',
            padding: [2, 5],
            borderRadius: 3,
            fontSize: 10,
          },
        },
      ];

  return {
    backgroundColor: 'transparent',
    tooltip: baseTooltip,
    legend: sharedLegend,
    grid: sharedGrid,
    xAxis: baseXAxis,
    yAxis: [
      isAvgRank
        ? {
            type: 'value',
            name: '平均順位',
            nameGap: 16,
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
            nameGap: 16,
            nameTextStyle: { color: '#94a3b8', fontSize: 11 },
            min: 0,
            axisLabel: { color: '#94a3b8', fontSize: 11, formatter: '{value}%' },
            splitLine: { lineStyle: { color: '#1e293b' } },
          },
      {
        type: 'value',
        name: '対局数',
        nameGap: 16,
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
        barMaxWidth: 32,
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
  const [orderMetric, setOrderMetric] = usePersistedState<ConditionMetric>(
    scopedStorageKey('trends.orderMetric.v3', storageScopeKey),
    'dealInEfficiency',
    parseConditionMetric,
    { fallbackKey: 'trends.orderMetric.v3' },
  );
  const [mentalViewMode, setMentalViewMode] = usePersistedState<CardViewMode>(
    scopedStorageKey('trends.mentalViewMode.v1', storageScopeKey),
    'content',
    parseCardViewMode,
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

  const { volumeOption, dailyOrderOption } = useMemo<{
    volumeOption: EChartsCoreOption;
    dailyOrderOption: EChartsCoreOption;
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
                      position: 'insideStartTop',
                      formatter: `基準 ${meta.baseAvgRank.toFixed(2)}`,
                      color: '#cbd5e1',
                      backgroundColor: 'rgba(15, 23, 42, 0.85)',
                      padding: [2, 5],
                      borderRadius: 3,
                      fontSize: 10,
                    },
                  }
                : {
                    yAxis: 0,
                    lineStyle: { color: '#64748b', type: 'dashed' },
                    label: {
                      position: 'insideStartTop',
                      formatter: '0 pt',
                      color: '#cbd5e1',
                      backgroundColor: 'rgba(15, 23, 42, 0.85)',
                      padding: [2, 5],
                      borderRadius: 3,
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
    const dailyOrderOpt = buildConditionChartOption({
      buckets: activity?.bySessionOrderCompact ?? [],
      overall: activity?.overall,
      gameType,
      playerCount: meta.playerCount,
      baseAvgRank: meta.baseAvgRank,
      barColor: 'rgba(167, 139, 250, 0.34)',
      lineColor: '#a78bfa',
      metric: orderMetric,
      showMatchCountInLabel: true,
    });

    return {
      volumeOption: volumeOpt,
      dailyOrderOption: dailyOrderOpt,
    };
  }, [
    data,
    milestones,
    granularity,
    overlayMetric,
    orderMetric,
    gameType,
    meta.playerCount,
    meta.baseAvgRank,
  ]);

  const summary = data?.activity.summary;
  const sessionMental = data?.activity.sessionMental;
  const firstMatch = sessionMental?.firstMatch;
  const continued = sessionMental?.continued;
  const hasDetailedStats = (overall?.roundCount ?? 0) > 0;
  const isOrderContentMode = orderMetric === 'dealInEfficiency' || orderMetric === 'winDealIn';

  // 1戦目 vs 2戦目以降（連戦）の独立2標本 z 検定（連戦側を 1戦目と比較）
  const continuedVsFirst = useMemo(() => {
    if (!firstMatch || !continued) return null;
    const nonRiichi = evaluateRateSignificance({
      actual: continued.nonRiichiDealInRate,
      actualN: continued.roundCount,
      reference: firstMatch.nonRiichiDealInRate,
      referenceN: firstMatch.roundCount,
      mode: 'independent',
      direction: -1,
      minSampleN: LOW_ROUND_THRESHOLD,
      actualMatches: continued.matchCount,
      referenceMatches: firstMatch.matchCount,
      minMatches: LOW_SAMPLE_THRESHOLD,
    });
    const efficiency = evaluateEfficiencySignificance({
      gameType,
      actual: continued.netPointEfficiency,
      actualRounds: continued.roundCount,
      reference: firstMatch.netPointEfficiency,
      referenceRounds: firstMatch.roundCount,
      mode: 'independent',
      minRounds: LOW_ROUND_THRESHOLD,
      actualMatches: continued.matchCount,
      referenceMatches: firstMatch.matchCount,
      minMatches: LOW_SAMPLE_THRESHOLD,
    });
    const win = evaluateRateSignificance({
      actual: continued.winRate,
      actualN: continued.roundCount,
      reference: firstMatch.winRate,
      referenceN: firstMatch.roundCount,
      mode: 'independent',
      direction: 1,
      minSampleN: LOW_ROUND_THRESHOLD,
      actualMatches: continued.matchCount,
      referenceMatches: firstMatch.matchCount,
      minMatches: LOW_SAMPLE_THRESHOLD,
    });
    const lastRate = evaluateRateSignificance({
      actual: continued.lastRate,
      actualN: continued.matchCount,
      reference: firstMatch.lastRate,
      referenceN: firstMatch.matchCount,
      mode: 'independent',
      direction: -1,
      minSampleN: LOW_SAMPLE_THRESHOLD,
    });
    const avgRank = evaluateAvgRankSignificance({
      gameType,
      actual: continued.avgRank,
      actualMatches: continued.matchCount,
      reference: firstMatch.avgRank,
      referenceMatches: firstMatch.matchCount,
      mode: 'independent',
      minMatches: LOW_SAMPLE_THRESHOLD,
    });
    return { nonRiichi, efficiency, win, lastRate, avgRank };
  }, [firstMatch, continued, gameType]);

  const baselineSummaryText = hasDetailedStats
    ? `期間平均: 非立直放銃 ${formatPercent(overall?.nonRiichiDealInRate, 1)} / 調整打点効率 ${formatSignedInteger(overall?.netPointEfficiency)} / 和了 ${formatPercent(overall?.winRate, 1)}`
    : '試合別詳細スタッツ未取得（同期・再取得で非立直放銃率や調整打点効率が表示されます）';

  const continuedBaselineText =
    continued && continued.matchCount > 0
      ? mentalViewMode === 'content'
        ? `続行平均 (${continued.matchCount}戦/${formatInteger(continued.roundCount)}局): 非立直放銃 ${formatPercent(continued.nonRiichiDealInRate, 1)} / 調整効率 ${formatSignedInteger(continued.netPointEfficiency)}`
        : `続行平均 (${continued.matchCount}戦): ラス率 ${formatPercent(continued.lastRate, 1)} / 平均順位 ${formatDecimal(continued.avgRank, 2)}`
      : '';

  const sessionAlertBadge = (() => {
    if (!continuedVsFirst) return null;
    const primaryChecks = isOrderContentMode
      ? [continuedVsFirst.nonRiichi, continuedVsFirst.efficiency]
      : [continuedVsFirst.lastRate, continuedVsFirst.avgRank];
    const hasSigBad = primaryChecks.some((s) => s?.level === 'significant' && s.tone === 'bad');
    const hasSigGood = primaryChecks.some((s) => s?.level === 'significant' && s.tone === 'good');
    const hasTrendBad = primaryChecks.some((s) => s?.level === 'trend' && s.tone === 'bad');
    const hasTrendGood = primaryChecks.some((s) => s?.level === 'trend' && s.tone === 'good');
    if (hasSigBad) {
      return {
        label: '連戦で有意に悪化 (p<0.05)',
        className: 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40',
      };
    }
    if (hasSigGood) {
      return {
        label: '連戦で有意に良化 (p<0.05)',
        className: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40',
      };
    }
    if (hasTrendBad) {
      return {
        label: '連戦で悪化傾向',
        className: 'bg-rose-500/15 text-rose-300/90 ring-1 ring-rose-500/30',
      };
    }
    if (hasTrendGood) {
      return {
        label: '連戦で良化傾向',
        className: 'bg-emerald-500/15 text-emerald-300/90 ring-1 ring-emerald-500/30',
      };
    }
    return null;
  })();

  return (
    <div className="space-y-5">
      {/* ヘッダー */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#161b22] px-3 py-3 sm:px-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-200">
            稼働・コンディション分析（{meta.label}）
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-400">
            対局ペース・着順内訳・セッション継続・連続対局数ごとの非立直放銃率や調整打点効率の変化を分析します（統計的に傾向が出た箇所のみ色分け）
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
                  続行試合どうしで比較（緑/赤＝有意な差・白＝誤差範囲・暗め/少＝サンプル不足）。{continuedBaselineText}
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
                          const nonRiichiSig = evaluateRateSignificance({
                            actual: row.nonRiichiDealInRate,
                            actualN: row.roundCount,
                            reference: continued?.nonRiichiDealInRate ?? null,
                            referenceN: continued?.roundCount ?? 0,
                            mode: 'subset',
                            direction: -1,
                            minSampleN: LOW_ROUND_THRESHOLD,
                            actualMatches: row.matchCount,
                            referenceMatches: continued?.matchCount ?? 0,
                            minMatches: LOW_SAMPLE_THRESHOLD,
                          });
                          const effSig = evaluateEfficiencySignificance({
                            gameType,
                            actual: row.netPointEfficiency,
                            actualRounds: row.roundCount,
                            reference: continued?.netPointEfficiency ?? null,
                            referenceRounds: continued?.roundCount ?? 0,
                            mode: 'subset',
                            minRounds: LOW_ROUND_THRESHOLD,
                            actualMatches: row.matchCount,
                            referenceMatches: continued?.matchCount ?? 0,
                            minMatches: LOW_SAMPLE_THRESHOLD,
                          });
                          const winSig = evaluateRateSignificance({
                            actual: row.winRate,
                            actualN: row.roundCount,
                            reference: continued?.winRate ?? null,
                            referenceN: continued?.roundCount ?? 0,
                            mode: 'subset',
                            direction: 1,
                            minSampleN: LOW_ROUND_THRESHOLD,
                            actualMatches: row.matchCount,
                            referenceMatches: continued?.matchCount ?? 0,
                            minMatches: LOW_SAMPLE_THRESHOLD,
                          });
                          const callDiff =
                            row.callRate !== null && continued?.callRate != null
                              ? row.callRate - continued.callRate
                              : null;

                          const isLowRow = row.matchCount > 0 && isLowSampleBucket(row, true);
                          const rowTitle =
                            row.matchCount > 0
                              ? `${row.label}: ${row.matchCount}戦 (${row.roundCount}局) / 非立直放銃[${nonRiichiSig ? getSignificanceLabel(nonRiichiSig.level) : '—'}] / 調整効率[${effSig ? getSignificanceLabel(effSig.level) : '—'}] / 立直率 ${formatPercent(row.riichiRate, 1)} / 平均放銃点 ${formatInteger(row.avgDealInScore)}`
                              : `${row.label}: 続行データなし`;

                          return (
                            <tr key={row.key} title={rowTitle}>
                              <td className="whitespace-nowrap py-2 pr-2">
                                <div className="inline-flex items-center gap-1">
                                  <span
                                    className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${getRankBadgeClass(row.prevRank, meta.playerCount)}`}
                                  >
                                    {row.label}
                                  </span>
                                  {isLowRow && (
                                    <span
                                      className="rounded bg-slate-800/90 px-1 py-0.5 text-[9px] font-medium text-slate-400 ring-1 ring-slate-700/80"
                                      title="サンプル少（10戦・80局未満）"
                                    >
                                      少
                                    </span>
                                  )}
                                </div>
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
                                      : getSigTextClass(nonRiichiSig, isLowRow)
                                  }`}
                                >
                                  {formatPercent(row.nonRiichiDealInRate, 1)}
                                </div>
                                {nonRiichiSig && (
                                  <div
                                    className={`text-[10px] ${getSigSubTextClass(nonRiichiSig, isLowRow)}`}
                                  >
                                    {formatSignedPercent(nonRiichiSig.diff, 1)}
                                  </div>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-2 py-2 text-right">
                                <div
                                  className={`font-semibold ${
                                    row.netPointEfficiency === null
                                      ? 'text-slate-500'
                                      : getSigTextClass(effSig, isLowRow)
                                  }`}
                                >
                                  {formatSignedInteger(row.netPointEfficiency)}
                                </div>
                                {effSig && (
                                  <div
                                    className={`text-[10px] ${getSigSubTextClass(effSig, isLowRow)}`}
                                  >
                                    {formatSignedInteger(effSig.diff)}
                                  </div>
                                )}
                              </td>
                              <td
                                className={`whitespace-nowrap px-2 py-2 text-right ${
                                  row.winRate === null
                                    ? 'text-slate-500'
                                    : getSigTextClass(winSig, isLowRow)
                                }`}
                              >
                                {formatPercent(row.winRate, 1)}
                              </td>
                              <td
                                className={`whitespace-nowrap py-2 pl-2 text-right ${
                                  isLowRow ? 'text-slate-400' : 'text-slate-300'
                                }`}
                              >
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
                          const lastSig = evaluateRateSignificance({
                            actual: row.lastRate,
                            actualN: row.matchCount,
                            reference: continued?.lastRate ?? null,
                            referenceN: continued?.matchCount ?? 0,
                            mode: 'subset',
                            direction: -1,
                            minSampleN: LOW_SAMPLE_THRESHOLD,
                          });
                          const avgRankSig = evaluateAvgRankSignificance({
                            gameType,
                            actual: row.avgRank,
                            actualMatches: row.matchCount,
                            reference: continued?.avgRank ?? null,
                            referenceMatches: continued?.matchCount ?? 0,
                            mode: 'subset',
                            minMatches: LOW_SAMPLE_THRESHOLD,
                          });
                          const isLowRankRow =
                            row.matchCount > 0 && isLowSampleBucket(row, false);
                          const ptColor =
                            row.totalGradingScore > 0
                              ? 'text-emerald-400'
                              : row.totalGradingScore < 0
                                ? 'text-rose-400'
                                : 'text-slate-400';

                          return (
                            <tr key={row.key}>
                              <td className="whitespace-nowrap py-2 pr-2">
                                <div className="inline-flex items-center gap-1">
                                  <span
                                    className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold ${getRankBadgeClass(row.prevRank, meta.playerCount)}`}
                                  >
                                    {row.label}
                                  </span>
                                  {isLowRankRow && (
                                    <span
                                      className="rounded bg-slate-800/90 px-1 py-0.5 text-[9px] font-medium text-slate-400 ring-1 ring-slate-700/80"
                                      title="サンプル少（10戦未満）"
                                    >
                                      少
                                    </span>
                                  )}
                                </div>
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
                                className={`whitespace-nowrap px-2 py-2 text-right font-semibold ${
                                  row.lastRate === null
                                    ? 'text-slate-500'
                                    : getSigTextClass(lastSig, isLowRankRow)
                                }`}
                              >
                                {formatPercent(row.lastRate, 1)}
                              </td>
                              <td
                                className={`whitespace-nowrap px-2 py-2 text-right ${
                                  row.avgRank === null
                                    ? 'text-slate-500'
                                    : getSigTextClass(avgRankSig, isLowRankRow)
                                }`}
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
                  セッション累計収支別の続行内容（直前までのセッション合計pt・続行平均比）
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {(sessionMental?.bySessionBalance ?? []).map((bal) => {
                    const isPlus = bal.key === 'plus';
                    const nonRiichiSig = evaluateRateSignificance({
                      actual: bal.nonRiichiDealInRate,
                      actualN: bal.roundCount,
                      reference: continued?.nonRiichiDealInRate ?? null,
                      referenceN: continued?.roundCount ?? 0,
                      mode: 'subset',
                      direction: -1,
                      minSampleN: LOW_ROUND_THRESHOLD,
                      actualMatches: bal.matchCount,
                      referenceMatches: continued?.matchCount ?? 0,
                      minMatches: LOW_SAMPLE_THRESHOLD,
                    });
                    const effSig = evaluateEfficiencySignificance({
                      gameType,
                      actual: bal.netPointEfficiency,
                      actualRounds: bal.roundCount,
                      reference: continued?.netPointEfficiency ?? null,
                      referenceRounds: continued?.roundCount ?? 0,
                      mode: 'subset',
                      minRounds: LOW_ROUND_THRESHOLD,
                      actualMatches: bal.matchCount,
                      referenceMatches: continued?.matchCount ?? 0,
                      minMatches: LOW_SAMPLE_THRESHOLD,
                    });
                    const lastSig = evaluateRateSignificance({
                      actual: bal.lastRate,
                      actualN: bal.matchCount,
                      reference: continued?.lastRate ?? null,
                      referenceN: continued?.matchCount ?? 0,
                      mode: 'subset',
                      direction: -1,
                      minSampleN: LOW_SAMPLE_THRESHOLD,
                    });
                    const ptColor =
                      bal.totalGradingScore > 0
                        ? 'text-emerald-400'
                        : bal.totalGradingScore < 0
                          ? 'text-rose-400'
                          : 'text-slate-400';

                    const isLowBal =
                      bal.matchCount > 0 &&
                      isLowSampleBucket(bal, mentalViewMode === 'content');
                    const cardTitle =
                      bal.matchCount > 0
                        ? `${bal.label}: ${bal.matchCount}戦 (${bal.roundCount}局) / 非立直放銃[${nonRiichiSig ? getSignificanceLabel(nonRiichiSig.level) : '—'}] / 調整効率[${effSig ? getSignificanceLabel(effSig.level) : '—'}]`
                        : `${bal.label}: データなし`;

                    return (
                      <div
                        key={bal.key}
                        title={cardTitle}
                        className={`rounded-lg border bg-slate-900/60 p-2.5 sm:p-3 ${
                          isLowBal ? 'border-dashed ' : ''
                        }${isPlus ? 'border-emerald-500/25' : 'border-rose-500/25'}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`truncate text-[11px] font-semibold ${
                              isPlus ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {bal.label}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {isLowBal && (
                              <span
                                className="rounded bg-slate-800/90 px-1 py-0.5 text-[9px] font-medium text-slate-400 ring-1 ring-slate-700/80"
                                title="サンプル少（10戦・80局未満）"
                              >
                                少
                              </span>
                            )}
                            <span className="whitespace-nowrap text-[11px] text-slate-400 tabular-nums">
                              {bal.matchCount}戦
                            </span>
                          </div>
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
                                      : getSigTextClass(nonRiichiSig, isLowBal)
                                  }`}
                                >
                                  {formatPercent(bal.nonRiichiDealInRate, 1)}
                                </div>
                                <div
                                  className={`text-[10px] ${getSigSubTextClass(nonRiichiSig, isLowBal)}`}
                                >
                                  {nonRiichiSig ? formatSignedPercent(nonRiichiSig.diff, 1) : '—'}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-slate-500">調整効率</div>
                                <div
                                  className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                    bal.netPointEfficiency === null
                                      ? 'text-slate-500'
                                      : getSigTextClass(effSig, isLowBal)
                                  }`}
                                >
                                  {formatSignedInteger(bal.netPointEfficiency)}
                                </div>
                                <div
                                  className={`text-[10px] ${getSigSubTextClass(effSig, isLowBal)}`}
                                >
                                  {effSig ? formatSignedInteger(effSig.diff) : '—'}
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
                                  className={`text-base font-bold tabular-nums sm:text-lg ${
                                    bal.lastRate === null
                                      ? 'text-slate-500'
                                      : getSigTextClass(lastSig, isLowBal)
                                  }`}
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

            {/* 右: 連続対局数別パフォーマンス（1戦目 vs 連戦サマリー + 1〜3戦目・4戦目+グラフ） */}
            <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-[#161b22] p-4">
              <div>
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
                <p className="mb-3 mt-0.5 text-[11px] text-slate-500">
                  {baselineSummaryText}（白抜き丸/破線枠＝サンプル少、通常灰色＝誤差範囲）
                </p>

                {/* 1戦目 vs 2戦目以降（連戦）サマリー比較 */}
                {firstMatch && continued && (() => {
                  const isLowFirst = isLowSampleBucket(firstMatch, isOrderContentMode);
                  const isLowContinued = isLowSampleBucket(continued, isOrderContentMode);
                  return (
                  <div className="mb-3 grid grid-cols-2 gap-2.5">
                    {/* 1戦目（新規） */}
                    <div
                      className={`rounded-lg border border-slate-800 bg-slate-900/60 p-2.5 ${
                        isLowFirst ? 'border-dashed' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-slate-200">
                          1戦目（新規）
                        </span>
                        <div className="flex items-center gap-1">
                          {isLowFirst && (
                            <span
                              className="rounded bg-slate-800/90 px-1 py-0.5 text-[9px] font-medium text-slate-400 ring-1 ring-slate-700/80"
                              title="サンプル少"
                            >
                              少
                            </span>
                          )}
                          <span className="whitespace-nowrap text-[10px] text-slate-400 tabular-nums">
                            {firstMatch.matchCount}戦
                            {firstMatch.roundCount > 0
                              ? ` (${formatInteger(firstMatch.roundCount)}局)`
                              : ''}
                          </span>
                        </div>
                      </div>
                      {isOrderContentMode ? (
                        <>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5 tabular-nums">
                            <div>
                              <div className="text-[10px] text-slate-500">非立直放銃</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  isLowFirst ? 'text-slate-400' : 'text-slate-100'
                                }`}
                              >
                                {formatPercent(firstMatch.nonRiichiDealInRate, 1)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-500">調整効率</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  isLowFirst ? 'text-slate-400' : 'text-slate-100'
                                }`}
                              >
                                {formatSignedInteger(firstMatch.netPointEfficiency)}
                              </div>
                            </div>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-x-2 text-[10px] text-slate-400 tabular-nums">
                            <span>和了 {formatPercent(firstMatch.winRate, 1)}</span>
                            <span>副露 {formatPercent(firstMatch.callRate, 1)}</span>
                            <span>平均 {formatDecimal(firstMatch.avgRank, 2)}</span>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5 tabular-nums">
                            <div>
                              <div className="text-[10px] text-slate-500">ラス率</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  isLowFirst ? 'text-slate-400' : 'text-slate-100'
                                }`}
                              >
                                {formatPercent(firstMatch.lastRate, 1)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-500">平均順位</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  isLowFirst ? 'text-slate-400' : 'text-slate-100'
                                }`}
                              >
                                {formatDecimal(firstMatch.avgRank, 2)}
                              </div>
                            </div>
                          </div>
                          <div className="mt-1 flex flex-wrap justify-between gap-x-2 text-[10px] text-slate-400 tabular-nums">
                            <span>1着 {formatPercent(firstMatch.topRate, 1)}</span>
                            <span>{formatSignedInteger(firstMatch.totalGradingScore)} pt</span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* 2戦目以降（連戦） */}
                    <div
                      className={`rounded-lg border bg-slate-900/60 p-2.5 ${
                        isLowContinued ? 'border-dashed ' : ''
                      }${
                        sessionAlertBadge?.className.includes('rose')
                          ? 'border-rose-500/40'
                          : sessionAlertBadge?.className.includes('emerald')
                            ? 'border-emerald-500/40'
                            : 'border-slate-800'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-slate-200">
                          2戦目以降（連戦）
                        </span>
                        <div className="flex items-center gap-1">
                          {isLowContinued && (
                            <span
                              className="rounded bg-slate-800/90 px-1 py-0.5 text-[9px] font-medium text-slate-400 ring-1 ring-slate-700/80"
                              title="サンプル少"
                            >
                              少
                            </span>
                          )}
                          <span className="whitespace-nowrap text-[10px] text-slate-400 tabular-nums">
                            {continued.matchCount}戦
                            {continued.roundCount > 0
                              ? ` (${formatInteger(continued.roundCount)}局)`
                              : ''}
                          </span>
                        </div>
                      </div>
                      {isOrderContentMode ? (
                        <>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5 tabular-nums">
                            <div
                              title={
                                continuedVsFirst?.nonRiichi
                                  ? `1戦目比: ${getSignificanceLabel(continuedVsFirst.nonRiichi.level)}`
                                  : undefined
                              }
                            >
                              <div className="text-[10px] text-slate-500">非立直放銃</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  continued.nonRiichiDealInRate === null
                                    ? 'text-slate-500'
                                    : getSigTextClass(continuedVsFirst?.nonRiichi ?? null)
                                }`}
                              >
                                {formatPercent(continued.nonRiichiDealInRate, 1)}
                              </div>
                              <div
                                className={`text-[10px] ${getSigSubTextClass(continuedVsFirst?.nonRiichi ?? null)}`}
                              >
                                {continuedVsFirst?.nonRiichi
                                  ? `1戦目比 ${formatSignedPercent(continuedVsFirst.nonRiichi.diff, 1)}`
                                  : '—'}
                              </div>
                            </div>
                            <div
                              title={
                                continuedVsFirst?.efficiency
                                  ? `1戦目比: ${getSignificanceLabel(continuedVsFirst.efficiency.level)}`
                                  : undefined
                              }
                            >
                              <div className="text-[10px] text-slate-500">調整効率</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  continued.netPointEfficiency === null
                                    ? 'text-slate-500'
                                    : getSigTextClass(continuedVsFirst?.efficiency ?? null)
                                }`}
                              >
                                {formatSignedInteger(continued.netPointEfficiency)}
                              </div>
                              <div
                                className={`text-[10px] ${getSigSubTextClass(continuedVsFirst?.efficiency ?? null)}`}
                              >
                                {continuedVsFirst?.efficiency
                                  ? `1戦目比 ${formatSignedInteger(continuedVsFirst.efficiency.diff)}`
                                  : '—'}
                              </div>
                            </div>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400 tabular-nums">
                            <span>
                              和了 {formatPercent(continued.winRate, 1)} / 平均{' '}
                              {formatDecimal(continued.avgRank, 2)}
                            </span>
                            {sessionAlertBadge && (
                              <span
                                className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[9px] font-semibold ${sessionAlertBadge.className}`}
                              >
                                {sessionAlertBadge.label}
                              </span>
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5 tabular-nums">
                            <div>
                              <div className="text-[10px] text-slate-500">ラス率</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  continued.lastRate === null
                                    ? 'text-slate-500'
                                    : getSigTextClass(continuedVsFirst?.lastRate ?? null)
                                }`}
                              >
                                {formatPercent(continued.lastRate, 1)}
                              </div>
                              <div
                                className={`text-[10px] ${getSigSubTextClass(continuedVsFirst?.lastRate ?? null)}`}
                              >
                                {continuedVsFirst?.lastRate
                                  ? `1戦目比 ${formatSignedPercent(continuedVsFirst.lastRate.diff, 1)}`
                                  : '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-500">平均順位</div>
                              <div
                                className={`whitespace-nowrap text-sm font-bold sm:text-base ${
                                  continued.avgRank === null
                                    ? 'text-slate-500'
                                    : getSigTextClass(continuedVsFirst?.avgRank ?? null)
                                }`}
                              >
                                {formatDecimal(continued.avgRank, 2)}
                              </div>
                              <div
                                className={`text-[10px] ${getSigSubTextClass(continuedVsFirst?.avgRank ?? null)}`}
                              >
                                {continuedVsFirst?.avgRank
                                  ? `1戦目比 ${continuedVsFirst.avgRank.diff > 0 ? '+' : ''}${continuedVsFirst.avgRank.diff.toFixed(2)}`
                                  : '—'}
                              </div>
                            </div>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400 tabular-nums">
                            <span>{formatSignedInteger(continued.totalGradingScore)} pt</span>
                            {sessionAlertBadge && (
                              <span
                                className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[9px] font-semibold ${sessionAlertBadge.className}`}
                              >
                                {sessionAlertBadge.label}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                  );
                })()}
              </div>

              <EChart option={dailyOrderOption} height={275} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
