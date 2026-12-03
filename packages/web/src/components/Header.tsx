import { BarChart3, Flag, GitCompareArrows, RefreshCw, Scale, TrendingUp } from 'lucide-react';
import { GAME_TYPE_META } from '@majsoul-tracker/shared';
import type { GameType, SyncStatusResponse } from '@majsoul-tracker/shared';
import { formatIsoToJst } from '../lib/format.js';

export type ActiveTab = 'dashboard' | 'compare' | 'trends' | 'luckSkill';

interface HeaderProps {
  readonly gameType: GameType;
  readonly enabledGameTypes: readonly GameType[];
  readonly onChangeGameType: (gt: GameType) => void;
  readonly activeTab: ActiveTab;
  readonly onChangeTab: (tab: ActiveTab) => void;
  readonly milestoneCount: number;
  readonly onOpenMilestones: () => void;
  readonly syncStatus: SyncStatusResponse | null;
  readonly isSyncing: boolean;
  readonly onTriggerSync: () => void;
}

export function Header({
  gameType,
  enabledGameTypes,
  onChangeGameType,
  activeTab,
  onChangeTab,
  milestoneCount,
  onOpenMilestones,
  syncStatus,
  isSyncing,
  onTriggerSync,
}: HeaderProps) {
  const latestLog = syncStatus?.latestByGameType[gameType] ?? null;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0d1117]/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        {/* 左側: ロゴ + ルール切替タブ */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-sm font-bold text-emerald-400 ring-1 ring-emerald-500/30">
              雀
            </span>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-100">
                majsoul-tracker
              </h1>
              <p className="text-[11px] text-slate-400">
                初期{GAME_TYPE_META[gameType].initialScore.toLocaleString()}点 / 基準平均順位{' '}
                {GAME_TYPE_META[gameType].baseAvgRank.toFixed(2)}
              </p>
            </div>
          </div>

          <div className="inline-flex rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
            {(['pl3', 'pl4'] as const).map((gt) => {
              const active = gameType === gt;
              const enabled = enabledGameTypes.includes(gt);
              return (
                <button
                  key={gt}
                  type="button"
                  onClick={() => onChangeGameType(gt)}
                  className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                    active
                      ? gt === 'pl3'
                        ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                        : 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  } ${!enabled ? 'opacity-60' : ''}`}
                >
                  {GAME_TYPE_META[gt].label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 中央: 画面ナビゲーション */}
        <nav className="flex items-center gap-1 rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800">
          <button
            type="button"
            onClick={() => onChangeTab('dashboard')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'dashboard'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            ダッシュボード
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('compare')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'compare'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitCompareArrows className="h-3.5 w-3.5" />
            期間比較
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('trends')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'trends'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            時系列トレンド
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('luckSkill')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'luckSkill'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Scale className="h-3.5 w-3.5" />
            運・実力分析
          </button>
        </nav>

        {/* 右側: マイルストーン + 同期ステータス */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenMilestones}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-amber-500/50 hover:text-amber-200"
          >
            <Flag className="h-3.5 w-3.5 text-amber-400" />
            マイルストーン
            <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 tabular-nums">
              {milestoneCount}
            </span>
          </button>

          <div className="hidden text-right text-[11px] leading-tight text-slate-400 sm:block">
            <div>最終同期 ({GAME_TYPE_META[gameType].label})</div>
            <div className="tabular-nums text-slate-300">
              {formatIsoToJst(latestLog?.executedAt)}
            </div>
          </div>

          <button
            type="button"
            disabled={isSyncing || syncStatus?.isRunning}
            onClick={onTriggerSync}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? '同期中...' : '今すぐ同期'}
          </button>
        </div>
      </div>
    </header>
  );
}
