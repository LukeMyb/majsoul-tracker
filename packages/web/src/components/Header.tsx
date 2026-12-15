import {
  Activity,
  BarChart3,
  Download,
  Flag,
  GitCompareArrows,
  RefreshCw,
  Scale,
  Settings,
  User,
  Users,
} from 'lucide-react';
import { computeRankTopPercent, formatTopPercent, GAME_TYPE_META } from '@majsoul-tracker/shared';
import type {
  CurrentRankStatus,
  GameType,
  LevelDistributionSnapshot,
  PlayerSummary,
  SyncStatusResponse,
} from '@majsoul-tracker/shared';
import appIconUrl from '../assets/app-icon-64.png?inline';
import { formatIsoToJst } from '../lib/format.js';
import { getLevelBarStyle, getLevelDotStyle } from '../lib/rankChart.js';
import { RankLabel } from './RankLabel.js';

export type ActiveTab = 'dashboard' | 'compare' | 'trends' | 'luckSkill';

interface HeaderProps {
  readonly players: readonly PlayerSummary[];
  readonly activePlayerId: number | null;
  readonly onChangePlayer: (playerId: number) => void;
  readonly onRefreshPlayers: () => void;
  readonly onOpenPlayerManager: () => void;
  readonly gameType: GameType;
  readonly currentRank?: CurrentRankStatus | null;
  readonly levelDistribution?: LevelDistributionSnapshot | null;
  readonly enabledGameTypes: readonly GameType[];
  readonly onChangeGameType: (gt: GameType) => void;
  readonly activeTab: ActiveTab;
  readonly onChangeTab: (tab: ActiveTab) => void;
  readonly milestoneCount: number;
  readonly onOpenMilestones: () => void;
  readonly onOpenExport: () => void;
  readonly onOpenSettings: () => void;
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
  levelDistribution = null,
  enabledGameTypes,
  onChangeGameType,
  activeTab,
  onChangeTab,
  milestoneCount,
  onOpenMilestones,
  onOpenExport,
  onOpenSettings,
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
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-4 sm:py-3">
        {/* ロゴ + 段位 */}
        <div className="order-1 flex min-w-0 items-center gap-2">
          <img
            src={appIconUrl}
            alt="majsoul-tracker"
            className="h-7 w-7 shrink-0 rounded-lg object-cover shadow-sm ring-1 ring-white/15 sm:h-8 sm:w-8"
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold tracking-tight text-slate-100 sm:text-base">
              majsoul-tracker
            </h1>
            {currentRank ? (() => {
              const rankTopPct = computeRankTopPercent(
                levelDistribution,
                currentRank.level,
                currentRank.progress,
              );
              const rankTopLabel = formatTopPercent(rankTopPct?.topPercent);
              const rankBaseTitle = currentRank.isKonten
                ? `現在段位: ${currentRank.levelLabel}`
                : `現在段位: ${currentRank.levelLabel} (${currentRank.currentPt.toLocaleString('ja-JP')} / ${currentRank.maxPt.toLocaleString('ja-JP')} pt・昇段まであと ${currentRank.remainingPt.toLocaleString('ja-JP')} pt)`;
              const rankTitle =
                rankTopPct && rankTopLabel
                  ? `${rankBaseTitle} / ${rankTopLabel}（牌譜屋 全サーバー ${rankTopPct.totalPlayers.toLocaleString('ja-JP')}人基準）`
                  : rankBaseTitle;
              return (
                <div
                  className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] tabular-nums"
                  title={rankTitle}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={getLevelDotStyle(currentRank.level)}
                  />
                  <RankLabel level={currentRank.level} className="font-bold">
                    {currentRank.levelLabel}
                  </RankLabel>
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
                            ...getLevelBarStyle(currentRank.level),
                          }}
                        />
                      </span>
                    </>
                  )}
                  {rankTopLabel && (
                    <span className="hidden rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-slate-700/80 md:inline-block">
                      {rankTopLabel}
                    </span>
                  )}
                </div>
              );
            })() : (
              <p className="truncate text-[11px] text-slate-400">
                初期{GAME_TYPE_META[gameType].initialScore.toLocaleString()}点 / 基準{' '}
                {GAME_TYPE_META[gameType].baseAvgRank.toFixed(2)}
              </p>
            )}
          </div>
        </div>

        {/* ルール切替 + プレイヤー切替 */}
        <div className="order-3 flex w-full items-center gap-2 sm:w-auto lg:order-2">
          <div className="inline-flex shrink-0 rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800 sm:p-1">
            {(['pl3', 'pl4'] as const).map((gt) => {
              const active = gameType === gt;
              const enabled = enabledGameTypes.includes(gt);
              return (
                <button
                  key={gt}
                  type="button"
                  onClick={() => onChangeGameType(gt)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition sm:px-3 ${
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
            <div className="flex min-w-0 flex-1 items-center gap-1 sm:flex-initial">
              <div
                className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition sm:flex-initial ${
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
                  className="w-full min-w-0 cursor-pointer bg-transparent pr-1 text-xs font-medium text-inherit outline-none sm:max-w-[200px] [&>option]:bg-slate-900 [&>option]:text-slate-100"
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
                aria-label="プレイヤー追加・管理"
                onClick={onOpenPlayerManager}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-medium text-slate-300 transition hover:border-violet-500/50 hover:text-violet-200"
              >
                <Users className="h-3.5 w-3.5" />
                <span className="hidden md:inline">管理</span>
              </button>
            </div>
          )}
        </div>

        {/* 中央: 画面ナビゲーション */}
        <nav className="order-4 grid w-full grid-cols-4 gap-1 rounded-lg bg-slate-900 p-1 ring-1 ring-slate-800 sm:inline-flex sm:w-auto sm:items-center lg:order-3">
          <button
            type="button"
            onClick={() => onChangeTab('dashboard')}
            className={`inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[11px] font-medium transition sm:gap-1.5 sm:px-3 sm:text-xs ${
              activeTab === 'dashboard'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">戦績</span>
            <span className="hidden sm:inline">ダッシュボード</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('compare')}
            className={`inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[11px] font-medium transition sm:gap-1.5 sm:px-3 sm:text-xs ${
              activeTab === 'compare'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitCompareArrows className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">比較</span>
            <span className="hidden sm:inline">期間比較</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('trends')}
            className={`inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[11px] font-medium transition sm:gap-1.5 sm:px-3 sm:text-xs ${
              activeTab === 'trends'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">稼働</span>
            <span className="hidden sm:inline">稼働・コンディション</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('luckSkill')}
            className={`inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[11px] font-medium transition sm:gap-1.5 sm:px-3 sm:text-xs ${
              activeTab === 'luckSkill'
                ? 'bg-slate-800 text-slate-100 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Scale className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">運実力</span>
            <span className="hidden sm:inline">運・実力分析</span>
          </button>
        </nav>

        {/* 右側: マイルストーン + エクスポート + 同期ステータス + 設定 */}
        <div className="order-2 ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2 lg:order-4">
          <button
            type="button"
            onClick={onOpenMilestones}
            title="マイルストーン管理"
            aria-label={`マイルストーン管理 (${milestoneCount}件)`}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:border-amber-500/50 hover:text-amber-200 sm:gap-1.5 sm:px-3"
          >
            <Flag className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="hidden sm:inline">マイルストーン</span>
            <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 tabular-nums">
              {milestoneCount}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenExport}
            title="現在のタブの戦績を PNG / HTML でエクスポート"
            aria-label="エクスポート"
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:text-sky-200 sm:px-3"
          >
            <Download className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span className="hidden sm:inline">エクスポート</span>
          </button>

          <div className="hidden text-right text-[11px] leading-tight text-slate-400 xl:block">
            <div className="whitespace-nowrap">最終同期 ({GAME_TYPE_META[gameType].label})</div>
            <div className="whitespace-nowrap tabular-nums text-slate-300">
              {formatIsoToJst(latestLog?.executedAt)}
            </div>
          </div>

          <button
            type="button"
            disabled={isSyncing || syncStatus?.isRunning}
            onClick={onTriggerSync}
            title={
              latestLog?.executedAt
                ? `今すぐ同期（最終同期: ${formatIsoToJst(latestLog.executedAt)}）`
                : '今すぐ同期'
            }
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 sm:gap-1.5 sm:px-3"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            <span className="sm:hidden">{isSyncing ? '同期中' : '同期'}</span>
            <span className="hidden sm:inline">{isSyncing ? '同期中...' : '今すぐ同期'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="設定"
            aria-label="設定"
            className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
          >
            <Settings className="h-4 w-4 shrink-0" />
          </button>
        </div>
      </div>
    </header>
  );
}
