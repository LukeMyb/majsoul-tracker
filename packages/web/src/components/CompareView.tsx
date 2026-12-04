import { useEffect, useState } from 'react';
import { ArrowRight, Flag } from 'lucide-react';
import { daysAgoJst, GAME_TYPE_META, todayJst } from '@majsoul-tracker/shared';
import type {
  CompareResponse,
  GameType,
  Milestone,
  ModeId,
} from '@majsoul-tracker/shared';
import { fetchCompare } from '../lib/api.js';
import {
  formatDecimal,
  formatInteger,
  formatPercent,
  formatSignedDecimal,
  formatSignedInteger,
  formatSignedPercent,
} from '../lib/format.js';
import { EXTENDED_STAT_CATEGORIES } from '../lib/statsCatalog.js';
import type { BetterDirection, MetricFormat } from '../lib/statsCatalog.js';
import {
  createEnumParser,
  parseBoolean,
  parseDateString,
  parsePositiveInt,
  usePersistedState,
} from '../lib/storage.js';

interface CompareViewProps {
  readonly playerId: number | null;
  readonly gameType: GameType;
  readonly selectedModes: readonly ModeId[];
  readonly milestones: readonly Milestone[];
  readonly minDate: string | null;
  readonly maxDate: string | null;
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

export function CompareView({
  playerId,
  gameType,
  selectedModes,
  milestones,
  minDate,
  maxDate,
}: CompareViewProps) {
  const today = maxDate ?? todayJst();
  const [compareMode, setCompareMode] = usePersistedState<CompareMode>(
    'compare.mode',
    'date',
    parseCompareMode,
  );
  const [fromA, setFromA] = usePersistedState<string>(
    'compare.fromA',
    () => minDate ?? daysAgoJst(59),
    parseDateString,
  );
  const [toA, setToA] = usePersistedState<string>(
    'compare.toA',
    () => daysAgoJst(15),
    parseDateString,
  );
  const [fromB, setFromB] = usePersistedState<string>(
    'compare.fromB',
    () => daysAgoJst(14),
    parseDateString,
  );
  const [toB, setToB] = usePersistedState<string>('compare.toB', () => today, parseDateString);

  const [countA, setCountA] = usePersistedState<number>('compare.countA', 100, parsePositiveInt);
  const [countAInput, setCountAInput] = useState<string>(() => String(countA));
  const [allBeforeA, setAllBeforeA] = usePersistedState<boolean>(
    'compare.allBeforeA',
    false,
    parseBoolean,
  );
  const [countB, setCountB] = usePersistedState<number>('compare.countB', 100, parsePositiveInt);
  const [countBInput, setCountBInput] = useState<string>(() => String(countB));

  const [data, setData] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
            skipA: countB,
            recentB: countB,
            skipB: 0,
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
    countB,
    selectedModes,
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
    setCountBInput(String(nextCountB));
    if (nextCountA === null) {
      setAllBeforeA(true);
    } else {
      setAllBeforeA(false);
      setCountA(nextCountA);
      setCountAInput(String(nextCountA));
    }
  };

  const meta = GAME_TYPE_META[gameType];
  const basicA = data?.periodA.overview.basic;
  const basicB = data?.periodB.overview.basic;
  const basicDiff = data?.diff.basic;
  const extA = data?.periodA.overview.extended;
  const extB = data?.periodB.overview.extended;
  const extDiff = data?.diff.extended;

