import {
  Activity,
  BarChart3,
  Download,
  Flag,
  GitCompareArrows,
  RefreshCw,
  Scale,
  User,
  Users,
} from 'lucide-react';
import { GAME_TYPE_META } from '@majsoul-tracker/shared';
import type {
  CurrentRankStatus,
  GameType,
  PlayerSummary,
  SyncStatusResponse,
} from '@majsoul-tracker/shared';
import appIconUrl from '../assets/app-icon-64.png?inline';
import { formatIsoToJst } from '../lib/format.js';
import { getLevelColor } from '../lib/rankChart.js';

export type ActiveTab = 'dashboard' | 'compare' | 'trends' | 'luckSkill';

interface HeaderProps {
  readonly players: readonly PlayerSummary[];
  readonly activePlayerId: number | null;
  readonly onChangePlayer: (playerId: number) => void;
  readonly onRefreshPlayers: () => void;
  readonly onOpenPlayerManager: () => void;
  readonly gameType: GameType;
  readonly currentRank?: CurrentRankStatus | null;
  readonly enabledGameTypes: readonly GameType[];
  readonly onChangeGameType: (gt: GameType) => void;
  readonly activeTab: ActiveTab;
  readonly onChangeTab: (tab: ActiveTab) => void;
  readonly milestoneCount: number;
  readonly onOpenMilestones: () => void;
  readonly onOpenExport: () => void;
  readonly syncStatus: SyncStatusResponse | null;
  readonly isSyncing: boolean;
  readonly onTriggerSync: () => void;
}

function formatPlayerOptionLabel(p: PlayerSummary): string {
  const baseName = p.name || `ID:${p.playerId}`;
  const prefix = p.isSelf ? '自分: ' : '';
  return `${prefix}${baseName} (${p.playerId})`;
}

export function Header({
  players,
  activePlayerId,
  onChangePlayer,
  onRefreshPlayers,
  onOpenPlayerManager,
  gameType,
  currentRank = null,
  enabledGameTypes,
  onChangeGameType,
  activeTab,
  onChangeTab,
  milestoneCount,
  onOpenMilestones,
  onOpenExport,
  syncStatus,
  isSyncing,
  onTriggerSync,
}: HeaderProps) {
  const latestLog = syncStatus?.latestByGameType[gameType] ?? null;
  const activePlayer = players.find((p) => p.playerId === activePlayerId) ?? players[0] ?? null;
  const isViewingGuest = activePlayer !== null && !activePlayer.isSelf;

  return (
    <header
      className="sticky -top-px z-30 border-b border-slate-800 bg-[#0d1117]/95 backdrop-blur"
      style={{
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 1px)',
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        {/* 左側: ロゴ + ルール切替タブ */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <img
              src={appIconUrl}
              alt="majsoul-tracker"
              className="h-8 w-8 shrink-0 rounded-lg object-cover shadow-sm ring-1 ring-white/15"
            />
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-100">
                majsoul-tracker
              </h1>
              {currentRank ? (
                <div
                  className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums"
                  title={
                    currentRank.isKonten
                      ? `現在段位: ${currentRank.levelLabel}`
                      : `現在段位: ${currentRank.levelLabel} (${currentRank.currentPt.toLocaleString('ja-JP')} / ${currentRank.maxPt.toLocaleString('ja-JP')} pt・昇段まであと ${currentRank.remainingPt.toLocaleString('ja-JP')} pt)`
                  }
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: getLevelColor(currentRank.level) }}
                  />
                  <span
                    className="font-semibold"
                    style={{ color: getLevelColor(currentRank.level) }}
                  >
                    {currentRank.levelLabel}
                  </span>
                  {!currentRank.isKonten && (
                    <>
                      <span className="text-slate-300">
                        {currentRank.currentPt.toLocaleString('ja-JP')}
                        <span className="text-slate-500">
                          /{currentRank.maxPt.toLocaleString('ja-JP')}pt
                        </span>
                      </span>
                      <span className="hidden h-1.5 w-12 overflow-hidden rounded-full bg-slate-800 sm:inline-block">
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${Math.round(currentRank.progress * 100)}%`,
                            backgroundColor: getLevelColor(currentRank.level),
                          }}
                        />
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  初期{GAME_TYPE_META[gameType].initialScore.toLocaleString()}点 / 基準平均順位{' '}
                  {GAME_TYPE_META[gameType].baseAvgRank.toFixed(2)}
                </p>
              )}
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

          {players.length > 0 && (
            <div className="inline-flex items-center gap-1">
              <div
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition ${
                  isViewingGuest
                    ? 'border-violet-500/60 bg-violet-500/15 text-violet-200'
                    : 'border-slate-700 bg-slate-900 text-slate-200'
                }`}
              >
                <User
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isViewingGuest ? 'text-violet-300' : 'text-slate-400'
                  }`}
                />
                <select
                  aria-label="プレイヤー切替"
                  value={activePlayer?.playerId ?? ''}
                  onFocus={onRefreshPlayers}
                  onChange={(e) => {
                    const nextId = Number(e.target.value);
                    if (Number.isSafeInteger(nextId) && nextId > 0) {
                      onChangePlayer(nextId);
                    }
                  }}
                  className="max-w-[200px] cursor-pointer bg-transparent pr-1 text-xs font-medium text-inherit outline-none [&>option]:bg-slate-900 [&>option]:text-slate-100"
                >
                  {players.map((p) => (
                    <option key={p.playerId} value={p.playerId}>
                      {formatPlayerOptionLabel(p)}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                title="プレイヤー追加・管理"
                onClick={onOpenPlayerManager}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-medium text-slate-300 transition hover:border-violet-500/50 hover:text-violet-200"
              >
                <Users className="h-3.5 w-3.5" />
                <span className="hidden md:inline">管理</span>
              </button>
            </div>
          )}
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
            <Activity className="h-3.5 w-3.5" />
            稼働・コンディション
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

          <button
            type="button"
            onClick={onOpenExport}
            title="現在のタブの戦績を PNG / HTML でエクスポート"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200"
          >
            <Download className="h-3.5 w-3.5 text-sky-400" />
            エクスポート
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
