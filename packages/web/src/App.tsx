import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getModesForGameType, MODE_IDS_BY_GAME_TYPE } from '@majsoul-tracker/shared';
import type {
  CollectorJobSnapshot,
  ConfigResponse,
  GameType,
  LevelDistributionSnapshot,
  MatchesResponse,
  Milestone,
  ModeId,
  OverviewResponse,
  PlayerSummary,
  StyleShiftsResponse,
  StyleShiftSuggestion,
  SyncStatusResponse,
} from '@majsoul-tracker/shared';
import {
  cancelCurrentJob,
  createMilestone,
  fetchConfig,
  fetchCurrentJob,
  fetchLevelStatistics,
  fetchMatches,
  fetchMilestones,
  fetchOverview,
  fetchPlayers,
  fetchStyleShifts,
  fetchSyncStatus,
  runManualSync,
} from './lib/api.js';
import {
  createEnumParser,
  parseDateString,
  parsePositiveInt,
  readStorage,
  usePersistedState,
  writeStorage,
} from './lib/storage.js';
import {
  ALL_MODE_SLOTS,
  buildModeSelectionScopeKey,
  buildModeSignature,
  buildRangeScopeKey,
  buildViewToggleScopeKey,
  DEFAULT_FILTER_SCOPE_SETTINGS,
  getPlayerScopeKey,
  isModeSlot,
  modeIdsToSlots,
  parseFilterScopeSettings,
  scopedStorageKey,
  slotsToModeIds,
} from './lib/filterScope.js';
import type { FilterScopeSettings, ModeSlot } from './lib/filterScope.js';
import { resolveEffectiveSelectedModes } from './lib/modeFilter.js';
import { CompareView } from './components/CompareView.js';
import { DashboardView } from './components/DashboardView.js';
import { ExportModal } from './components/ExportModal.js';
import { GlobalFilters } from './components/GlobalFilters.js';
import type { RangeMode } from './components/GlobalFilters.js';
import { Header } from './components/Header.js';
import type { ActiveTab } from './components/Header.js';
import { LuckSkillView } from './components/LuckSkillView.js';
import { MilestoneDrawer } from './components/MilestoneDrawer.js';
import { PlayerManagerModal } from './components/PlayerManagerModal.js';
import { SettingsDrawer } from './components/SettingsDrawer.js';
import { TrendsView } from './components/TrendsView.js';

const PAGE_LIMIT = 50;

const parseGameType = createEnumParser(['pl3', 'pl4'] as const);
const parseActiveTab = createEnumParser(['dashboard', 'compare', 'trends', 'luckSkill'] as const);
const parseRangeMode = createEnumParser(['date', 'count'] as const);

type SelectedModesByGameType = Partial<Record<GameType, readonly ModeId[]>>;
type StoredModeSlotsByScope = Readonly<Record<string, readonly ModeSlot[]>>;

type RangeFilterTab = 'dashboard' | 'trends' | 'luckSkill';

interface TabRangeFilter {
  readonly rangeMode: RangeMode;
  readonly from: string;
  readonly to: string;
  readonly recentMatches: number | null;
  readonly skipMatches: number;
}

type RangeFiltersByTab = Readonly<Record<RangeFilterTab, TabRangeFilter>>;
type StoredRangeFiltersByScope = Readonly<Record<string, TabRangeFilter>>;

const DEFAULT_TAB_RANGE_FILTER: TabRangeFilter = {
  rangeMode: 'date',
  from: '',
  to: '',
  recentMatches: 100,
  skipMatches: 0,
};

const RANGE_FILTER_TABS: readonly RangeFilterTab[] = ['dashboard', 'trends', 'luckSkill'];

function isRangeFilterTab(tab: ActiveTab): tab is RangeFilterTab {
  return tab === 'dashboard' || tab === 'trends' || tab === 'luckSkill';
}

function readLegacyGlobalRangeFilter(): TabRangeFilter {
  return {
    rangeMode: readStorage('global.rangeMode', parseRangeMode) ?? 'date',
    from: readStorage('global.from', parseDateString) ?? '',
    to: readStorage('global.to', parseDateString) ?? '',
    recentMatches: readStorage('global.recentMatches', parsePositiveInt) ?? 100,
    skipMatches: 0,
  };
}

function parseNonNegativeInt(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    return undefined;
  }
  return raw;
}

function parseTabRangeFilter(raw: unknown): TabRangeFilter | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const rangeMode = parseRangeMode(obj.rangeMode);
  const from = parseDateString(obj.from);
  const to = parseDateString(obj.to);
  const recentMatches = obj.recentMatches === null ? null : parsePositiveInt(obj.recentMatches);
  const skipMatches = obj.skipMatches === undefined ? 0 : parseNonNegativeInt(obj.skipMatches);
  if (
    rangeMode === undefined ||
    from === undefined ||
    to === undefined ||
    recentMatches === undefined ||
    skipMatches === undefined
  ) {
    return undefined;
  }
  return { rangeMode, from, to, recentMatches, skipMatches };
}