  const basicRows: Array<{
    label: string;
    a: string;
    b: string;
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
      <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-200">
              期間比較（Before / After）— {meta.label}
            </h2>
            <div className="inline-flex rounded-md bg-slate-900 p-0.5 ring-1 ring-slate-800">
              <button
                type="button"
                onClick={() => setCompareMode('date')}
                className={`rounded px-2.5 py-0.5 text-[11px] font-medium transition ${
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
                className={`rounded px-2.5 py-0.5 text-[11px] font-medium transition ${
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
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1">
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
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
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
                <div className="flex items-center gap-1.5">
                  <Flag className="h-3.5 w-3.5 text-amber-400" />
                  <select
                    aria-label="マイルストーン前後で比較"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) applyMilestoneSplit(e.target.value);
                    }}
                    className="rounded-md border border-amber-500/40 bg-slate-900 px-2.5 py-1 text-xs text-amber-300 focus:border-amber-400 focus:outline-none"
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
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { label: '直近50戦 vs 前50戦', b: 50, a: 50 },
                  { label: '直近100戦 vs 前100戦', b: 100, a: 100 },
                  { label: '直近200戦 vs 前200戦', b: 200, a: 200 },
                  { label: '直近100戦 vs それ以前すべて', b: 100, a: null },
                ] as const
              ).map((preset) => {
                const active =
                  countB === preset.b &&
                  (preset.a === null ? allBeforeA : !allBeforeA && countA === preset.a);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyCountPreset(preset.b, preset.a)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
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
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={fromA}
                  onChange={(e) => setFromA(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-sky-500 focus:outline-none"
                />
                <span className="text-xs text-slate-500">〜</span>
                <input
                  type="date"
                  value={toA}
                  onChange={(e) => setToA(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-sky-500 focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                    <span>その前の</span>
                    <input
                      type="number"
                      min={1}
                      step={10}
                      disabled={allBeforeA}
                      value={countAInput}
                      onChange={(e) => {
                        setCountAInput(e.target.value);
                        const parsed = Number(e.target.value);
                        if (Number.isInteger(parsed) && parsed >= 1) {
                          setCountA(parsed);
                        }
                      }}
                      onBlur={() => {
                        const parsed = Number(countAInput);
                        if (!Number.isInteger(parsed) || parsed < 1) {
                          setCountAInput(String(countA));
                        }
                      }}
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
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={fromB}
                  onChange={(e) => setFromB(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-emerald-500 focus:outline-none"
                />
                <span className="text-xs text-slate-500">〜</span>
                <input
                  type="date"
                  value={toB}
                  onChange={(e) => setToB(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-emerald-500 focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-200">
                  <span>直近</span>
                  <input
                    type="number"
                    min={1}
                    step={10}
                    value={countBInput}
                    onChange={(e) => {
                      setCountBInput(e.target.value);
                      const parsed = Number(e.target.value);
                      if (Number.isInteger(parsed) && parsed >= 1) {
                        setCountB(parsed);
                      }
                    }}
                    onBlur={() => {
                      const parsed = Number(countBInput);
                      if (!Number.isInteger(parsed) || parsed < 1) {
                        setCountBInput(String(countB));
                      }
                    }}
                    className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-right text-xs text-slate-100 tabular-nums focus:border-emerald-500 focus:outline-none"
                  />
                  <span>戦</span>
                </label>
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
          <section className="rounded-xl border border-slate-800 bg-[#161b22] p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-200">基本戦績の比較</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 text-left font-medium">指標</th>
                    <th className="py-2 text-right font-medium">期間 A (Before)</th>
                    <th className="py-2 text-right font-medium">期間 B (After)</th>
                    <th className="py-2 text-right font-medium">差分 (B - A)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 tabular-nums">
                  {basicRows.map((row) => (
                    <tr key={row.label} className="hover:bg-slate-800/30">
                      <td className="py-2 text-slate-300">{row.label}</td>
                      <td className="py-2 text-right text-slate-300">{row.a}</td>
                      <td className="py-2 text-right font-medium text-slate-100">{row.b}</td>
                      <td className={`py-2 text-right ${row.diffColor}`}>{row.diffText}</td>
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
                className="rounded-xl border border-slate-800 bg-[#161b22] p-4"
              >
                <h3 className="mb-3 border-b border-slate-800 pb-2 text-xs font-semibold text-slate-300">
                  {category.title}
                </h3>
                <table className="w-full text-xs">
                  <thead className="text-[11px] text-slate-500">
                    <tr>
                      <th className="pb-1.5 text-left font-normal">指標</th>
                      <th className="pb-1.5 text-right font-normal">A</th>
                      <th className="pb-1.5 text-right font-normal">B</th>
                      <th className="pb-1.5 text-right font-normal">差分</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50 tabular-nums">
                    {category.items.map((item) => {
                      const valA = extA ? extA[item.key] : null;
                      const valB = extB ? extB[item.key] : null;
                      const diff = extDiff ? extDiff[item.key] : null;
                      return (
                        <tr key={item.key} className="hover:bg-slate-800/30">
                          <td className="py-1.5 text-slate-400">{item.label}</td>
                          <td className="py-1.5 text-right text-slate-300">
                            {formatVal(valA, item.format)}
                          </td>
                          <td className="py-1.5 text-right font-medium text-slate-100">
                            {formatVal(valB, item.format)}
                          </td>
                          <td
                            className={`py-1.5 text-right ${getDiffColorClass(diff, item.better)}`}
                          >
                            {formatDiffVal(diff, item.format)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
