import { useCallback, useEffect, useState } from 'react';
import { MODE_IDS_BY_GAME_TYPE } from '@majsoul-tracker/shared';
import type {
  ConfigResponse,
  GameType,
  MatchesResponse,
  Milestone,
  ModeId,
  OverviewResponse,
  SyncStatusResponse,
} from '@majsoul-tracker/shared';
import {
  fetchConfig,
  fetchMatches,
  fetchMilestones,
  fetchOverview,
  fetchSyncStatus,
  runManualSync,
} from './lib/api.js';
import { CompareView } from './components/CompareView.js';
import { DashboardView } from './components/DashboardView.js';
import { GlobalFilters } from './components/GlobalFilters.js';
import type { RangeMode } from './components/GlobalFilters.js';
import { Header } from './components/Header.js';
import type { ActiveTab } from './components/Header.js';
import { MilestoneDrawer } from './components/MilestoneDrawer.js';
import { TrendsView } from './components/TrendsView.js';

const PAGE_LIMIT = 50;

export default function App() {
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [gameType, setGameType] = useState<GameType>('pl3');
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');

  const [rangeMode, setRangeMode] = useState<RangeMode>('date');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [recentMatches, setRecentMatches] = useState(100);
  const [selectedModes, setSelectedModes] = useState<readonly ModeId[]>(MODE_IDS_BY_GAME_TYPE.pl3);
  const [pageOffset, setPageOffset] = useState(0);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [matches, setMatches] = useState<MatchesResponse | null>(null);
  const [milestones, setMilestones] = useState<readonly Milestone[]>([]);
  const [allMilestones, setAllMilestones] = useState<readonly Milestone[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [milestoneDrawerOpen, setMilestoneDrawerOpen] = useState(false);

  // 初回設定ロード
  useEffect(() => {
    let active = true;
    Promise.all([fetchConfig(), fetchSyncStatus()])
      .then(([cfg, status]) => {
        if (!active) return;
        setConfig(cfg);
        setGameType(cfg.defaultGameType);
        setSelectedModes(MODE_IDS_BY_GAME_TYPE[cfg.defaultGameType]);
        setSyncStatus(status);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, []);

  const [refreshTick, setRefreshTick] = useState(0);

  const loadMilestones = useCallback(async (gt: GameType) => {
    const [scoped, all] = await Promise.all([fetchMilestones(gt), fetchMilestones()]);
    setMilestones(scoped.items);
    setAllMilestones(all.items);
  }, []);

  const activeRecent = rangeMode === 'count' ? recentMatches : null;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchOverview({ gameType, from, to, recent: activeRecent, modeIds: selectedModes }),
      fetchMatches({
        gameType,
        from,
        to,
        recent: activeRecent,
        modeIds: selectedModes,
        limit: PAGE_LIMIT,
        offset: pageOffset,
      }),
    ])
      .then(([ov, mt]) => {
        if (cancelled) return;
        setOverview(ov);
        setMatches(mt);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [gameType, from, to, activeRecent, selectedModes, pageOffset, refreshTick]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchMilestones(gameType), fetchMilestones()])
      .then(([scoped, all]) => {
        if (cancelled) return;
        setMilestones(scoped.items);
        setAllMilestones(all.items);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [gameType]);

  const handleChangeGameType = (nextGt: GameType) => {
    setGameType(nextGt);
    setSelectedModes(MODE_IDS_BY_GAME_TYPE[nextGt]);
    setPageOffset(0);
  };

  const handleChangeRangeMode = (nextMode: RangeMode) => {
    setRangeMode(nextMode);
    setPageOffset(0);
  };

  const handleChangeRange = (nextFrom: string, nextTo: string) => {
    setFrom(nextFrom);
    setTo(nextTo);
    setPageOffset(0);
  };

  const handleChangeRecentMatches = (count: number) => {
    setRecentMatches(count);
    setPageOffset(0);
  };

  const handleChangeModes = (nextModes: readonly ModeId[]) => {
    setSelectedModes(nextModes);
    setPageOffset(0);
  };

  const handleTriggerSync = async () => {
    setIsSyncing(true);
    setSyncBanner(null);
    setError(null);
    try {
      const res = await runManualSync();
      const summary = res.results
        .map((r) => `${r.gameType === 'pl3' ? '三麻' : '四麻'}: ${r.message}`)
        .join(' / ');
      setSyncBanner(summary);
      const [cfg, status] = await Promise.all([fetchConfig(), fetchSyncStatus()]);
      setConfig(cfg);
      setSyncStatus(status);
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0d1117] text-slate-100">
      <Header
        gameType={gameType}
        enabledGameTypes={config?.enabledGameTypes ?? ['pl3', 'pl4']}
        onChangeGameType={handleChangeGameType}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        milestoneCount={allMilestones.length}
        onOpenMilestones={() => setMilestoneDrawerOpen(true)}
        syncStatus={syncStatus}
        isSyncing={isSyncing}
        onTriggerSync={handleTriggerSync}
      />

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-5">
        {syncBanner && (
          <div className="flex items-center justify-between rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
            <span>同期結果: {syncBanner}</span>
            <button
              type="button"
              onClick={() => setSyncBanner(null)}
              className="text-emerald-300 hover:underline"
            >
              閉じる
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            エラー: {error}
          </div>
        )}

        <GlobalFilters
          gameType={gameType}
          rangeMode={rangeMode}
          onChangeRangeMode={handleChangeRangeMode}
          from={from}
          to={to}
          onChangeRange={handleChangeRange}
          recentMatches={recentMatches}
          onChangeRecentMatches={handleChangeRecentMatches}
          selectedModes={selectedModes}
          onChangeModes={handleChangeModes}
          milestones={milestones}
          showDateRange={activeTab !== 'compare'}
        />

        {activeTab === 'dashboard' && (
          <DashboardView
            gameType={gameType}
            overview={overview}
            matches={matches}
            milestones={milestones}
            loading={loading}
            pageOffset={pageOffset}
            pageLimit={PAGE_LIMIT}
            onChangePageOffset={setPageOffset}
          />
        )}

        {activeTab === 'compare' && (
          <CompareView
            gameType={gameType}
            selectedModes={selectedModes}
            milestones={milestones}
            minDate={config?.dateRanges[gameType].minDate ?? null}
            maxDate={config?.dateRanges[gameType].maxDate ?? null}
          />
        )}

        {activeTab === 'trends' && (
          <TrendsView
            gameType={gameType}
            from={from}
            to={to}
            recent={activeRecent}
            selectedModes={selectedModes}
            milestones={milestones}
          />
        )}
      </main>

      <MilestoneDrawer
        open={milestoneDrawerOpen}
        onClose={() => setMilestoneDrawerOpen(false)}
        currentGameType={gameType}
        milestones={allMilestones}
        onChanged={() => void loadMilestones(gameType)}
      />
    </div>
  );
}