function parseRangeFiltersByTab(raw: unknown): Partial<RangeFiltersByTab> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const result: Partial<Record<RangeFilterTab, TabRangeFilter>> = {};
  for (const tab of RANGE_FILTER_TABS) {
    const parsed = parseTabRangeFilter(obj[tab]);
    if (parsed !== undefined) {
      result[tab] = parsed;
    }
  }
  return result;
}

function parseStoredRangeFiltersByScope(raw: unknown): StoredRangeFiltersByScope | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const result: Record<string, TabRangeFilter> = {};
  for (const [k, v] of Object.entries(obj)) {
    const parsed = parseTabRangeFilter(v);
    if (parsed !== undefined) {
      result[k] = parsed;
    }
  }
  return result;
}

function parseSelectedModesByGameType(raw: unknown): SelectedModesByGameType | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const result: Partial<Record<GameType, readonly ModeId[]>> = {};
  for (const gt of ['pl3', 'pl4'] as const) {
    const entry = obj[gt];
    if (!Array.isArray(entry)) continue;
    const allowed = MODE_IDS_BY_GAME_TYPE[gt];
    const valid = [
      ...new Set(
        entry.filter((m): m is ModeId => typeof m === 'number' && allowed.includes(m as ModeId)),
      ),
    ];
    if (valid.length > 0) {
      result[gt] = valid;
    }
  }
  return result;
}

function parseStoredModeSlotsByScope(raw: unknown): StoredModeSlotsByScope | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const result: Record<string, readonly ModeSlot[]> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!Array.isArray(v)) continue;
    const valid = [...new Set(v.filter(isModeSlot))];
    if (valid.length > 0) {
      result[k] = valid;
    }
  }
  return result;
}

function readPlayerIdFromUrl(): number | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('player');
    if (!raw || !/^\d+$/.test(raw.trim())) {
      return null;
    }
    const num = Number(raw.trim());
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

