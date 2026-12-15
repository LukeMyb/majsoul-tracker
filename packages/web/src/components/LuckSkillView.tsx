import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { GAME_TYPE_META } from '@majsoul-tracker/shared';
import type {
  AnalysisBaselineMode,
  AnalysisConfidence,
  AnalysisQuadrant,
  ContributionFormat,
  GameType,
  LuckSkillBucketMode,
  LuckSkillResponse,
  LuckSkillTrendPoint,
  MetricContribution,
  Milestone,
  ModeId,
  TrendGranularity,
} from '@majsoul-tracker/shared';
import { fetchLuckSkill } from '../lib/api.js';
import {
  formatDecimal,
  formatInteger,
  formatPercent,
  formatSignedInteger,
} from '../lib/format.js';
import { scopedStorageKey } from '../lib/filterScope.js';
import { createEnumParser, usePersistedState } from '../lib/storage.js';
import { EChart } from './EChart.js';
import type { RangeMode } from './GlobalFilters.js';

type MatchStepOption = 'auto' | '5' | '10' | '20' | '50';

const parseGranularity = createEnumParser(['day', 'week', 'month'] as const);
const parseMatchStepOption = createEnumParser(['auto', '5', '10', '20', '50'] as const);
const parseBaseline = createEnumParser(['room', 'self'] as const);

interface LuckSkillViewProps {
  readonly playerId: number | null;
  readonly gameType: GameType;
  readonly rangeMode?: RangeMode;
  readonly from: string;
  readonly to: string;
  readonly recent: number | null;
  readonly skip?: number | null;
  readonly selectedModes: readonly ModeId[];
  readonly milestones: readonly Milestone[];
  readonly storageScopeKey?: string;
  readonly refreshTick?: number;
}

interface QuadrantMeta {
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly color: string;
  readonly badgeClass: string;
  readonly cardBorderClass: string;
}

const QUADRANT_META: Readonly<Record<AnalysisQuadrant, QuadrantMeta>> = {
  neutral: {
    label: '標準・安定圏（ニュートラル）',
    shortLabel: '安定圏',
    description:
      '実力・内容、運・展開ともに基準の安定圏内です。極端な偏りはなく、標準的な推移をしています。',
    color: '#cbd5e1',
    badgeClass: 'bg-slate-500/20 text-slate-200 ring-1 ring-slate-400/40',
    cardBorderClass: 'border-slate-700',
  },
  dominant: {
    label: '完全無双（実力＋ / 運＋）',
    shortLabel: '完全無双',
    description:
      '打ち方の内容も良く、配牌・裏ドラ・順位運も味方しています。今の好調な手順を維持しつつ、運が落ち着いた際の反動に備えましょう。',
    color: '#10b981',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40',
    cardBorderClass: 'border-emerald-500/40',
  },
  unlucky_strong: {
    label: '耐え時（実力＋ / 運−）',
    shortLabel: '耐え時',
    description:
      '内容は基準を上回っていますが、展開や巡り合わせが下振れています。打ち方を変えずに継続すれば収束が見込める状態です。',
    color: '#38bdf8',
    badgeClass: 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40',
    cardBorderClass: 'border-sky-500/40',
  },
  lucky_weak: {
    label: '上振れ注意（実力− / 運＋）',
    shortLabel: '上振れ注意',
    description:
      '展開や運に助けられて結果が出ている状態ですが、内容面に課題があります。上振れが収束する前に放銃や手組を見直すのがおすすめです。',
    color: '#f59e0b',
    badgeClass: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40',
    cardBorderClass: 'border-amber-500/40',
  },
  slump: {
    label: '要修正（実力− / 運−）',
    shortLabel: '要修正',
    description:
      '運の下振れに加えて内容も崩れています（ティルトの兆候）。まずは非立直放銃率など守備面の立て直しから意識すると効果的です。',
    color: '#f43f5e',
    badgeClass: 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40',
    cardBorderClass: 'border-rose-500/40',
  },
};

const CONFIDENCE_META: Readonly<
  Record<AnalysisConfidence, { readonly label: string; readonly className: string }>
