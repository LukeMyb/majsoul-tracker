import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts';
import { GAME_TYPE_META } from '@majsoul-tracker/shared';
import type {
  GameType,
  Milestone,
  ModeId,
  TrendGranularity,
  TrendsResponse,
} from '@majsoul-tracker/shared';
import { fetchTrends } from '../lib/api.js';
import { createEnumParser, usePersistedState } from '../lib/storage.js';
import { EChart } from './EChart.js';

const parseGranularity = createEnumParser(['day', 'week', 'month'] as const);

interface TrendsViewProps {
  readonly playerId: number | null;
  readonly gameType: GameType;
  readonly from: string;
  readonly to: string;
  readonly recent: number | null;
  readonly skip?: number | null;
  readonly selectedModes: readonly ModeId[];
  readonly milestones: readonly Milestone[];
}

function toRatePct(v: number | null, roundCount: number): number | null {
  if (v !== null) return Number((v * 100).toFixed(2));
  return roundCount > 0 ? 0 : null;
}

function toRound(v: number | null): number | null {
  return v !== null ? Math.round(v) : null;
}

function resolveMilestoneBucketIndex(
  buckets: readonly string[],
  dateJst: string,
  granularity: TrendGranularity,
): number {
  const targetKey = granularity === 'month' ? dateJst.slice(0, 7) : dateJst;
  return buckets.findIndex((b) => b >= targetKey);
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
}: TrendsViewProps) {
  const [granularity, setGranularity] = usePersistedState<TrendGranularity>(
    'trends.granularity',
    'day',
    parseGranularity,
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
  }, [playerId, gameType, from, to, recent, skip, selectedModes, granularity]);

  const meta = GAME_TYPE_META[gameType];

  const { rankOption, ratesOption, scoresOption } = useMemo<{
    rankOption: EChartsCoreOption;
    ratesOption: EChartsCoreOption;
    scoresOption: EChartsCoreOption;
  }>(() => {
    const points = data?.points ?? [];
    const buckets = points.map((p) => p.bucket);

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

    const commonTooltip = {
      trigger: 'axis',
      backgroundColor: '#161b22',
      borderColor: '#30363d',
      textStyle: { color: '#e6edf3', fontSize: 12 },
    };

    const commonLegend = {
      top: 0,
      right: 12,
      textStyle: { color: '#94a3b8', fontSize: 11 },
    };

    const rankOpt: EChartsCoreOption = {
      backgroundColor: 'transparent',
      tooltip: commonTooltip,
      legend: {
        top: 0,
        left: 'center',
        textStyle: { color: '#94a3b8', fontSize: 11 },
      },
      grid: { left: 48, right: 48, top: 46, bottom: 32 },
      xAxis: {
        type: 'category',
        data: buckets,
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#94a3b8', fontSize: 11 },
      },
      yAxis: [
        {
          type: 'value',
          name: '平均順位',
          nameGap: 14,
          nameTextStyle: { color: '#94a3b8', fontSize: 11 },
          inverse: true,
          min: 1,
          max: meta.playerCount,
          axisLabel: { color: '#94a3b8', fontSize: 11 },
          splitLine: { lineStyle: { color: '#1e293b' } },
        },
        {
          type: 'value',
          name: '対局数',
          nameGap: 14,
          nameTextStyle: { color: '#64748b', fontSize: 11 },
          min: 0,
          axisLabel: { color: '#64748b', fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: '対局数',
          type: 'bar',
          yAxisIndex: 1,
          data: points.map((p) => p.matchCount),
          itemStyle: { color: 'rgba(100, 116, 139, 0.28)', borderRadius: [3, 3, 0, 0] },
          barMaxWidth: 28,
        },
        {
          name: '平均順位',
          type: 'line',
          yAxisIndex: 0,
          data: points.map((p) => (p.avgRank !== null ? Number(p.avgRank.toFixed(3)) : null)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2.5, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          markLine: {
            symbol: ['none', 'none'],
            data: [
              {
                yAxis: meta.baseAvgRank,
                lineStyle: { color: '#64748b', type: 'dashed' },
                label: {
                  formatter: `基準 ${meta.baseAvgRank.toFixed(2)}`,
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

    const ratesOpt: EChartsCoreOption = {
      backgroundColor: 'transparent',
      tooltip: {
        ...commonTooltip,
        valueFormatter: (val: unknown) => (val === null || val === undefined ? '—' : `${val}%`),
      },
      legend: commonLegend,
      grid: { left: 48, right: 20, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        data: buckets,
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#94a3b8', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#94a3b8', fontSize: 11, formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#1e293b' } },
      },
      series: [
        {
          name: '和了率',
          type: 'line',
          data: points.map((p) => toRatePct(p.winRate, p.roundCount)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          markLine: {
            symbol: ['none', 'none'],
            data: milestoneLines,
          },
        },
        {
          name: '放銃率',
          type: 'line',
          data: points.map((p) => toRatePct(p.dealInRate, p.roundCount)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2, color: '#f43f5e' },
          itemStyle: { color: '#f43f5e' },
        },
        {
          name: '立直率',
          type: 'line',
          data: points.map((p) => toRatePct(p.riichiRate, p.roundCount)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2, color: '#38bdf8' },
          itemStyle: { color: '#38bdf8' },
        },
        {
          name: '副露率',
          type: 'line',
          data: points.map((p) => toRatePct(p.callRate, p.roundCount)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2, color: '#a78bfa' },
          itemStyle: { color: '#a78bfa' },
        },
      ],
    };

    const scoresOpt: EChartsCoreOption = {
      backgroundColor: 'transparent',
      tooltip: commonTooltip,
      legend: commonLegend,
      grid: { left: 56, right: 20, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        data: buckets,
        axisLine: { lineStyle: { color: '#334155' } },
        axisLabel: { color: '#94a3b8', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: '#94a3b8', fontSize: 11 },
        splitLine: { lineStyle: { color: '#1e293b' } },
      },
      series: [
        {
          name: '平均打点',
          type: 'line',
          data: points.map((p) => toRound(p.avgWinScore)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          markLine: {
            symbol: ['none', 'none'],
            data: milestoneLines,
          },
        },
        {
          name: '平均放銃点',
          type: 'line',
          data: points.map((p) => toRound(p.avgDealInScore)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2, color: '#f43f5e' },
          itemStyle: { color: '#f43f5e' },
        },
        {
          name: '調整打点効率',
          type: 'line',
          data: points.map((p) => toRound(p.netPointEfficiency)),
          smooth: false,
          connectNulls: true,
          lineStyle: { width: 2, color: '#fbbf24' },
          itemStyle: { color: '#fbbf24' },
        },
      ],
    };

    return { rankOption: rankOpt, ratesOption: ratesOpt, scoresOption: scoresOpt };
  }, [data, milestones, granularity, meta.playerCount, meta.baseAvgRank]);

  return (
    <div className="space-y-5">
      {/* 粒度切替ヘッダー */}
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#161b22] px-4 py-3">
        <h2 className="text-sm font-semibold text-slate-200">
          時系列トレンド（{meta.label}）
        </h2>
        <div className="inline-flex rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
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
              className={`rounded-md px-3 py-1 text-xs font-medium transition ${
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
          トレンドデータを読み込み中...
        </div>
      ) : (data?.points.length ?? 0) === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#161b22] p-12 text-center text-sm text-slate-500">
          対象期間のデータがありません
        </div>
      ) : (
        <>
          <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
            <h3 className="mb-2 text-xs font-semibold text-slate-300">平均順位 & 対局数</h3>
            <EChart option={rankOption} height={280} />
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
            <h3 className="mb-2 text-xs font-semibold text-slate-300">
              主要率トレンド（和了率・放銃率・立直率・副露率）
            </h3>
            <EChart option={ratesOption} height={280} />
          </section>

          <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
            <h3 className="mb-2 text-xs font-semibold text-slate-300">
              打点・効率トレンド（平均打点・平均放銃点・調整打点効率）
            </h3>
            <EChart option={scoresOption} height={280} />
          </section>
        </>
      )}
    </div>
  );
}