function writePlayerIdToUrl(playerId: number | null): void {
  try {
    const url = new URL(window.location.href);
    if (playerId === null) {
      url.searchParams.delete('player');
    } else {
      url.searchParams.set('player', String(playerId));
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // ignore URL update failures
  }
}

export default function App() {
  const [players, setPlayers] = useState<readonly PlayerSummary[]>([]);
  const [selfPlayerId, setSelfPlayerId] = useState<number | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<number | null>(() =>
    readPlayerIdFromUrl(),
  );
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const userSelectedGameTypeRef = useRef(false);
  const [gameType, setGameType] = useState<GameType>(
    () => readStorage('gameType', parseGameType) ?? 'pl3',
  );
  const [activeTab, setActiveTab] = usePersistedState<ActiveTab>(
    'activeTab',
    'dashboard',
    parseActiveTab,
  );

  const [filterScope, setFilterScope] = usePersistedState<FilterScopeSettings>(
    'settings.filterScope',
    DEFAULT_FILTER_SCOPE_SETTINGS,
    parseFilterScopeSettings,
  );

  const [legacyRangeFiltersByTab] = useState<Partial<RangeFiltersByTab>>(() => {
    const byTab = readStorage('global.rangeFiltersByTab', parseRangeFiltersByTab);
    if (byTab) return byTab;
    const legacy = readLegacyGlobalRangeFilter();
    return {
      dashboard: { ...legacy },
      trends: { ...legacy },
      luckSkill: { ...legacy },
    };
  });

  const [legacySelectedModesByGameType] = useState<SelectedModesByGameType>(
    () => readStorage('global.selectedModes', parseSelectedModesByGameType) ?? {},
  );

  const [storedRangeFiltersByScope, setStoredRangeFiltersByScope] =
    usePersistedState<StoredRangeFiltersByScope>(
      'global.rangeFiltersByScope',
      {},
      parseStoredRangeFiltersByScope,
    );

  const [storedModeSlotsByScope, setStoredModeSlotsByScope] =
    usePersistedState<StoredModeSlotsByScope>(
      'global.selectedModesByScope',
      {},
      parseStoredModeSlotsByScope,
    );

  const [pageOffset, setPageOffset] = useState(0);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [matches, setMatches] = useState<MatchesResponse | null>(null);
  const [styleShifts, setStyleShifts] = useState<StyleShiftsResponse | null>(null);
  const [levelDistByGameType, setLevelDistByGameType] = useState<
    Partial<Record<GameType, LevelDistributionSnapshot | null>>
  >({});
  const [compareResetKey, setCompareResetKey] = useState(0);
  const [milestones, setMilestones] = useState<readonly Milestone[]>([]);
  const [allMilestones, setAllMilestones] = useState<readonly Milestone[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [milestoneDrawerOpen, setMilestoneDrawerOpen] = useState(false);
  const [playerManagerOpen, setPlayerManagerOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeJob, setActiveJob] = useState<CollectorJobSnapshot | null>(null);
  const lastHandledJobIdRef = useRef<string | null>(null);
  const exportContainerRef = useRef<HTMLDivElement | null>(null);

  const activePlayerId: number | null = useMemo(() => {
    if (selectedPlayerId !== null && selfPlayerId !== null && selectedPlayerId === selfPlayerId) {
      return null;
    }
    return selectedPlayerId;
  }, [selectedPlayerId, selfPlayerId]);

  const activePlayer = useMemo<PlayerSummary | null>(() => {
    if (players.length === 0) return null;
    const targetId = activePlayerId ?? selfPlayerId;
    return players.find((p) => p.playerId === targetId) ?? players[0] ?? null;
  }, [players, activePlayerId, selfPlayerId]);

  const targetPlayerId = activePlayerId ?? selfPlayerId;
  const playerKey = getPlayerScopeKey(activePlayerId);
  const currentRangeTab: RangeFilterTab = isRangeFilterTab(activeTab) ? activeTab : 'dashboard';

  const currentPlayedModes = useMemo<readonly ModeId[] | undefined>(() => {
    if (!config) return undefined;
    if (targetPlayerId !== null && config.playerId !== targetPlayerId) {
      return undefined;
    }
    return config.playedModes[gameType];
  }, [config, targetPlayerId, gameType]);

  const resolveRawModesForTab = useCallback(
    (tab: ActiveTab): readonly ModeId[] => {
      const modeKey = buildModeSelectionScopeKey(filterScope, { tab, gameType, playerKey });
      const storedSlots = storedModeSlotsByScope[modeKey];
      if (storedSlots && storedSlots.length > 0) {
        const mapped = slotsToModeIds(gameType, storedSlots);
        if (mapped.length > 0) {
          return mapped;
        }
      }
      return legacySelectedModesByGameType[gameType] ?? MODE_IDS_BY_GAME_TYPE[gameType];
    },
    [filterScope, gameType, playerKey, storedModeSlotsByScope, legacySelectedModesByGameType],
  );

  const modeScopeKey = useMemo(
    () => buildModeSelectionScopeKey(filterScope, { tab: activeTab, gameType, playerKey }),
    [filterScope, activeTab, gameType, playerKey],
  );

  const rawSelectedModes = useMemo(
    () => resolveRawModesForTab(activeTab),
    [resolveRawModesForTab, activeTab],
  );

  const selectedModes = useMemo(
    () => resolveEffectiveSelectedModes(rawSelectedModes, currentPlayedModes),
    [rawSelectedModes, currentPlayedModes],
  );

  const modeSignature = useMemo(
    () => buildModeSignature(selectedModes, currentPlayedModes),
    [selectedModes, currentPlayedModes],
  );

  const dashboardRangeScopeKey = useMemo(
    () =>
      buildRangeScopeKey(filterScope, {
        tab: 'dashboard',
        gameType,
        modeSignature,
        playerKey,
      }),
    [filterScope, gameType, modeSignature, playerKey],
  );

  const trendsRangeScopeKey = useMemo(
    () =>
      buildRangeScopeKey(filterScope, {
        tab: 'trends',
        gameType,
        modeSignature,
        playerKey,
      }),
    [filterScope, gameType, modeSignature, playerKey],
  );

  const luckSkillRangeScopeKey = useMemo(
    () =>
      buildRangeScopeKey(filterScope, {
        tab: 'luckSkill',
        gameType,
        modeSignature,
        playerKey,
      }),
    [filterScope, gameType, modeSignature, playerKey],
  );

  const rangeScopeKeysByTab = useMemo<Readonly<Record<RangeFilterTab, string>>>(
    () => ({
      dashboard: dashboardRangeScopeKey,
      trends: trendsRangeScopeKey,
      luckSkill: luckSkillRangeScopeKey,
    }),
    [dashboardRangeScopeKey, trendsRangeScopeKey, luckSkillRangeScopeKey],
  );

  const rangeFiltersByTab = useMemo<RangeFiltersByTab>(() => {
    const resolveFor = (tab: RangeFilterTab): TabRangeFilter =>
      storedRangeFiltersByScope[rangeScopeKeysByTab[tab]] ??
      legacyRangeFiltersByTab[tab] ??
      DEFAULT_TAB_RANGE_FILTER;
    return {
      dashboard: resolveFor('dashboard'),
      trends: resolveFor('trends'),
      luckSkill: resolveFor('luckSkill'),
    };
  }, [storedRangeFiltersByScope, rangeScopeKeysByTab, legacyRangeFiltersByTab]);

  const dashboardRange = rangeFiltersByTab.dashboard;
  const trendsRange = rangeFiltersByTab.trends;
  const luckSkillRange = rangeFiltersByTab.luckSkill;
  const currentRange = rangeFiltersByTab[currentRangeTab];
  const currentRangeScopeKey = rangeScopeKeysByTab[currentRangeTab];

  const viewToggleScopeKey = useMemo(
    () => buildViewToggleScopeKey(filterScope, { gameType, modeSignature, playerKey }),
    [filterScope, gameType, modeSignature, playerKey],
  );

  const exportMetadataBase = useMemo(() => {
    let rangeLabel = '';
    if (activeTab !== 'compare') {
      if (currentRange.rangeMode === 'count') {
        if (currentRange.recentMatches === null) {
          rangeLabel = '全期間';
        } else if (currentRange.skipMatches > 0) {
          rangeLabel = `最新から${currentRange.skipMatches}戦前までの${currentRange.recentMatches}戦`;
        } else {
          rangeLabel = `直近${currentRange.recentMatches}戦`;
        }
      } else if (currentRange.from || currentRange.to) {
        rangeLabel = `${currentRange.from || '開始'} 〜 ${currentRange.to || '現在'}`;
      } else {
        rangeLabel = '全期間';
      }
    }

    const modeDefs = getModesForGameType(gameType);
    const availableModeIds =
      currentPlayedModes !== undefined && currentPlayedModes.length > 0
        ? currentPlayedModes
        : modeDefs.map((m) => m.id);
    const allSelected =
      selectedModes.length === 0 ||
      (availableModeIds.length > 0 &&
        availableModeIds.every((id) => selectedModes.includes(id)));
    const modesLabel = allSelected
      ? '全卓'
      : modeDefs
          .filter((m) => selectedModes.includes(m.id))
          .map((m) => m.label)
          .join(' / ');

    return {
      tab: activeTab,
      gameType,
      playerName: activePlayer?.name ?? '',
      playerId: activePlayer?.playerId ?? null,
      rangeLabel,
      modesLabel,
    };
  }, [activeTab, currentRange, gameType, selectedModes, currentPlayedModes, activePlayer]);

  const applyPlayersResponse = useCallback((res: { selfPlayerId: number; players: readonly PlayerSummary[] }) => {
    setSelfPlayerId(res.selfPlayerId);
    setPlayers(res.players);
    setSelectedPlayerId((prev) => {
      if (prev === null) return null;
      if (prev === res.selfPlayerId) {
        writePlayerIdToUrl(null);
        return null;
      }
      const exists = res.players.some((p) => p.playerId === prev);
      if (!exists) {
        writePlayerIdToUrl(null);
        return null;
      }
      return prev;
    });
  }, []);

  const refreshPlayers = useCallback(async () => {
    try {
      const res = await fetchPlayers();
      applyPlayersResponse(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [applyPlayersResponse]);

  // プレイヤー一覧ロード
  useEffect(() => {
    let active = true;
    fetchPlayers()
      .then((res) => {
        if (!active) return;
        applyPlayersResponse(res);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [applyPlayersResponse]);

  // 設定＆同期ステータスロード（プレイヤー切替時にも再取得）
  useEffect(() => {
    let active = true;
    Promise.all([fetchConfig(activePlayerId), fetchSyncStatus(activePlayerId)])
      .then(([cfg, status]) => {
        if (!active) return;
        setConfig(cfg);
        if (
          !userSelectedGameTypeRef.current &&
          readStorage('gameType', parseGameType) === undefined
        ) {
          setGameType(cfg.defaultGameType);
        }
        setSyncStatus(status);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        if (activePlayerId !== null) {
          void refreshPlayers();
        }
      });
    return () => {
      active = false;
    };
  }, [activePlayerId, refreshPlayers]);

  const [refreshTick, setRefreshTick] = useState(0);

  // 初回の実行中ジョブ確認
  useEffect(() => {
    let active = true;
    fetchCurrentJob()
      .then((res) => {
        if (!active) return;
        if (res.active) {
          setActiveJob(res.active);
        }
      })
      .catch(() => {
        // ignore initial job poll errors
      });
    return () => {
      active = false;
    };
  }, []);

  // バックフィル等ジョブ実行中の定期ポーリング
  const activeJobId = activeJob?.id ?? null;
  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      fetchCurrentJob()
        .then((res) => {
          if (cancelled) return;
          if (res.active) {
            setActiveJob(res.active);
            return;
          }
          setActiveJob(null);
          const finished = res.lastFinished;
          if (finished && lastHandledJobIdRef.current !== finished.id) {
            lastHandledJobIdRef.current = finished.id;
            const summary =
              finished.results.length > 0
                ? finished.results
                    .map((r) => `${r.gameType === 'pl3' ? '三麻' : '四麻'}: ${r.message}`)
                    .join(' / ')
                : (finished.errorMessage ?? finished.status);
            const label =
              finished.status === 'cancelled'
                ? 'データ取得中断'
                : finished.status === 'completed'
                  ? 'データ取得完了'
                  : 'データ取得終了';
            setSyncBanner(`${label} (ID: ${finished.playerId}) — ${summary}`);
            void refreshPlayers();
            void Promise.all([fetchConfig(activePlayerId), fetchSyncStatus(activePlayerId)])
              .then(([cfg, status]) => {
                if (cancelled) return;
                setConfig(cfg);
                setSyncStatus(status);
              })
              .catch(() => {
                // ignore transient refresh failure
              });
            setRefreshTick((t) => t + 1);
          }
        })
        .catch(() => {
          // ignore transient polling failure
        });
    }, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobId, activePlayerId, refreshPlayers]);

  const levelDistribution = levelDistByGameType[gameType] ?? null;

  useEffect(() => {
    if (Object.prototype.hasOwnProperty.call(levelDistByGameType, gameType)) {
      return;
    }
    let cancelled = false;
    void fetchLevelStatistics(gameType)
      .then((res) => {
        if (cancelled) return;
        setLevelDistByGameType((prev) => ({ ...prev, [gameType]: res.snapshot }));
      })
      .catch(() => {
        if (cancelled) return;
        setLevelDistByGameType((prev) => ({ ...prev, [gameType]: null }));
      });
    return () => {
      cancelled = true;
    };
  }, [gameType, levelDistByGameType]);

  const handleCancelJob = useCallback(async () => {
    try {
      const updated = await cancelCurrentJob();
      setActiveJob(updated);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const loadMilestones = useCallback(async (gt: GameType, pid: number | null) => {
    const [scoped, all] = await Promise.all([
      fetchMilestones(gt, pid),
      fetchMilestones(undefined, pid),
    ]);
    setMilestones(scoped.items);
    setAllMilestones(all.items);
  }, []);

  const handleCompareStyleShift = useCallback(
    (suggestion: StyleShiftSuggestion) => {
      const compareRawModes = resolveRawModesForTab('compare');
      const compareEffectiveModes = resolveEffectiveSelectedModes(
        compareRawModes,
        currentPlayedModes,
      );
      const compareModeSignature = buildModeSignature(compareEffectiveModes, currentPlayedModes);
      const compareScopeKey = buildViewToggleScopeKey(filterScope, {
        gameType,
        modeSignature: compareModeSignature,
        playerKey,
      });
      writeStorage(scopedStorageKey('compare.mode', compareScopeKey), 'date');
      writeStorage(scopedStorageKey('compare.fromA', compareScopeKey), suggestion.beforeFrom);
      writeStorage(scopedStorageKey('compare.toA', compareScopeKey), suggestion.beforeTo);
      writeStorage(scopedStorageKey('compare.fromB', compareScopeKey), suggestion.afterFrom);
      writeStorage(scopedStorageKey('compare.toB', compareScopeKey), suggestion.afterTo);
      setCompareResetKey((k) => k + 1);
      setActiveTab('compare');
    },
    [
      currentPlayedModes,
      filterScope,
      gameType,
      playerKey,
      resolveRawModesForTab,
      setActiveTab,
    ],
  );

  const handleCreateMilestoneFromStyleShift = useCallback(
    async (suggestion: StyleShiftSuggestion) => {
      const prefix = suggestion.kind === 'shift' ? '打ち方変化' : '一時的変化';
      const title = `${prefix}（${suggestion.headline}）`.slice(0, 120);
      const periodLine =
        suggestion.kind === 'anomaly' && suggestion.endDateJst
          ? `対象期間: ${suggestion.dateJst} 〜 ${suggestion.endDateJst}`
          : `変化基準日: ${suggestion.dateJst}〜`;
      const details = suggestion.metrics
        .map(
          (m) =>
            `${m.label}: ${(m.before * 100).toFixed(1)}% → ${(m.after * 100).toFixed(1)}% (${m.diff >= 0 ? '+' : ''}${(m.diff * 100).toFixed(1)}%)`,
        )
        .join('\n');
      const memo = `${periodLine}\n${details}${
        suggestion.startingShantenNote ? '\n※配牌差（起手向聴）の影響あり' : ''
      }`;
      await createMilestone(
        {
          gameType,
          dateJst: suggestion.dateJst,
          title,
          memo,
        },
        activePlayerId,
      );
      await loadMilestones(gameType, activePlayerId);
    },
    [gameType, activePlayerId, loadMilestones],
  );

  const dashboardFrom = dashboardRange.rangeMode === 'date' ? dashboardRange.from : '';
  const dashboardTo = dashboardRange.rangeMode === 'date' ? dashboardRange.to : '';
  const dashboardRecent = dashboardRange.rangeMode === 'count' ? dashboardRange.recentMatches : null;
  const dashboardSkip = dashboardRange.rangeMode === 'count' ? dashboardRange.skipMatches : 0;
  const trendsFrom = trendsRange.rangeMode === 'date' ? trendsRange.from : '';
  const trendsTo = trendsRange.rangeMode === 'date' ? trendsRange.to : '';
  const trendsRecent = trendsRange.rangeMode === 'count' ? trendsRange.recentMatches : null;
  const trendsSkip = trendsRange.rangeMode === 'count' ? trendsRange.skipMatches : 0;
  const luckSkillFrom = luckSkillRange.rangeMode === 'date' ? luckSkillRange.from : '';
  const luckSkillTo = luckSkillRange.rangeMode === 'date' ? luckSkillRange.to : '';
  const luckSkillRecent = luckSkillRange.rangeMode === 'count' ? luckSkillRange.recentMatches : null;
  const luckSkillSkip = luckSkillRange.rangeMode === 'count' ? luckSkillRange.skipMatches : 0;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchOverview({
        playerId: activePlayerId,
        gameType,
        from: dashboardFrom,
        to: dashboardTo,
        recent: dashboardRecent,
        skip: dashboardSkip,
        modeIds: selectedModes,
      }),
      fetchMatches({
        playerId: activePlayerId,
        gameType,
        from: dashboardFrom,
        to: dashboardTo,
        recent: dashboardRecent,
        skip: dashboardSkip,
        modeIds: selectedModes,
        limit: PAGE_LIMIT,
        offset: pageOffset,
      }),
      fetchStyleShifts({
        playerId: activePlayerId,
        gameType,
        from: dashboardFrom,
        to: dashboardTo,
        recent: dashboardRecent,
        skip: dashboardSkip,
        modeIds: selectedModes,
      }),
    ])
      .then(([ov, mt, shifts]) => {
        if (cancelled) return;
        setOverview(ov);
        setMatches(mt);
        setStyleShifts(shifts);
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
  }, [
    activePlayerId,
    gameType,
    dashboardFrom,
    dashboardTo,
    dashboardRecent,
    dashboardSkip,
    selectedModes,
    pageOffset,
    refreshTick,
  ]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchMilestones(gameType, activePlayerId),
      fetchMilestones(undefined, activePlayerId),
    ])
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
  }, [gameType, activePlayerId]);

  const handleChangePlayer = (nextPlayerId: number) => {
    const isSelf = selfPlayerId !== null && nextPlayerId === selfPlayerId;
    const nextSelected = isSelf ? null : nextPlayerId;
    setSelectedPlayerId(nextSelected);
    writePlayerIdToUrl(nextSelected);
    setPageOffset(0);
    setSyncBanner(null);
    setError(null);
    // プレイヤー間で範囲を同期している場合のみ、データ期間差に備えて日付範囲とオフセットをリセットする
    if (!filterScope.separateByPlayer) {
      setStoredRangeFiltersByScope((prev) => {
        const next: Record<string, TabRangeFilter> = { ...prev };
        for (const tab of RANGE_FILTER_TABS) {
          const scopeKey = rangeScopeKeysByTab[tab];
          const base = prev[scopeKey] ?? rangeFiltersByTab[tab];
          next[scopeKey] = { ...base, from: '', to: '', skipMatches: 0 };
        }
        return next;
      });
    }
  };

  const handleChangeGameType = (nextGt: GameType) => {
    userSelectedGameTypeRef.current = true;
    writeStorage('gameType', nextGt);
    setGameType(nextGt);
    setPageOffset(0);
  };

  const handleChangeFilterScope = useCallback(
    (nextScope: FilterScopeSettings) => {
      const nextModeKey = buildModeSelectionScopeKey(nextScope, {
        tab: activeTab,
        gameType,
        playerKey,
      });
      const currentSlots = modeIdsToSlots(rawSelectedModes);
      setStoredModeSlotsByScope((prev) => {
        if (prev[nextModeKey] !== undefined) return prev;
        return {
          ...prev,
          [nextModeKey]: currentSlots.length > 0 ? currentSlots : ALL_MODE_SLOTS,
        };
      });

      const nextRangeKey = buildRangeScopeKey(nextScope, {
        tab: currentRangeTab,
        gameType,
        modeSignature,
        playerKey,
      });
      setStoredRangeFiltersByScope((prev) => {
        if (prev[nextRangeKey] !== undefined) return prev;
        return { ...prev, [nextRangeKey]: currentRange };
      });

      setFilterScope(nextScope);
      setPageOffset(0);
    },
    [
      activeTab,
      currentRange,
      currentRangeTab,
      gameType,
      modeSignature,
      playerKey,
      rawSelectedModes,
      setFilterScope,
      setStoredModeSlotsByScope,
      setStoredRangeFiltersByScope,
    ],
  );

  const handleResetFilterScope = useCallback(() => {
    handleChangeFilterScope(DEFAULT_FILTER_SCOPE_SETTINGS);
  }, [handleChangeFilterScope]);

  const updateCurrentTabRange = (updater: (prev: TabRangeFilter) => TabRangeFilter) => {
    setStoredRangeFiltersByScope((prev) => {
      const base = prev[currentRangeScopeKey] ?? currentRange;
      return {
        ...prev,
        [currentRangeScopeKey]: updater(base),
      };
    });
    if (currentRangeTab === 'dashboard' || !filterScope.separateByTab) {
      setPageOffset(0);
    }
  };

  const handleChangeRangeMode = (nextMode: RangeMode) => {
    updateCurrentTabRange((prev) => ({ ...prev, rangeMode: nextMode, skipMatches: 0 }));
  };

  const handleChangeRange = (nextFrom: string, nextTo: string) => {
    updateCurrentTabRange((prev) => ({ ...prev, from: nextFrom, to: nextTo, skipMatches: 0 }));
  };

  const handleChangeRecentMatches = (count: number | null) => {
    updateCurrentTabRange((prev) => ({ ...prev, recentMatches: count, skipMatches: 0 }));
  };

  const handleResetSkipMatches = () => {
    updateCurrentTabRange((prev) => ({ ...prev, skipMatches: 0 }));
  };

  const handleApplyDateRangeToAllTabs = useCallback(
    (nextFrom: string, nextTo: string) => {
      setStoredRangeFiltersByScope((prev) => {
        const next: Record<string, TabRangeFilter> = { ...prev };
        for (const tab of RANGE_FILTER_TABS) {
          const scopeKey = rangeScopeKeysByTab[tab];
          const base = prev[scopeKey] ?? rangeFiltersByTab[tab];
          next[scopeKey] = {
            ...base,
            rangeMode: 'date',
            from: nextFrom,
            to: nextTo,
            skipMatches: 0,
          };
        }
        return next;
      });
      setPageOffset(0);
    },
    [rangeFiltersByTab, rangeScopeKeysByTab, setStoredRangeFiltersByScope],
  );

  const handleApplyMatchCountRangeToAllTabs = useCallback(
    (nextRecent: number | null, nextSkip: number) => {
      setStoredRangeFiltersByScope((prev) => {
        const next: Record<string, TabRangeFilter> = { ...prev };
        for (const tab of RANGE_FILTER_TABS) {
          const scopeKey = rangeScopeKeysByTab[tab];
          const base = prev[scopeKey] ?? rangeFiltersByTab[tab];
          next[scopeKey] = {
            ...base,
            rangeMode: 'count',
            recentMatches: nextRecent,
            skipMatches: nextSkip,
          };
        }
        return next;
      });
      setPageOffset(0);
    },
    [rangeFiltersByTab, rangeScopeKeysByTab, setStoredRangeFiltersByScope],
  );

  const isDashboardRangeFiltered =
    dashboardRange.rangeMode === 'count'
      ? dashboardRange.recentMatches !== null || dashboardRange.skipMatches > 0
      : dashboardRange.from !== '' || dashboardRange.to !== '';

  const handleChangeModes = (nextModes: readonly ModeId[]) => {
    const slots = modeIdsToSlots(nextModes);
    setStoredModeSlotsByScope((prev) => ({
      ...prev,
      [modeScopeKey]: slots.length > 0 ? slots : ALL_MODE_SLOTS,
    }));
    setPageOffset(0);
  };

  const handleTriggerSync = async () => {
    setIsSyncing(true);
    setSyncBanner(null);
    setError(null);
    try {
      const res = await runManualSync(undefined, activePlayerId);
      const summary = res.results
        .map((r) => `${r.gameType === 'pl3' ? '三麻' : '四麻'}: ${r.message}`)
        .join(' / ');
      setSyncBanner(summary);
      const [cfg, status] = await Promise.all([
        fetchConfig(activePlayerId),
        fetchSyncStatus(activePlayerId),
      ]);
      setConfig(cfg);
      setSyncStatus(status);
      void refreshPlayers();
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0d1117] text-slate-100">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-30 bg-[#0d1117]"
        style={{ height: 'env(safe-area-inset-top, 0px)' }}
      />
      <Header
        players={players}
        activePlayerId={activePlayer?.playerId ?? null}
        onChangePlayer={handleChangePlayer}
        onRefreshPlayers={() => void refreshPlayers()}
        onOpenPlayerManager={() => {
          void refreshPlayers();
          setPlayerManagerOpen(true);
        }}
        gameType={gameType}
        currentRank={config?.currentRanks[gameType] ?? null}
        levelDistribution={levelDistribution}
        enabledGameTypes={config?.enabledGameTypes ?? ['pl3', 'pl4']}
        onChangeGameType={handleChangeGameType}
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        milestoneCount={allMilestones.length}
        onOpenMilestones={() => setMilestoneDrawerOpen(true)}
        onOpenExport={() => setExportModalOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        syncStatus={syncStatus}
        isSyncing={isSyncing || activeJob !== null}
        onTriggerSync={handleTriggerSync}
      />

      <main
        className="mx-auto max-w-7xl space-y-4 py-5"
        style={{
          paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))',
          paddingRight: 'calc(1rem + env(safe-area-inset-right, 0px))',
          paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        {activeJob && (
          <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[11px] font-semibold text-sky-200">
                  バックグラウンド取得中
                </span>
                <span className="font-medium tabular-nums">ID: {activeJob.playerId}</span>
                <span className="text-sky-200/90">
                  {activeJob.progress?.message ?? 'APIへ接続中...'}
                </span>
              </div>
              <button
                type="button"
                disabled={activeJob.cancelRequested}
                onClick={() => void handleCancelJob()}
                className="rounded border border-rose-400/50 bg-rose-500/20 px-2.5 py-1 text-[11px] font-medium text-rose-100 transition hover:bg-rose-500/30 disabled:opacity-50"
              >
                {activeJob.cancelRequested ? '中断中...' : '中断する'}
              </button>
            </div>
            {activeJob.progress && activeJob.progress.totalDays > 0 && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-sky-400 transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (activeJob.progress.processedDays / activeJob.progress.totalDays) * 100,
                      ),
                    )}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {activePlayer && !activePlayer.isSelf && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-500/40 bg-violet-500/10 px-4 py-2 text-xs text-violet-200">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-violet-500/25 px-1.5 py-0.5 text-[11px] font-semibold text-violet-200">
                他プレイヤー閲覧中
              </span>
              <span className="font-semibold text-slate-100">
                {activePlayer.name || `ID: ${activePlayer.playerId}`}
              </span>
              <span className="text-violet-300/80 tabular-nums">(ID: {activePlayer.playerId})</span>
              {activePlayer.memo && (
                <span className="text-slate-300">— {activePlayer.memo}</span>
              )}
            </div>
            {selfPlayerId !== null && (
              <button
                type="button"
                onClick={() => handleChangePlayer(selfPlayerId)}
                className="rounded border border-violet-400/40 bg-violet-500/20 px-2.5 py-1 text-[11px] font-medium text-violet-100 transition hover:bg-violet-500/30"
              >
                自分のデータに戻る
              </button>
            )}
          </div>
        )}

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
          key={currentRangeScopeKey}
          gameType={gameType}
          rangeMode={currentRange.rangeMode}
          onChangeRangeMode={handleChangeRangeMode}
          from={currentRange.from}
          to={currentRange.to}
          onChangeRange={handleChangeRange}
          recentMatches={currentRange.recentMatches}
          skipMatches={currentRange.skipMatches}
          onChangeRecentMatches={handleChangeRecentMatches}
          onResetSkipMatches={handleResetSkipMatches}
          selectedModes={selectedModes}
          playedModes={currentPlayedModes}
          onChangeModes={handleChangeModes}
          milestones={milestones}
          showDateRange={activeTab !== 'compare'}
        />

        <div ref={exportContainerRef} className="space-y-4">
          {activeTab === 'dashboard' && (
            <DashboardView
              gameType={gameType}
              overview={overview}
              matches={matches}
              styleShifts={styleShifts}
              milestones={milestones}
              currentRank={config?.currentRanks[gameType] ?? null}
              levelDistribution={levelDistribution}
              playedModes={currentPlayedModes}
              storageScopeKey={viewToggleScopeKey}
              loading={loading}
              pageOffset={pageOffset}
              pageLimit={PAGE_LIMIT}
              onChangePageOffset={setPageOffset}
              rangeMode={dashboardRange.rangeMode}
              skipMatches={dashboardSkip}
              isRangeFiltered={isDashboardRangeFiltered}
              onApplyDateRange={handleApplyDateRangeToAllTabs}
              onApplyMatchCountRange={handleApplyMatchCountRangeToAllTabs}
              onCompareStyleShift={handleCompareStyleShift}
              onCreateMilestoneFromStyleShift={handleCreateMilestoneFromStyleShift}
            />
          )}

          {activeTab === 'compare' && (
            <CompareView
              key={compareResetKey}
              playerId={activePlayerId}
              gameType={gameType}
              selectedModes={selectedModes}
              milestones={milestones}
              minDate={config?.dateRanges[gameType].minDate ?? null}
              maxDate={config?.dateRanges[gameType].maxDate ?? null}
              levelDistribution={levelDistribution}
              storageScopeKey={viewToggleScopeKey}
              refreshTick={refreshTick}
            />
          )}

          {activeTab === 'trends' && (
            <TrendsView
              playerId={activePlayerId}
              gameType={gameType}
              from={trendsFrom}
              to={trendsTo}
              recent={trendsRecent}
              skip={trendsSkip}
              selectedModes={selectedModes}
              milestones={milestones}
              storageScopeKey={viewToggleScopeKey}
              refreshTick={refreshTick}
            />
          )}

          {activeTab === 'luckSkill' && (
            <LuckSkillView
              playerId={activePlayerId}
              gameType={gameType}
              rangeMode={luckSkillRange.rangeMode}
              from={luckSkillFrom}
              to={luckSkillTo}
              recent={luckSkillRecent}
              skip={luckSkillSkip}
              selectedModes={selectedModes}
              milestones={milestones}
              storageScopeKey={viewToggleScopeKey}
              refreshTick={refreshTick}
            />
          )}
        </div>
      </main>

      <ExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        getExportTarget={() => exportContainerRef.current}
        metadataBase={exportMetadataBase}
      />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        filterScope={filterScope}
        onChangeFilterScope={handleChangeFilterScope}
        onResetFilterScope={handleResetFilterScope}
      />

      <MilestoneDrawer
        open={milestoneDrawerOpen}
        onClose={() => setMilestoneDrawerOpen(false)}
        playerId={activePlayerId}
        currentGameType={gameType}
        milestones={allMilestones}
        onChanged={() => void loadMilestones(gameType, activePlayerId)}
      />

      <PlayerManagerModal
        open={playerManagerOpen}
        onClose={() => setPlayerManagerOpen(false)}
        players={players}
        activePlayerId={activePlayer?.playerId ?? null}
        enabledGameTypes={config?.enabledGameTypes ?? ['pl3', 'pl4']}
        activeJob={activeJob}
        onSelectPlayer={handleChangePlayer}
        onPlayersChanged={refreshPlayers}
        onJobStarted={(snapshot) => setActiveJob(snapshot)}
        onCancelJob={handleCancelJob}
      />
    </div>
  );
}