> = {
  high: {
    label: '信頼度: 高',
    className: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30',
  },
  medium: {
    label: '信頼度: 中',
    className: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30',
  },
  low: {
    label: '信頼度: 低（サンプル少）',
    className: 'bg-slate-700/60 text-slate-300 ring-1 ring-slate-600',
  },
};

function formatContributionValue(value: number, fmt: ContributionFormat): string {
  switch (fmt) {
    case 'percent':
      return formatPercent(value);
    case 'decimal2':
      return formatDecimal(value, 2);
    case 'rank':
      return formatDecimal(value, 2);
    case 'signedInteger':
      return formatSignedInteger(value);
    case 'integer':
      return formatInteger(value);
  }
}

function formatSignedScore(v: number): string {
  const fixed = v.toFixed(1);
  return v > 0 ? `+${fixed}` : fixed;
}

function formatPointLabel(pt: LuckSkillTrendPoint): string {
  if (pt.startMatchIndex !== undefined && pt.endMatchIndex !== undefined) {
    return pt.startMatchIndex === pt.endMatchIndex
      ? `${pt.endMatchIndex}戦目`
      : `${pt.startMatchIndex}〜${pt.endMatchIndex}戦目`;
  }
  return pt.bucket;
}

function resolveMilestoneBucketIndex(
  points: readonly LuckSkillTrendPoint[],
  dateJst: string,
  bucketMode: LuckSkillBucketMode,
  granularity: TrendGranularity,
): number {
  if (points.length === 0) return -1;
  if (bucketMode === 'match') {
    const firstStart = points[0]?.startDateJst;
    const lastEnd = points[points.length - 1]?.endDateJst;
    if (!firstStart || !lastEnd || dateJst < firstStart || dateJst > lastEnd) {
      return -1;
    }
    return points.findIndex((p) => (p.endDateJst ?? '') >= dateJst);
  }
  const targetKey = granularity === 'month' ? dateJst.slice(0, 7) : dateJst;
  return points.findIndex((p) => p.bucket >= targetKey);
}

function FactorList({
  title,
  accentClass,
  factors,
}: {
  readonly title: string;
  readonly accentClass: string;
  readonly factors: readonly MetricContribution[];
}) {
  const maxAbs = Math.max(
    10,
    ...factors.map((f) => Math.abs(f.contribution)),
  );

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 sm:p-4">
      <div className="mb-3 flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between">
        <h3 className={`text-sm font-semibold ${accentClass}`}>{title}</h3>
        <span className="whitespace-nowrap text-[11px] text-slate-400">
          影響度の大きい順（実測 vs 基準）
        </span>
      </div>

      {factors.length === 0 ? (
        <p className="py-4 text-center text-xs text-slate-500">算出可能な指標がありません。</p>
      ) : (
        <div className="space-y-2.5">
          {factors.map((f) => {
            const pct = Math.min(100, (Math.abs(f.contribution) / maxAbs) * 100);
            const isPos = f.contribution >= 0;
            return (
              <div key={f.id} className="space-y-1">
                <div className="flex flex-col gap-0.5 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200">{f.label}</span>
                    <span
                      className={`min-w-[46px] shrink-0 whitespace-nowrap text-right font-semibold tabular-nums sm:hidden ${
                        f.contribution > 0.4
                          ? 'text-emerald-400'
                          : f.contribution < -0.4
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatSignedScore(f.contribution)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 tabular-nums sm:justify-end">
                    <span className="whitespace-nowrap text-[11px] text-slate-400">
                      {formatContributionValue(f.actual, f.format)}
                      <span className="mx-1 text-slate-600">/</span>
                      基準 {formatContributionValue(f.baseline, f.format)}
                    </span>
                    <span
                      className={`hidden min-w-[46px] shrink-0 whitespace-nowrap text-right font-semibold sm:inline ${
                        f.contribution > 0.4
                          ? 'text-emerald-400'
                          : f.contribution < -0.4
                            ? 'text-rose-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatSignedScore(f.contribution)}
                    </span>
                  </div>
                </div>
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div className="absolute left-1/2 top-0 h-full w-px bg-slate-600/70" />
                  <div
                    className={`absolute top-0 h-full rounded-full ${
                      isPos ? 'bg-emerald-500/80' : 'bg-rose-500/80'
                    }`}
                    style={
                      isPos
                        ? { left: '50%', width: `${pct / 2}%` }
                        : { right: '50%', width: `${pct / 2}%` }
                    }
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function LuckSkillView({
  playerId,
  gameType,
  rangeMode = 'date',
  from,
  to,
  recent,
  skip = null,
  selectedModes,
  milestones,
  storageScopeKey = '',
  refreshTick = 0,
}: LuckSkillViewProps) {
  const [granularity, setGranularity] = usePersistedState<TrendGranularity>(
    scopedStorageKey('luckSkill.granularity', storageScopeKey),
    'day',
    parseGranularity,
    { fallbackKey: 'luckSkill.granularity' },
  );
  const [matchStepOption, setMatchStepOption] = usePersistedState<MatchStepOption>(
    scopedStorageKey('luckSkill.matchStep', storageScopeKey),
    'auto',
    parseMatchStepOption,
    { fallbackKey: 'luckSkill.matchStep' },
  );
  const [baselineMode, setBaselineMode] = usePersistedState<AnalysisBaselineMode>(
    scopedStorageKey('luckSkill.baseline', storageScopeKey),
    'room',
    parseBaseline,
    { fallbackKey: 'luckSkill.baseline' },
  );
  const [data, setData] = useState<LuckSkillResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const bucketMode: LuckSkillBucketMode = rangeMode === 'count' ? 'match' : 'date';
  const requestedMatchStep = matchStepOption === 'auto' ? null : Number(matchStepOption);

  useEffect(() => {
    let cancelled = false;
    fetchLuckSkill({
      playerId,
      gameType,
      from,
      to,
      recent,
      skip,
      modeIds: selectedModes,
      granularity,
      bucketMode,
      matchStep: requestedMatchStep,
      baseline: baselineMode,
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
  }, [
    playerId,
    gameType,
    from,
    to,
    recent,
    skip,
    selectedModes,
    granularity,
    bucketMode,
    requestedMatchStep,
    baselineMode,
    refreshTick,
  ]);

  const meta = GAME_TYPE_META[gameType];

  const { quadrantOption, trendOption } = useMemo<{
    quadrantOption: EChartsCoreOption;
    trendOption: EChartsCoreOption;
  }>(() => {
    const summary = data?.summary;
    const points = data?.points ?? [];
    const threshold = data?.neutralThreshold ?? 15;
    const qMeta = summary ? QUADRANT_META[summary.quadrant] : QUADRANT_META.neutral;

    const trailPoints = points
      .filter((p) => p.skillScore !== null && p.luckScore !== null)
      .map((p) => ({
        name: formatPointLabel(p),
        value: [p.skillScore!, p.luckScore!, p.matchCount, p.roundCount],
      }));

    const currentPoint = summary
      ? [
          {
            name: '選択期間',
            value: [
              summary.skillScore,
              summary.luckScore,
              summary.matchCount,
              summary.roundCount,
            ],
          },
        ]
      : [];

    const quadrantOption: EChartsCoreOption = {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as {
            seriesName?: string;
            name?: string;
            value?: [number, number, number, number];
          };
          if (!p.value) return '';
          const [sk, lk, mc, rc] = p.value;
          return [
            `<div style="font-weight:600;margin-bottom:4px;">${p.name ?? p.seriesName ?? ''}</div>`,
            `実力・内容スコア: <b style="color:#38bdf8">${formatSignedScore(sk)}</b>`,
            `運・展開スコア: <b style="color:#f59e0b">${formatSignedScore(lk)}</b>`,
            `対象: ${mc}戦 / ${rc}局`,
          ].join('<br/>');
        },
      },
      grid: { left: 48, right: 24, top: 28, bottom: 44 },
      xAxis: {
        type: 'value',
        name: '実力・内容スコア',
        nameLocation: 'middle',
        nameGap: 26,
        nameTextStyle: { color: '#94a3b8', fontSize: 11 },
        min: -100,
        max: 100,
        interval: 25,
        axisLabel: { color: '#94a3b8', fontSize: 10 },
        axisLine: { lineStyle: { color: '#475569' } },
        splitLine: { lineStyle: { color: '#1e293b' } },
      },
      yAxis: {
        type: 'value',
        name: '運・展開スコア',
        nameLocation: 'middle',
        nameGap: 34,
        nameTextStyle: { color: '#94a3b8', fontSize: 11 },
        min: -100,
        max: 100,
        interval: 25,
        axisLabel: { color: '#94a3b8', fontSize: 10 },
        axisLine: { lineStyle: { color: '#475569' } },
        splitLine: { lineStyle: { color: '#1e293b' } },
      },
      series: [
        {
          name: '期間内バケット',
          type: 'scatter',
          data: trailPoints,
          symbolSize: 7,
          itemStyle: {
            color: 'rgba(148, 163, 184, 0.5)',
            borderColor: 'rgba(226, 232, 240, 0.45)',
            borderWidth: 1,
          },
          z: 3,
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: { color: '#64748b', width: 1.2, type: 'solid' },
            data: [{ xAxis: 0 }, { yAxis: 0 }],
            label: { show: false },
          },
          markArea: {
            silent: true,
            data: [
              // 第1象限: 完全無双
              [
                {
                  coord: [0, 0],
                  itemStyle: { color: 'rgba(16, 185, 129, 0.08)' },
                  label: {
                    show: true,
                    position: 'insideTopRight',
                    distance: 8,
                    color: 'rgba(52, 211, 153, 0.85)',
                    fontSize: 11,
                    fontWeight: 600,
                    formatter: '完全無双\n(実力＋ / 運＋)',
                  },
                },
                { coord: [100, 100] },
              ],
              // 第4象限: 耐え時
              [
                {
                  coord: [0, -100],
                  itemStyle: { color: 'rgba(56, 189, 248, 0.08)' },
                  label: {
                    show: true,
                    position: 'insideBottomRight',
                    distance: 8,
                    color: 'rgba(56, 189, 248, 0.85)',
                    fontSize: 11,
                    fontWeight: 600,
                    formatter: '耐え時\n(実力＋ / 運−)',
                  },
                },
                { coord: [100, 0] },
              ],
              // 第2象限: 上振れ注意
              [
                {
                  coord: [-100, 0],
                  itemStyle: { color: 'rgba(245, 158, 11, 0.08)' },
                  label: {
                    show: true,
                    position: 'insideTopLeft',
                    distance: 8,
                    color: 'rgba(251, 191, 36, 0.85)',
                    fontSize: 11,
                    fontWeight: 600,
                    formatter: '上振れ注意\n(実力− / 運＋)',
                  },
                },
                { coord: [0, 100] },
              ],
              // 第3象限: 要修正
              [
                {
                  coord: [-100, -100],
                  itemStyle: { color: 'rgba(244, 63, 94, 0.08)' },
                  label: {
                    show: true,
                    position: 'insideBottomLeft',
                    distance: 8,
                    color: 'rgba(251, 113, 133, 0.85)',
                    fontSize: 11,
                    fontWeight: 600,
                    formatter: '要修正\n(実力− / 運−)',
                  },
                },
                { coord: [0, 0] },
              ],
              // 中央の塗りつぶし（標準・安定圏）
              [
                {
                  coord: [-threshold, -threshold],
                  itemStyle: {
                    color: 'rgba(148, 163, 184, 0.24)',
                    borderColor: 'rgba(203, 213, 225, 0.65)',
                    borderWidth: 1,
                    borderType: 'dashed',
                  },
                  label: {
                    show: true,
                    position: 'insideBottom',
                    distance: 3,
                    color: '#cbd5e1',
                    fontSize: 10,
                    formatter: `安定圏 (±${threshold})`,
                  },
                },
                { coord: [threshold, threshold] },
              ],
            ],
          },
        },
        {
          name: '現在地（選択期間）',
          type: 'scatter',
          data: currentPoint,
          symbolSize: 18,
          itemStyle: {
            color: qMeta.color,
            borderColor: '#f8fafc',
            borderWidth: 2.5,
            shadowBlur: 12,
            shadowColor: qMeta.color,
          },
          label: {
            show: true,
            position: 'top',
            distance: 8,
            color: '#f8fafc',
            fontSize: 11,
            fontWeight: 700,
            backgroundColor: 'rgba(15, 23, 42, 0.85)',
            borderColor: '#475569',
            borderWidth: 1,
            borderRadius: 4,
            padding: [3, 6],
            formatter: () =>
              summary
                ? `現在地 (${formatSignedScore(summary.skillScore)}, ${formatSignedScore(summary.luckScore)})`
                : '',
          },
          z: 5,
        },
      ],
    };

    const buckets = points.map((p) => p.bucket);
    const effectiveBucketMode: LuckSkillBucketMode = data?.bucketMode ?? bucketMode;
    const milestoneLines = milestones
      .map((ms) => {
        const idx = resolveMilestoneBucketIndex(points, ms.dateJst, effectiveBucketMode, granularity);
        if (idx === -1) return null;
        return {
          xAxis: buckets[idx]!,
          name: ms.title,
          lineStyle: { color: '#f59e0b', type: 'dashed' as const, width: 1.5 },
          label: {
            show: true,
            formatter: ms.title,
            color: '#fcd34d',
            fontSize: 10,
            position: 'insideEndTop' as const,
          },
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const maxAbsPoint = Math.max(
      40,
      ...points.flatMap((p) => [
        p.skillScore !== null ? Math.abs(p.skillScore) : 0,
        p.luckScore !== null ? Math.abs(p.luckScore) : 0,
      ]),
    );
    const yBound = Math.min(100, Math.ceil(maxAbsPoint / 20) * 20);

    const trendOption: EChartsCoreOption = {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0f172a',
        borderColor: '#334155',
        textStyle: { color: '#e2e8f0', fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [];
          const first = arr[0] as { dataIndex?: number } | undefined;
          const idx = first?.dataIndex ?? -1;
          const pt = points[idx];
          if (!pt) return '';
          const header = `${formatPointLabel(pt)} (${pt.matchCount}戦 / ${pt.roundCount}局)`;
          const dateLine =
            pt.startDateJst && pt.endDateJst
              ? pt.startDateJst === pt.endDateJst
                ? `<div style="color:#94a3b8;font-size:11px;margin-bottom:4px;">日付: ${pt.startDateJst}</div>`
                : `<div style="color:#94a3b8;font-size:11px;margin-bottom:4px;">期間: ${pt.startDateJst} 〜 ${pt.endDateJst}</div>`
              : '';
          return [
            `<div style="font-weight:600;${dateLine ? 'margin-bottom:2px;' : 'margin-bottom:4px;'}">${header}</div>${dateLine}`,
            `実力・内容スコア: <b style="color:#38bdf8">${pt.skillScore !== null ? formatSignedScore(pt.skillScore) : '-'}</b>`,
            `運・展開スコア: <b style="color:#f59e0b">${pt.luckScore !== null ? formatSignedScore(pt.luckScore) : '-'}</b>`,
            `平均順位: ${pt.avgRank !== null ? pt.avgRank.toFixed(2) : '-'} / 調整打点効率: ${pt.netPointEfficiency !== null ? formatSignedInteger(pt.netPointEfficiency) : '-'}`,
          ].join('<br/>');
        },
      },
      legend: {
        top: 0,
        textStyle: { color: '#cbd5e1', fontSize: 11 },
      },
      grid: { left: 46, right: 20, top: 34, bottom: 32 },
      xAxis: {
        type: 'category',
        data: buckets,
        axisLabel: { color: '#94a3b8', fontSize: 10 },
        axisLine: { lineStyle: { color: '#334155' } },
      },
      yAxis: {
        type: 'value',
        min: -yBound,
        max: yBound,
        axisLabel: { color: '#94a3b8', fontSize: 10 },
        splitLine: { lineStyle: { color: '#1e293b' } },
      },
      series: [
        {
          name: '実力・内容スコア',
          type: 'line',
          data: points.map((p) => p.skillScore),
          smooth: 0.2,
          symbol: 'circle',
          symbolSize: 6,
          lineStyle: { color: '#38bdf8', width: 2.5 },
          itemStyle: { color: '#38bdf8' },
          markArea: {
            silent: true,
            itemStyle: { color: 'rgba(148, 163, 184, 0.14)' },
            data: [[{ yAxis: -threshold }, { yAxis: threshold }]],
          },
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            data: [
              {
                yAxis: 0,
                lineStyle: { color: '#64748b', type: 'dashed', width: 1 },
                label: { show: false },
              },
              ...milestoneLines,
            ],
          },
        },
        {
          name: '運・展開スコア',
          type: 'line',
          data: points.map((p) => p.luckScore),
          smooth: 0.2,
          symbol: 'circle',
          symbolSize: 6,
          lineStyle: { color: '#f59e0b', width: 2.5 },
          itemStyle: { color: '#f59e0b' },
        },
      ],
    };

    return { quadrantOption, trendOption };
  }, [data, bucketMode, granularity, milestones]);

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-10 text-center text-sm text-slate-400">
        運・実力データを分析中...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
        分析データの取得に失敗しました: {error}
      </div>
    );
  }

  const summary = data?.summary;
  const hasData = summary !== undefined && (summary.matchCount > 0 || summary.roundCount > 0);
  const qMeta = summary ? QUADRANT_META[summary.quadrant] : QUADRANT_META.neutral;
  const confMeta = summary ? CONFIDENCE_META[summary.confidence] : CONFIDENCE_META.low;

  return (
    <div className="space-y-4">
      {/* コントロールバー */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              運・実力分析（{meta.label}）
            </h2>
            <p className="text-[11px] text-slate-400">
              {data?.effectiveBaselineMode === 'self'
                ? `基準: 自分の通算平均（${data.baselineMatchCount}戦 / ${data.baselineRoundCount}局）`
                : '基準: 選択卓の標準平均（卓標準比）'}
            </p>
          </div>
          {summary && (
            <span
              className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${confMeta.className}`}
            >
              {confMeta.label}
            </span>
          )}
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          {/* 基準切替トグル */}
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 whitespace-nowrap text-[11px] text-slate-400">比較基準:</span>
            <div className="inline-flex shrink-0 rounded-lg bg-slate-950 p-1 ring-1 ring-slate-800">
              {(
                [
                  ['room', '卓標準比'],
                  ['self', '自分の通算比'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setBaselineMode(mode)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    baselineMode === mode
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 推移粒度切替 */}
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="shrink-0 whitespace-nowrap text-[11px] text-slate-400">推移粒度:</span>
            <div className="no-scrollbar inline-flex max-w-full overflow-x-auto rounded-lg bg-slate-950 p-1 ring-1 ring-slate-800">
              {bucketMode === 'match'
                ? (
                    [
                      ['auto', '自動'],
                      ['5', '5戦'],
                      ['10', '10戦'],
                      ['20', '20戦'],
                      ['50', '50戦'],
                    ] as const
                  ).map(([opt, label]) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setMatchStepOption(opt)}
                      className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium tabular-nums transition sm:px-2.5 ${
                        matchStepOption === opt
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))
                : (
                    [
                      ['day', '日次'],
                      ['week', '週次'],
                      ['month', '月次'],
                    ] as const
                  ).map(([g, label]) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGranularity(g)}
                      className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        granularity === g
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
            </div>
          </div>
        </div>
      </div>

      {!hasData || !summary ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-10 text-center text-sm text-slate-400">
          選択された期間・条件の対局データがありません。
        </div>
      ) : (
        <>
          {/* 総合診断カード + 主要KPI */}
          <div
            className={`rounded-xl border bg-slate-900/70 p-4 ${qMeta.cardBorderClass}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-md px-2.5 py-1 text-xs font-bold ${qMeta.badgeClass}`}
                  >
                    {qMeta.label}
                  </span>
                  <span className="text-xs text-slate-400 tabular-nums">
                    対象: {summary.matchCount}戦 / {summary.roundCount}局
                  </span>
                </div>
                <p className="max-w-2xl text-xs leading-relaxed text-slate-300">
                  {qMeta.description}
                </p>
              </div>

              <div className="grid w-full grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3 lg:w-auto">
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 sm:px-3">
                  <div className="whitespace-nowrap text-[11px] text-slate-400">
                    実力・内容スコア
                  </div>
                  <div className="mt-0.5 whitespace-nowrap text-lg font-bold tabular-nums text-sky-400">
                    {formatSignedScore(summary.skillScore)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 sm:px-3">
                  <div className="whitespace-nowrap text-[11px] text-slate-400">運・展開スコア</div>
                  <div className="mt-0.5 whitespace-nowrap text-lg font-bold tabular-nums text-amber-400">
                    {formatSignedScore(summary.luckScore)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 sm:px-3">
                  <div className="whitespace-nowrap text-[11px] text-slate-400">
                    順位運<span className="hidden sm:inline"> (期待 - 実順位)</span>
                  </div>
                  <div
                    className={`mt-0.5 whitespace-nowrap text-lg font-bold tabular-nums ${
                      summary.rankLuckDelta !== null && summary.rankLuckDelta > 0.03
                        ? 'text-emerald-400'
                        : summary.rankLuckDelta !== null && summary.rankLuckDelta < -0.03
                          ? 'text-rose-400'
                          : 'text-slate-200'
                    }`}
                  >
                    {summary.rankLuckDelta !== null
                      ? `${summary.rankLuckDelta > 0 ? '+' : ''}${summary.rankLuckDelta.toFixed(2)}`
                      : '-'}
                  </div>
                  <div className="whitespace-nowrap text-[10px] text-slate-500 tabular-nums">
                    実 {formatDecimal(summary.actualAvgRank, 2)} / 期待{' '}
                    {formatDecimal(summary.expectedAvgRank, 2)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 sm:px-3">
                  <div className="whitespace-nowrap text-[11px] text-slate-400">非立直放銃率</div>
                  <div className="mt-0.5 whitespace-nowrap text-lg font-bold tabular-nums text-slate-100">
                    {formatPercent(summary.nonRiichiDealInRate)}
                  </div>
                  <div className="whitespace-nowrap text-[10px] text-slate-500">
                    立直中の放銃を除外
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4象限マップ + 2本の折れ線グラフ */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    運 × 実力 4象限マップ
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    中央の塗りつぶし（±{data.neutralThreshold}）は安定圏。灰色の点は期間内の
                    {data.bucketMode === 'match'
                      ? `各${data.matchStep ?? ''}戦区間`
                      : `各${granularity === 'day' ? '日' : granularity === 'week' ? '週' : '月'}`}
                    。
                  </p>
                </div>
              </div>
              <EChart option={quadrantOption} height={360} />
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    実力スコア・運スコア 推移
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    帯（±{data.neutralThreshold}）が安定圏。
                    {data.bucketMode === 'match' && data.matchStep
                      ? `${data.matchStep}戦ごとの推移から好不調の原因を追跡できます。`
                      : '2本の乖離から好不調の原因を追跡できます。'}
                  </p>
                </div>
              </div>
              <EChart option={trendOption} height={360} />
            </div>
          </div>

          {/* 要因ブレイクダウン */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <FactorList
              title="実力・内容スコアの主な要因"
              accentClass="text-sky-300"
              factors={summary.skillFactors}
            />
            <FactorList
              title="運・展開スコアの主な要因"
              accentClass="text-amber-300"
              factors={summary.luckFactors}
            />
          </div>
        </>
      )}
    </div>
  );
}
