import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AmaeApiClient,
  openDatabase,
  PlayerDbManager,
  TrackerRepository,
} from '@majsoul-tracker/collector';
import type { AppConfig, SqliteDatabase } from '@majsoul-tracker/collector';
import type {
  CollectorJobSnapshot,
  CompareResponse,
  ConfigResponse,
  CurrentJobResponse,
  ExportSaveResponse,
  LevelStatisticsResponse,
  LuckSkillResponse,
  MatchesResponse,
  Milestone,
  MilestonesResponse,
  OverviewResponse,
  PlayersResponse,
  PlayerSummary,
  StyleShiftsResponse,
  SyncStatusResponse,
  TrendsResponse,
} from '@majsoul-tracker/shared';
import { createApp } from './app.js';

const mockConfig: AppConfig = {
  workspaceRoot: '.',
  amaeApiBaseUrl: 'https://example.com/api/v2',
  playerId: 106886568,
  enabledGameTypes: ['pl3', 'pl4'],
  defaultGameType: 'pl3',
  amaeApiKey: '',
  requestIntervalMs: 1500,
  dbPath: ':memory:',
  serverHost: '127.0.0.1',
  serverPort: 8812,
  webHost: '127.0.0.1',
  webPort: 3812,
};

describe('server REST API', () => {
  let db: SqliteDatabase;
  let repo: TrackerRepository;
  let tempPlayersDir: string;
  let dbManager: PlayerDbManager;

  beforeEach(() => {
    db = openDatabase(':memory:');
    repo = new TrackerRepository(db);
    tempPlayersDir = mkdtempSync(path.join(tmpdir(), 'majsoul-server-test-'));
    dbManager = new PlayerDbManager({
      selfPlayerId: mockConfig.playerId,
      selfDbPath: ':memory:',
      playersDir: tempPlayersDir,
      selfDb: db,
    });

    repo.upsertMatches([
      {
        uuid: 'u1',
        gameType: 'pl3',
        startTime: 1700000100,
        endTime: 1700000900,
        dateJst: '2026-11-01',
        modeId: 24,
        rank: 1,
        score: 52000,
        gradingScore: 180,
        rawJson: JSON.stringify({
          players: [{ accountId: 106886568, level: 20401 }],
        }),
      },
      {
        uuid: 'u2',
        gameType: 'pl3',
        startTime: 1700100100,
        endTime: 1700100900,
        dateJst: '2026-11-10',
        modeId: 24,
        rank: 3,
        score: -1000,
        gradingScore: -190,
        rawJson: JSON.stringify({
          players: [{ accountId: 106886568, level: 20402 }],
        }),
      },
      {
        uuid: 'u3',
        gameType: 'pl4',
        startTime: 1700200100,
        endTime: 1700200900,
        dateJst: '2026-11-05',
        modeId: 9,
        rank: 2,
        score: 31000,
        gradingScore: 40,
        rawJson: '{}',
      },
    ]);

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-11-01',
      modeId: 24,
      matchCount: 1,
      roundCount: 10,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [1, 0, 0],
        rank_avg_score: [52000, null, null],
        avg_rank: 1,
        negative_rate: 0,
        id: 106886568,
      }),
      extendedStatsJson: JSON.stringify({
        count: 10,
        和牌率: 0.4,
        放铳率: 0.1,
        立直率: 0.3,
        副露率: 0.2,
        平均打点: 8000,
      }),
      updatedAt: '2026-11-01T12:00:00.000Z',
    });

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-11-10',
      modeId: 24,
      matchCount: 1,
      roundCount: 10,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [0, 0, 1],
        rank_avg_score: [null, null, -1000],
        avg_rank: 3,
        negative_rate: 1,
        id: 106886568,
      }),
      extendedStatsJson: JSON.stringify({
        count: 10,
        和牌率: 0.2,
        放铳率: 0.2,
        立直率: 0.3,
        副露率: 0.1,
        平均打点: 5000,
      }),
      updatedAt: '2026-11-10T12:00:00.000Z',
    });
  });

  afterEach(() => {
    dbManager.close();
    db.close();
    rmSync(tempPlayersDir, { recursive: true, force: true });
  });

  function makeApp() {
    const client = new AmaeApiClient({
      baseUrl: mockConfig.amaeApiBaseUrl,
      playerId: mockConfig.playerId,
      requestIntervalMs: 1500,
    });
    return createApp({ config: mockConfig, dbManager, client });
  }

  it('GET /api/config returns defaultGameType, date ranges, and playedModes', async () => {
    const app = makeApp();
    const res = await app.request('/api/config');
    expect(res.status).toBe(200);
    const body = (await res.json()) as ConfigResponse;
    expect(body.defaultGameType).toBe('pl3');
    expect(body.dateRanges.pl3).toEqual({
      minDate: '2026-11-01',
      maxDate: '2026-11-10',
      matchCount: 2,
    });
    expect(body.dateRanges.pl4.matchCount).toBe(1);
    expect(body.playedModes).toEqual({
      pl3: [24],
      pl4: [9],
    });
  });

  it('GET /api/config returns empty playedModes for a player with no matches', async () => {
    const app = makeApp();
    const createRes = await app.request('/api/players', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ playerId: 77777777, name: 'Empty' }),
    });
    expect(createRes.status).toBe(201);

    const res = await app.request('/api/config?playerId=77777777');
    expect(res.status).toBe(200);
    const body = (await res.json()) as ConfigResponse;
    expect(body.playedModes).toEqual({
      pl3: [],
      pl4: [],
    });
  });

  it('GET /api/overview aggregates basic and extended stats', async () => {
    const app = makeApp();
    const res = await app.request('/api/overview?gameType=pl3&from=2026-11-01&to=2026-11-30');
    expect(res.status).toBe(200);
    const body = (await res.json()) as OverviewResponse;
    expect(body.basic.matchCount).toBe(2);
    expect(body.basic.avgRank).toBeCloseTo(2.0);
    expect(body.basic.bustRate).toBeCloseTo(0.5);
    expect(body.extended.roundCount).toBe(20);
    expect(body.extended.winRate).toBeCloseTo(0.3);
    expect(body.extended.avgWinScore).toBeCloseTo(7000);
  });

  it('GET /api/compare computes B - A diff', async () => {
    const app = makeApp();
    const res = await app.request(
      '/api/compare?gameType=pl3&fromA=2026-11-01&toA=2026-11-05&fromB=2026-11-06&toB=2026-11-15',
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as CompareResponse;
    expect(body.periodA.overview.basic.avgRank).toBeCloseTo(1.0);
    expect(body.periodB.overview.basic.avgRank).toBeCloseTo(3.0);
    expect(body.diff.basic.avgRank).toBeCloseTo(2.0);
    expect(body.diff.extended.winRate).toBeCloseTo(-0.2);
  });

  it('GET /api/trends groups by day and month and includes activity summary', async () => {
    const app = makeApp();
    const dayRes = await app.request('/api/trends?gameType=pl3&granularity=day');
    expect(dayRes.status).toBe(200);
    const dayBody = (await dayRes.json()) as TrendsResponse;
    expect(dayBody.points).toHaveLength(2);
    expect(dayBody.points[0]?.bucket).toBe('2026-11-01');
    expect(dayBody.points[0]?.rankCounts).toEqual([1, 0, 0]);
    expect(dayBody.points[0]?.totalGradingScore).toBe(180);
    expect(dayBody.activity.summary.totalMatches).toBe(2);
    expect(dayBody.activity.summary.activeDays).toBe(2);
    expect(dayBody.activity.summary.longestStreakDays).toBe(1);
    expect(dayBody.activity.byWeekday).toHaveLength(7);
    expect(dayBody.activity.byHour).toHaveLength(24);
    expect(dayBody.activity.byTimeSlot).toHaveLength(4);
    expect(dayBody.activity.byDailyGameOrder).toHaveLength(6);
    expect(dayBody.activity.overall.matchCount).toBe(2);
    expect(dayBody.activity.overall.roundCount).toBe(20);

    const monthRes = await app.request('/api/trends?gameType=pl3&granularity=month');
    expect(monthRes.status).toBe(200);
    const monthBody = (await monthRes.json()) as TrendsResponse;
    expect(monthBody.points).toHaveLength(1);
    expect(monthBody.points[0]?.bucket).toBe('2026-11');
    expect(monthBody.points[0]?.rankCounts).toEqual([1, 0, 1]);
  });

  it('GET /api/trends hydrates activity buckets with match_stats (nonRiichiDealInRate and netPointEfficiency)', async () => {
    repo.upsertMatchStats({
      uuid: 'u1',
      gameType: 'pl3',
      dateJst: '2026-11-01',
      modeId: 24,
      roundCount: 10,
      extendedStatsJson: JSON.stringify({
        count: 10,
        和牌率: 0.4,
        放铳率: 0.2,
        放铳时立直率: 0.5,
        净打点效率: 1500,
        打点效率: 2500,
        铳点损失: 1000,
        立直率: 0.3,
        副露率: 0.2,
      }),
      updatedAt: '2026-11-01T12:00:00.000Z',
    });
    repo.upsertMatchStats({
      uuid: 'u2',
      gameType: 'pl3',
      dateJst: '2026-11-10',
      modeId: 24,
      roundCount: 10,
      extendedStatsJson: JSON.stringify({
        count: 10,
        和牌率: 0.2,
        放铳率: 0.3,
        放铳时立直率: null,
        净打点效率: -500,
        打点效率: 1000,
        铳点损失: 1500,
        立直率: 0.2,
        副露率: 0.4,
      }),
      updatedAt: '2026-11-10T12:00:00.000Z',
    });

    const app = makeApp();
    const res = await app.request('/api/trends?gameType=pl3&granularity=day');
    expect(res.status).toBe(200);
    const body = (await res.json()) as TrendsResponse;
    // overall: 20局、非立直放銃 = 1 + 3 = 4回 -> 20%、調整打点効率 = (1500 - 500) / 2 = 500
    expect(body.activity.overall.roundCount).toBe(20);
    expect(body.activity.overall.nonRiichiDealInRate).toBeCloseTo(0.2);
    expect(body.activity.overall.netPointEfficiency).toBeCloseTo(500);
    expect(body.activity.byDailyGameOrder[0]?.nonRiichiDealInRate).toBeCloseTo(0.2);
    expect(body.activity.byDailyGameOrder[0]?.netPointEfficiency).toBeCloseTo(500);
  });

  it('GET /api/matches returns paged items with paifuUrl and ascending series', async () => {
    const app = makeApp();
    const res = await app.request('/api/matches?gameType=pl3&limit=1&offset=0');
    expect(res.status).toBe(200);
    const body = (await res.json()) as MatchesResponse;
    expect(body.total).toBe(2);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.uuid).toBe('u2');
    expect(body.items[0]?.paifuUrl).toBe('https://game.mahjongsoul.com/?paifu=u2');
    expect(body.series).toHaveLength(2);
    expect(body.series[0]?.uuid).toBe('u1');
    expect(body.series[0]?.level).toBe(20401);
    expect(body.series[0]?.levelPt).toBe(1580);
    expect(body.series[0]?.levelMaxPt).toBe(2800);
    expect(body.series[0]?.adjustedCumulativeGradingScore).toBe(180);
    expect(body.series[1]?.cumulativeGradingScore).toBe(-10);
    expect(body.series[1]?.level).toBe(20402);
    expect(body.series[1]?.levelPt).toBe(1410);
    expect(body.series[1]?.levelMaxPt).toBe(3200);
    expect(body.series[1]?.rankProgressPt).toBe(11510);
    expect(body.series[1]?.adjustedCumulativeGradingScore).toBe(-10);
  });

  it('CRUD /api/milestones works with gameType filtering including all', async () => {
    const app = makeApp();

    const createAll = await app.request('/api/milestones', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        gameType: 'all',
        dateJst: '2026-11-05',
        title: '押し引き基準変更',
        memo: '無筋切り控えめ',
      }),
    });
    expect(createAll.status).toBe(201);
    const createdAll = (await createAll.json()) as Milestone;

    const createPl4 = await app.request('/api/milestones', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        gameType: 'pl4',
        dateJst: '2026-11-06',
        title: '四麻副露率アップ',
      }),
    });
    expect(createPl4.status).toBe(201);

    const listPl3 = await app.request('/api/milestones?gameType=pl3');
    const pl3Body = (await listPl3.json()) as MilestonesResponse;
    expect(pl3Body.items).toHaveLength(1);
    expect(pl3Body.items[0]?.id).toBe(createdAll.id);

    const updateRes = await app.request(`/api/milestones/${createdAll.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '押し引き基準変更v2' }),
    });
    expect(updateRes.status).toBe(200);
    const updated = (await updateRes.json()) as Milestone;
    expect(updated.title).toBe('押し引き基準変更v2');

    const delRes = await app.request(`/api/milestones/${createdAll.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
  });

  it('GET /api/sync/status returns sync state and logs', async () => {
    const app = makeApp();
    const res = await app.request('/api/sync/status');
    expect(res.status).toBe(200);
    const body = (await res.json()) as SyncStatusResponse;
    expect(body.isRunning).toBe(false);
    expect(body.latestByGameType.pl3).toBeNull();
  });

  it('rejects invalid query parameters with 400', async () => {
    const app = makeApp();
    const res = await app.request('/api/overview?gameType=pl3&modes=9');
    expect(res.status).toBe(400);

    const badRecent = await app.request('/api/overview?gameType=pl3&recent=0');
    expect(badRecent.status).toBe(400);
  });

  it('supports match-count filtering (recent / skip) on overview, matches, and compare', async () => {
    const app = makeApp();

    const ovRes = await app.request('/api/overview?gameType=pl3&recent=1');
    expect(ovRes.status).toBe(200);
    const ovBody = (await ovRes.json()) as OverviewResponse;
    expect(ovBody.basic.matchCount).toBe(1);
    expect(ovBody.basic.avgRank).toBeCloseTo(3.0);
    expect(ovBody.from).toBe('2026-11-10');
    expect(ovBody.to).toBe('2026-11-10');

    const mtRes = await app.request('/api/matches?gameType=pl3&recent=1');
    expect(mtRes.status).toBe(200);
    const mtBody = (await mtRes.json()) as MatchesResponse;
    expect(mtBody.total).toBe(1);
    expect(mtBody.items).toHaveLength(1);
    expect(mtBody.items[0]?.uuid).toBe('u2');
    expect(mtBody.series).toHaveLength(1);

    const cmpRes = await app.request(
      '/api/compare?gameType=pl3&recentB=1&skipB=0&recentA=1&skipA=1',
    );
    expect(cmpRes.status).toBe(200);
    const cmpBody = (await cmpRes.json()) as CompareResponse;
    expect(cmpBody.periodA.from).toBe('2026-11-01');
    expect(cmpBody.periodA.overview.basic.avgRank).toBeCloseTo(1.0);
    expect(cmpBody.periodB.from).toBe('2026-11-10');
    expect(cmpBody.periodB.overview.basic.avgRank).toBeCloseTo(3.0);
    expect(cmpBody.diff.basic.avgRank).toBeCloseTo(2.0);

    const cmpAllBeforeRes = await app.request(
      '/api/compare?gameType=pl3&recentB=1&skipB=0&skipA=1',
    );
    expect(cmpAllBeforeRes.status).toBe(200);
    const cmpAllBefore = (await cmpAllBeforeRes.json()) as CompareResponse;
    expect(cmpAllBefore.periodA.overview.basic.matchCount).toBe(1);
    expect(cmpAllBefore.periodB.overview.basic.matchCount).toBe(1);
  });

  it('GET /api/luck-skill returns summary and trend points for room and self baselines', async () => {
    const app = makeApp();

    const roomRes = await app.request(
      '/api/luck-skill?gameType=pl3&granularity=day&baseline=room',
    );
    expect(roomRes.status).toBe(200);
    const roomBody = (await roomRes.json()) as LuckSkillResponse;
    expect(roomBody.gameType).toBe('pl3');
    expect(roomBody.effectiveBaselineMode).toBe('room');
    expect(roomBody.summary.matchCount).toBe(2);
    expect(roomBody.summary.roundCount).toBe(20);
    expect(roomBody.points).toHaveLength(2);
    expect(roomBody.points[0]?.bucket).toBe('2026-11-01');
    expect(roomBody.points[1]?.bucket).toBe('2026-11-10');

    // 全卓指定でも実対局が mode 24 のみなら mode 24（玉南）基準で重み付けされることを確認
    const mode24OnlyRes = await app.request(
      '/api/luck-skill?gameType=pl3&modes=24&granularity=day&baseline=room',
    );
    expect(mode24OnlyRes.status).toBe(200);
    const mode24OnlyBody = (await mode24OnlyRes.json()) as LuckSkillResponse;
    expect(roomBody.summary.skillScore).toBe(mode24OnlyBody.summary.skillScore);
    expect(roomBody.summary.luckScore).toBe(mode24OnlyBody.summary.luckScore);

    const selfRes = await app.request(
      '/api/luck-skill?gameType=pl3&granularity=day&baseline=self',
    );
    expect(selfRes.status).toBe(200);
    const selfBody = (await selfRes.json()) as LuckSkillResponse;
    expect(selfBody.effectiveBaselineMode).toBe('self');
    expect(Math.abs(selfBody.summary.skillScore)).toBeLessThan(1);
    expect(Math.abs(selfBody.summary.luckScore)).toBeLessThan(1);
    expect(selfBody.summary.quadrant).toBe('neutral');

    const badRes = await app.request('/api/luck-skill?gameType=pl3&baseline=invalid');
    expect(badRes.status).toBe(400);

    const badBucketMode = await app.request('/api/luck-skill?gameType=pl3&bucketMode=invalid');
    expect(badBucketMode.status).toBe(400);

    const badMatchStep = await app.request(
      '/api/luck-skill?gameType=pl3&bucketMode=match&matchStep=0',
    );
    expect(badMatchStep.status).toBe(400);
  });

  it('GET /api/luck-skill supports match-count bucketing when bucketMode=match', async () => {
    const app = makeApp();

    // 2026-11-12 に 3 戦追加して合計 5 戦（11/01:1戦, 11/10:1戦, 11/12:3戦）にする
    repo.upsertMatches([
      {
        uuid: 'ls-3',
        gameType: 'pl3',
        startTime: 1700300100,
        endTime: 1700300900,
        dateJst: '2026-11-12',
        modeId: 24,
        rank: 1,
        score: 48000,
        gradingScore: 180,
        rawJson: '{}',
      },
      {
        uuid: 'ls-4',
        gameType: 'pl3',
        startTime: 1700301100,
        endTime: 1700301900,
        dateJst: '2026-11-12',
        modeId: 24,
        rank: 2,
        score: 34000,
        gradingScore: 0,
        rawJson: '{}',
      },
      {
        uuid: 'ls-5',
        gameType: 'pl3',
        startTime: 1700302100,
        endTime: 1700302900,
        dateJst: '2026-11-12',
        modeId: 24,
        rank: 3,
        score: 12000,
        gradingScore: -190,
        rawJson: '{}',
      },
    ]);
    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-11-12',
      modeId: 24,
      matchCount: 3,
      roundCount: 30,
      statsJson: JSON.stringify({
        count: 3,
        rank_rates: [1 / 3, 1 / 3, 1 / 3],
        rank_avg_score: [48000, 34000, 12000],
        avg_rank: 2,
        negative_rate: 0,
        id: 106886568,
      }),
      extendedStatsJson: JSON.stringify({
        count: 30,
        和牌率: 0.3,
        放铳率: 0.15,
        立直率: 0.25,
        副露率: 0.2,
        平均打点: 6500,
      }),
      updatedAt: '2026-11-12T12:00:00.000Z',
    });

    // matchStep=2 指定: 1-2戦 (2戦), 3-4戦 (2戦), 5戦 (1戦)
    const stepRes = await app.request(
      '/api/luck-skill?gameType=pl3&recent=5&bucketMode=match&matchStep=2&baseline=room',
    );
    expect(stepRes.status).toBe(200);
    const stepBody = (await stepRes.json()) as LuckSkillResponse;
    expect(stepBody.bucketMode).toBe('match');
    expect(stepBody.matchStep).toBe(2);
    expect(stepBody.points).toHaveLength(3);
    expect(stepBody.points.map((p) => p.bucket)).toEqual(['2戦', '4戦', '5戦']);
    expect(stepBody.points[0]).toMatchObject({
      startMatchIndex: 1,
      endMatchIndex: 2,
      matchCount: 2,
      roundCount: 20,
      startDateJst: '2026-11-01',
      endDateJst: '2026-11-10',
    });
    expect(stepBody.points[1]).toMatchObject({
      startMatchIndex: 3,
      endMatchIndex: 4,
      matchCount: 2,
      roundCount: 20,
      startDateJst: '2026-11-12',
      endDateJst: '2026-11-12',
    });
    expect(stepBody.points[2]).toMatchObject({
      startMatchIndex: 5,
      endMatchIndex: 5,
      matchCount: 1,
      roundCount: 10,
      startDateJst: '2026-11-12',
      endDateJst: '2026-11-12',
    });

    // matchStep 省略時は自動刻み（5戦 -> 1戦刻み）
    const autoRes = await app.request('/api/luck-skill?gameType=pl3&bucketMode=match');
    expect(autoRes.status).toBe(200);
    const autoBody = (await autoRes.json()) as LuckSkillResponse;
    expect(autoBody.bucketMode).toBe('match');
    expect(autoBody.matchStep).toBe(1);
    expect(autoBody.points.map((p) => p.bucket)).toEqual(['1戦', '2戦', '3戦', '4戦', '5戦']);
  });

  it('GET /api/style-shifts returns detection result for current period', async () => {
    const app = makeApp();
    const res = await app.request('/api/style-shifts?gameType=pl3');
    expect(res.status).toBe(200);
    const body = (await res.json()) as StyleShiftsResponse;
    expect(body.gameType).toBe('pl3');
    expect(body.totalMatches).toBe(2);
    expect(body.totalRounds).toBe(20);
    expect(body.sufficientData).toBe(false);
    expect(body.suggestions).toEqual([]);
  });

  it('GET /api/matches adjustedCumulativeGradingScore avoids stale daily_stats overwrite and phantom promotion jumps', async () => {
    const app = makeApp();

    // u1 (2026-11-01, level 20401, +180) and u2 (2026-11-10, level 20402, -190) are already in DB.
    // Add another match on 2026-11-10 (+191) while daily_stats for 2026-11-10 still has matchCount=1.
    repo.upsertMatches([
      {
        uuid: 'u2b',
        gameType: 'pl3',
        startTime: 1700105000,
        endTime: 1700106000,
        dateJst: '2026-11-10',
        modeId: 24,
        rank: 1,
        score: 50000,
        gradingScore: 191,
        rawJson: JSON.stringify({
          players: [{ accountId: 106886568, level: 20402 }],
        }),
      },
    ]);

    const res = await app.request('/api/matches?gameType=pl3&modes=24');
    expect(res.status).toBe(200);
    const body = (await res.json()) as MatchesResponse;
    expect(body.series).toHaveLength(3);

    // Total raw grading = +180 - 190 + 191 = +181.
    // Even across level 20401 -> 20402 without hitting maxPt, no phantom jump occurs,
    // and stale daily_stats does NOT erase the +191 from u2b.
    const last = body.series[2]!;
    expect(last.cumulativeGradingScore).toBe(181);
    expect(last.adjustedCumulativeGradingScore).toBe(181);
  });

  it('GET /api/matches resolves initial levelPt accurately when recent/skip starts mid-day or daily_stats is stale', async () => {
    const app = makeApp();

    // 2026-11-18 に 4 戦（玉南 mode=24）: 開始前pt=409 -> +203(612) -> -242(370) -> -1(369) -> +186(555)
    // daily_stats.stats.level は 4 戦目の (score=369, delta=186) を保持
    repo.upsertMatches([
      {
        uuid: 'd18-1',
        gameType: 'pl3',
        startTime: 1794984932,
        endTime: 1794985500,
        dateJst: '2026-11-18',
        modeId: 24,
        rank: 1,
        score: 55000,
        gradingScore: 203,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
      {
        uuid: 'd18-2',
        gameType: 'pl3',
        startTime: 1794990411,
        endTime: 1794991000,
        dateJst: '2026-11-18',
        modeId: 24,
        rank: 3,
        score: 5000,
        gradingScore: -242,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
      {
        uuid: 'd18-3',
        gameType: 'pl3',
        startTime: 1794991159,
        endTime: 1794992000,
        dateJst: '2026-11-18',
        modeId: 24,
        rank: 2,
        score: 34000,
        gradingScore: -1,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
      {
        uuid: 'd18-4',
        gameType: 'pl3',
        startTime: 1794994458,
        endTime: 1794995000,
        dateJst: '2026-11-18',
        modeId: 24,
        rank: 1,
        score: 52000,
        gradingScore: 186,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
      // 翌日 2026-11-19 に 2 戦だが daily_stats は 1 戦目時点で止まっている（stale）
      {
        uuid: 'd19-1',
        gameType: 'pl3',
        startTime: 1795070000,
        endTime: 1795070900,
        dateJst: '2026-11-19',
        modeId: 24,
        rank: 2,
        score: 36000,
        gradingScore: 17,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
      {
        uuid: 'd19-2',
        gameType: 'pl3',
        startTime: 1795075000,
        endTime: 1795075900,
        dateJst: '2026-11-19',
        modeId: 24,
        rank: 1,
        score: 56000,
        gradingScore: 191,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
    ]);

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-11-18',
      modeId: 24,
      matchCount: 4,
      roundCount: 24,
      statsJson: JSON.stringify({
        count: 4,
        rank_rates: [0.5, 0.25, 0.25],
        rank_avg_score: [53500, 34000, 5000],
        avg_rank: 1.75,
        negative_rate: 0,
        id: 106886568,
        level: { id: 20402, score: 369, delta: 186 },
      }),
      extendedStatsJson: JSON.stringify({ count: 24 }),
      updatedAt: '2026-11-18T23:59:00.000Z',
    });

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-11-19',
      modeId: 24,
      matchCount: 1,
      roundCount: 6,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [0, 1, 0],
        rank_avg_score: [null, 36000, null],
        avg_rank: 2,
        negative_rate: 0,
        id: 106886568,
        level: { id: 20402, score: 555, delta: 17 },
      }),
      extendedStatsJson: JSON.stringify({ count: 6 }),
      updatedAt: '2026-11-19T12:00:00.000Z',
    });

    // 1) recent=4: 2026-11-18 の途中（3戦目 d18-3）から開始しても initPt(1600) にフォールバックせず 370-1=369 になる
    const resMidDay = await app.request('/api/matches?gameType=pl3&modes=24&recent=4');
    expect(resMidDay.status).toBe(200);
    const bodyMidDay = (await resMidDay.json()) as MatchesResponse;
    expect(bodyMidDay.series.map((p) => p.levelPt)).toEqual([369, 555, 572, 763]);

    // 2) recent=2&skip=4: 2026-11-18 の前半 2 戦のみ（末尾が切れている）でも 409+203=612, 612-242=370 を算出
    const resSkipped = await app.request('/api/matches?gameType=pl3&modes=24&recent=2&skip=4');
    expect(resSkipped.status).toBe(200);
    const bodySkipped = (await resSkipped.json()) as MatchesResponse;
    expect(bodySkipped.series.map((p) => p.levelPt)).toEqual([612, 370]);

    // 3) recent=1: daily_stats が 1 戦目で止まっている日の 2 戦目のみでも順算で 555+17+191=763 になる
    const resStale = await app.request('/api/matches?gameType=pl3&modes=24&recent=1');
    expect(resStale.status).toBe(200);
    const bodyStale = (await resStale.json()) as MatchesResponse;
    expect(bodyStale.series.map((p) => p.levelPt)).toEqual([763]);
  });

  it('GET /api/matches keeps accurate levelPt without false maxPt clamping when mode filter excludes other rooms or untracked rooms exist', async () => {
    const app = makeApp();

    // 既存データ (2026-11-01, 2026-11-10) と干渉しない別時期のシナリオを構築:
    // 1) 2025-01-01 玉東(23) 雀豪1: 1400 + 100 = 1500
    // 2) 2025-01-02 金東(21) で降段→再昇段 (20401 -> 20303 -> 20401)
    // 3) 2025-02-01 玉東(23) 雀豪1: 再昇段後 1400 + 100 = 1500 (卓フィルタでは 20401 のまま継続に見える)
    // 4) 2025-02-02 金東(21) で -400pt (実pt 1500 -> 1100)
    // 5) 2025-02-10 玉南(24) 2戦:
    //    - 1戦目 +1600 (実pt 1100 -> 2700; もし金東の -400 を無視すると 1500+1600=3100 -> 2800 張り付きになる)
    //    - 2戦目 +150  (実pt 2700 -> 2850 -> 2800 ここで実際に昇段)
    // 6) 2025-02-11 玉南(24) 雀豪2: 1600 + 200 = 1800
    // 7) 2025-03-01 玉南(24) 雀豪2: 間に銀の間など未収録卓で -500pt されたケース（daily_stats アンカーで 1300 へ補正）
    repo.upsertMatches([
      {
        uuid: 'mf-1',
        gameType: 'pl3',
        startTime: 1735689600,
        endTime: 1735690200,
        dateJst: '2025-01-01',
        modeId: 23,
        rank: 1,
        score: 50000,
        gradingScore: 100,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20401 }] }),
      },
      {
        uuid: 'mf-gold-demote',
        gameType: 'pl3',
        startTime: 1735776000,
        endTime: 1735776600,
        dateJst: '2025-01-02',
        modeId: 21,
        rank: 3,
        score: 10000,
        gradingScore: -1500,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20401 }] }),
      },
      {
        uuid: 'mf-gold-repromote',
        gameType: 'pl3',
        startTime: 1735862400,
        endTime: 1735863000,
        dateJst: '2025-01-03',
        modeId: 21,
        rank: 1,
        score: 60000,
        gradingScore: 1000,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20303 }] }),
      },
      {
        uuid: 'mf-2',
        gameType: 'pl3',
        startTime: 1738368000,
        endTime: 1738368600,
        dateJst: '2025-02-01',
        modeId: 23,
        rank: 1,
        score: 50000,
        gradingScore: 100,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20401 }] }),
      },
      {
        uuid: 'mf-gold-loss',
        gameType: 'pl3',
        startTime: 1738454400,
        endTime: 1738455000,
        dateJst: '2025-02-02',
        modeId: 21,
        rank: 3,
        score: 5000,
        gradingScore: -400,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20401 }] }),
      },
      {
        uuid: 'mf-3',
        gameType: 'pl3',
        startTime: 1739145600,
        endTime: 1739146200,
        dateJst: '2025-02-10',
        modeId: 24,
        rank: 1,
        score: 80000,
        gradingScore: 1600,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20401 }] }),
      },
      {
        uuid: 'mf-4',
        gameType: 'pl3',
        startTime: 1739149200,
        endTime: 1739149800,
        dateJst: '2025-02-10',
        modeId: 24,
        rank: 1,
        score: 55000,
        gradingScore: 150,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20401 }] }),
      },
      {
        uuid: 'mf-5',
        gameType: 'pl3',
        startTime: 1739232000,
        endTime: 1739232600,
        dateJst: '2025-02-11',
        modeId: 24,
        rank: 1,
        score: 55000,
        gradingScore: 200,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
      {
        uuid: 'mf-6',
        gameType: 'pl3',
        startTime: 1740787200,
        endTime: 1740787800,
        dateJst: '2025-03-01',
        modeId: 24,
        rank: 1,
        score: 55000,
        gradingScore: 200,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
    ]);

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2025-02-10',
      modeId: 24,
      matchCount: 2,
      roundCount: 16,
      statsJson: JSON.stringify({
        count: 2,
        rank_rates: [1, 0, 0],
        rank_avg_score: [67500, null, null],
        avg_rank: 1,
        negative_rate: 0,
        id: 106886568,
        level: { id: 20401, score: 2700, delta: 150 },
      }),
      extendedStatsJson: JSON.stringify({ count: 16 }),
      updatedAt: '2025-02-10T23:59:00.000Z',
    });

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2025-02-11',
      modeId: 24,
      matchCount: 1,
      roundCount: 8,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [1, 0, 0],
        rank_avg_score: [55000, null, null],
        avg_rank: 1,
        negative_rate: 0,
        id: 106886568,
        level: { id: 20402, score: 1600, delta: 200 },
      }),
      extendedStatsJson: JSON.stringify({ count: 8 }),
      updatedAt: '2025-02-11T23:59:00.000Z',
    });

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2025-03-01',
      modeId: 24,
      matchCount: 1,
      roundCount: 8,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [1, 0, 0],
        rank_avg_score: [55000, null, null],
        avg_rank: 1,
        negative_rate: 0,
        id: 106886568,
        level: { id: 20402, score: 1300, delta: 200 },
      }),
      extendedStatsJson: JSON.stringify({ count: 8 }),
      updatedAt: '2025-03-01T23:59:00.000Z',
    });

    // 玉東・玉南 (23,24) のみでフィルタしても、金東の増減・降段再昇段や未収録卓のズレを反映した実ptになる
    const res = await app.request(
      '/api/matches?gameType=pl3&modes=23,24&from=2025-01-01&to=2025-03-01',
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as MatchesResponse;
    expect(body.series.map((p) => p.uuid)).toEqual(['mf-1', 'mf-2', 'mf-3', 'mf-4', 'mf-5', 'mf-6']);
    // mf-3 は 2800 張り付きにならず 2700、mf-4 の昇段戦は即座に雀豪2の初期pt (1600) へ遷移し、mf-6 はアンカー補正で 1500
    expect(body.series.map((p) => p.level)).toEqual([20401, 20401, 20401, 20402, 20402, 20402]);
    expect(body.series.map((p) => p.levelPt)).toEqual([1500, 1500, 2700, 1600, 1800, 1500]);

    // 除外された金東で起きた降段 (20401 -> 20303) と再昇段 (20303 -> 20401)、
    // および玉南の昇段戦 mf-4 での昇段 (20401 -> 20402) がすべて rankEvents に含まれること
    expect(body.rankEvents).toEqual([
      {
        dateJst: '2025-01-03',
        startTime: 1735862400,
        matchUuid: 'mf-gold-repromote',
        modeId: 21,
        fromLevel: 20401,
        toLevel: 20303,
        isPromotion: false,
        inFilteredMatches: false,
      },
      {
        dateJst: '2025-01-03',
        startTime: 1735862400,
        matchUuid: 'mf-gold-repromote',
        modeId: 21,
        fromLevel: 20303,
        toLevel: 20401,
        isPromotion: true,
        inFilteredMatches: false,
      },
      {
        dateJst: '2025-02-10',
        startTime: 1739149200,
        matchUuid: 'mf-4',
        modeId: 24,
        fromLevel: 20401,
        toLevel: 20402,
        isPromotion: true,
        inFilteredMatches: true,
      },
    ]);

    // 最終表示対局の後に除外卓で降段・再昇段した期間（to=2025-01-15）でも両イベントが返ること
    const resGapEnd = await app.request(
      '/api/matches?gameType=pl3&modes=23,24&from=2025-01-01&to=2025-01-15',
    );
    expect(resGapEnd.status).toBe(200);
    const bodyGapEnd = (await resGapEnd.json()) as MatchesResponse;
    expect(bodyGapEnd.series.map((p) => p.uuid)).toEqual(['mf-1']);
    expect(bodyGapEnd.rankEvents).toHaveLength(2);
    expect(bodyGapEnd.rankEvents?.[0]).toMatchObject({
      dateJst: '2025-01-03',
      fromLevel: 20401,
      toLevel: 20303,
      isPromotion: false,
      inFilteredMatches: false,
    });
    expect(bodyGapEnd.rankEvents?.[1]).toMatchObject({
      dateJst: '2025-01-03',
      fromLevel: 20303,
      toLevel: 20401,
      isPromotion: true,
      inFilteredMatches: false,
    });
  });

  it('GET /api/matches and GET /api/config transition immediately to next/prev rank initPt on promotion and demotion matches', async () => {
    const app = makeApp();

    // 四麻: 雀傑1 (10301, max=1200) -> 昇段戦 (+107: 1098+107=1205 >= 1200 -> 雀傑2 700/1400) -> 次戦 (-30 -> 670/1400)
    repo.upsertMatches([
      {
        uuid: 'pl4-pre',
        gameType: 'pl4',
        startTime: 1797500000,
        endTime: 1797501000,
        dateJst: '2026-12-17',
        modeId: 9,
        rank: 1,
        score: 48000,
        gradingScore: 138,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 10301 }] }),
      },
      {
        uuid: 'pl4-promo',
        gameType: 'pl4',
        startTime: 1797502000,
        endTime: 1797503000,
        dateJst: '2026-12-17',
        modeId: 9,
        rank: 1,
        score: 44000,
        gradingScore: 107,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 10301 }] }),
      },
    ]);
    repo.upsertDailyStats({
      gameType: 'pl4',
      dateJst: '2026-12-17',
      modeId: 9,
      matchCount: 2,
      roundCount: 16,
      statsJson: JSON.stringify({
        count: 2,
        rank_rates: [1, 0, 0, 0],
        rank_avg_score: [46000, null, null, null],
        avg_rank: 1,
        negative_rate: 0,
        id: 106886568,
        level: { id: 10301, score: 1098, delta: 107 },
      }),
      extendedStatsJson: JSON.stringify({ count: 16 }),
      updatedAt: '2026-12-17T23:59:00.000Z',
    });

    // 1) 昇格戦の直後（次戦がまだ無い時点）でも 1098/1200 -> 700/1400 になり、currentRanks も雀傑2 700/1400
    const resRightAfterPromo = await app.request('/api/matches?gameType=pl4&from=2026-12-17');
    expect(resRightAfterPromo.status).toBe(200);
    const bodyRightAfterPromo = (await resRightAfterPromo.json()) as MatchesResponse;
    expect(bodyRightAfterPromo.series.map((p) => ({
      level: p.level,
      levelPt: p.levelPt,
      levelMaxPt: p.levelMaxPt,
      rankProgressPt: p.rankProgressPt,
    }))).toEqual([
      { level: 10301, levelPt: 1098, levelMaxPt: 1200, rankProgressPt: 3798 },
      { level: 10302, levelPt: 700, levelMaxPt: 1400, rankProgressPt: 4600 },
    ]);
    // 調整後累積pt は昇段戦での実増分 (+138 と +102 = +240) を維持し、700-1098 のようなマイナス飛びを起こさないこと
    expect(bodyRightAfterPromo.series[1]?.adjustedCumulativeGradingScore).toBe(138 + 102);
    expect(bodyRightAfterPromo.rankEvents).toEqual([
      {
        dateJst: '2026-12-17',
        startTime: 1797502000,
        matchUuid: 'pl4-promo',
        modeId: 9,
        fromLevel: 10301,
        toLevel: 10302,
        isPromotion: true,
        inFilteredMatches: true,
      },
    ]);

    const cfgRightAfterPromo = (await (await app.request('/api/config')).json()) as ConfigResponse;
    expect(cfgRightAfterPromo.currentRanks.pl4).toMatchObject({
      level: 10302,
      levelLabel: '雀傑2',
      currentPt: 700,
      maxPt: 1400,
      remainingPt: 700,
    });

    // 2) 次戦 (-30) 追加後: 1098/1200 -> 700/1400 -> 670/1400（昇段イベントは昇格戦 pl4-promo に留まり重複しない）
    repo.upsertMatches([
      {
        uuid: 'pl4-after',
        gameType: 'pl4',
        startTime: 1797600000,
        endTime: 1797601000,
        dateJst: '2026-12-19',
        modeId: 9,
        rank: 3,
        score: 21000,
        gradingScore: -30,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 10302 }] }),
      },
    ]);
    repo.upsertDailyStats({
      gameType: 'pl4',
      dateJst: '2026-12-19',
      modeId: 9,
      matchCount: 1,
      roundCount: 8,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [0, 0, 1, 0],
        rank_avg_score: [null, null, 21000, null],
        avg_rank: 3,
        negative_rate: 0,
        id: 106886568,
        level: { id: 10302, score: 700, delta: -30 },
      }),
      extendedStatsJson: JSON.stringify({ count: 8 }),
      updatedAt: '2026-12-19T12:00:00.000Z',
    });

    const resAfterNext = await app.request('/api/matches?gameType=pl4&from=2026-12-17');
    const bodyAfterNext = (await resAfterNext.json()) as MatchesResponse;
    expect(bodyAfterNext.series.map((p) => ({
      level: p.level,
      levelPt: p.levelPt,
      levelMaxPt: p.levelMaxPt,
      rankProgressPt: p.rankProgressPt,
    }))).toEqual([
      { level: 10301, levelPt: 1098, levelMaxPt: 1200, rankProgressPt: 3798 },
      { level: 10302, levelPt: 700, levelMaxPt: 1400, rankProgressPt: 4600 },
      { level: 10302, levelPt: 670, levelMaxPt: 1400, rankProgressPt: 4570 },
    ]);
    expect(bodyAfterNext.rankEvents).toHaveLength(1);
    expect(bodyAfterNext.rankEvents?.[0]?.matchUuid).toBe('pl4-promo');

    // 3) 降段戦 (670 - 700 = -30 < 0 -> 雀傑1 600/1200 へ即遷移)
    repo.upsertMatches([
      {
        uuid: 'pl4-demote',
        gameType: 'pl4',
        startTime: 1797610000,
        endTime: 1797611000,
        dateJst: '2026-12-19',
        modeId: 9,
        rank: 4,
        score: -5000,
        gradingScore: -700,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 10302 }] }),
      },
    ]);

    const resAfterDemote = await app.request('/api/matches?gameType=pl4&from=2026-12-17');
    const bodyAfterDemote = (await resAfterDemote.json()) as MatchesResponse;
    expect(bodyAfterDemote.series[3]).toMatchObject({
      uuid: 'pl4-demote',
      level: 10301,
      levelPt: 600,
      levelMaxPt: 1200,
      rankProgressPt: 3300,
    });
    expect(bodyAfterDemote.rankEvents?.[1]).toMatchObject({
      matchUuid: 'pl4-demote',
      fromLevel: 10302,
      toLevel: 10301,
      isPromotion: false,
    });

    const cfgAfterDemote = (await (await app.request('/api/config')).json()) as ConfigResponse;
    expect(cfgAfterDemote.currentRanks.pl4).toMatchObject({
      level: 10301,
      levelLabel: '雀傑1',
      currentPt: 600,
      maxPt: 1200,
    });
  });

  it('CRUD /api/players manages guest DBs and isolates queries by playerId', async () => {
    const app = makeApp();
    const guestId = 20000099;

    // 初期一覧には自分のみ
    const initialListRes = await app.request('/api/players');
    expect(initialListRes.status).toBe(200);
    const initialList = (await initialListRes.json()) as PlayersResponse;
    expect(initialList.selfPlayerId).toBe(mockConfig.playerId);
    expect(initialList.players).toHaveLength(1);
    expect(initialList.players[0]?.isSelf).toBe(true);

    // 他人プレイヤー作成
    const createRes = await app.request('/api/players', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ playerId: guestId, name: 'ライバルA', memo: '玉の間' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as PlayerSummary;
    expect(created.playerId).toBe(guestId);
    expect(created.name).toBe('ライバルA');

    // 重複登録は 409
    const dupRes = await app.request('/api/players', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ playerId: guestId }),
    });
    expect(dupRes.status).toBe(409);

    // 他人DBに1戦だけ投入
    dbManager.withPlayerRepo(guestId, (guestRepo) => {
      guestRepo.upsertMatches([
        {
          uuid: 'g1',
          gameType: 'pl3',
          startTime: 1700300100,
          endTime: 1700300900,
          dateJst: '2026-11-20',
          modeId: 24,
          rank: 1,
          score: 60000,
          gradingScore: 200,
          rawJson: JSON.stringify({
            players: [{ accountId: guestId, nickname: 'ライバルA', level: 20403 }],
          }),
        },
      ]);
    });

    // overview が自分と他人で分離されること
    const selfOv = (await (await app.request('/api/overview?gameType=pl3')).json()) as OverviewResponse;
    const guestOv = (await (
      await app.request(`/api/overview?gameType=pl3&playerId=${guestId}`)
    ).json()) as OverviewResponse;
    expect(selfOv.basic.matchCount).toBe(2);
    expect(guestOv.basic.matchCount).toBe(1);
    expect(guestOv.basic.avgRank).toBeCloseTo(1.0);

    // compare で自分 (A) vs 他人 (B) が比較できること
    const crossCmpRes = await app.request(
      `/api/compare?gameType=pl3&playerIdA=${mockConfig.playerId}&playerIdB=${guestId}`,
    );
    expect(crossCmpRes.status).toBe(200);
    const crossCmp = (await crossCmpRes.json()) as CompareResponse;
    expect(crossCmp.periodA.overview.basic.matchCount).toBe(2);
    expect(crossCmp.periodB.overview.basic.matchCount).toBe(1);
    expect(crossCmp.diff.basic.avgRank).toBeCloseTo(-1.0);

    // 他人へのマイルストーン登録が自分に混ざらないこと
    const guestMsRes = await app.request(`/api/milestones?playerId=${guestId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameType: 'pl3', dateJst: '2026-11-20', title: '他人メモ' }),
    });
    expect(guestMsRes.status).toBe(201);
    const selfMs = (await (await app.request('/api/milestones')).json()) as MilestonesResponse;
    const guestMs = (await (
      await app.request(`/api/milestones?playerId=${guestId}`)
    ).json()) as MilestonesResponse;
    expect(selfMs.items).toHaveLength(0);
    expect(guestMs.items).toHaveLength(1);

    // メタ情報更新
    const patchRes = await app.request(`/api/players/${guestId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'ライバルA改' }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as PlayerSummary).name).toBe('ライバルA改');

    // 未登録IDは 404、不正IDは 400
    expect((await app.request('/api/overview?playerId=99999999')).status).toBe(404);
    expect((await app.request('/api/overview?playerId=abc')).status).toBe(400);

    // 自分削除は 400、他人削除は 200
    expect((await app.request(`/api/players/${mockConfig.playerId}`, { method: 'DELETE' })).status).toBe(400);
    expect((await app.request(`/api/players/${guestId}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.request(`/api/overview?playerId=${guestId}`)).status).toBe(404);
  });

  it('POST /api/players/:id/backfill runs asynchronously, enforces single-job lock, and supports cancel', async () => {
    const guestId = 20000123;
    dbManager.ensurePlayer({ playerId: guestId });

    let releaseStatsFetch!: () => void;
    const statsGate = new Promise<void>((resolve) => {
      releaseStatsFetch = resolve;
    });

    const mockClient = {
      async fetchPlayerRecords() {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          rateLimited: false,
          serverError: false,
          networkError: false,
          url: 'https://example.com/records',
          rawText: '[]',
          data: [
            {
              modeId: 24,
              uuid: 'bf-u1',
              startTime: Math.floor(Date.now() / 1000) - 3600,
              endTime: Math.floor(Date.now() / 1000) - 2800,
              players: [
                { accountId: guestId, nickname: 'バックフィル雀士', level: 20401, score: 50000, gradingScore: 150 },
                { accountId: 1, nickname: 'B', level: 20401, score: 30000, gradingScore: 0 },
                { accountId: 2, nickname: 'C', level: 20401, score: 25000, gradingScore: -100 },
              ],
            },
          ],
        };
      },
      async fetchPlayerStats() {
        await statsGate;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          rateLimited: false,
          serverError: false,
          networkError: false,
          url: 'https://example.com/stats',
          rawText: '{}',
          data: {
            count: 1,
            rank_rates: [1, 0, 0],
            rank_avg_score: [50000, null, null],
            avg_rank: 1,
            negative_rate: 0,
            id: guestId,
          },
        };
      },
      async fetchPlayerExtendedStats() {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          rateLimited: false,
          serverError: false,
          networkError: false,
          url: 'https://example.com/ext',
          rawText: '{}',
          data: {
            count: 10,
            和牌率: 0.3,
            放铳率: 0.1,
          },
        };
      },
    } as unknown as AmaeApiClient;

    const app = createApp({ config: mockConfig, dbManager, client: mockClient });

    // バックフィル開始 -> 202
    const startRes = await app.request(`/api/players/${guestId}/backfill`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameTypes: ['pl3'], recentDays: 30 }),
    });
    expect(startRes.status).toBe(202);
    const started = (await startRes.json()) as CollectorJobSnapshot;
    expect(started.status).toBe('running');
    expect(started.playerId).toBe(guestId);

    // 実行中の二重開始は 409、実行中プレイヤー削除も 409
    const dupStart = await app.request(`/api/players/${guestId}/backfill`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ gameTypes: ['pl3'] }),
    });
    expect(dupStart.status).toBe(409);

    const delWhileRunning = await app.request(`/api/players/${guestId}`, { method: 'DELETE' });
    expect(delWhileRunning.status).toBe(409);

    // ゲート解放して完了待ち
    releaseStatsFetch();
    let statusBody: CurrentJobResponse | null = null;
    for (let i = 0; i < 40; i += 1) {
      statusBody = (await (await app.request('/api/jobs/current')).json()) as CurrentJobResponse;
      if (statusBody.active === null) break;
      await new Promise((r) => setTimeout(r, 15));
    }

    expect(statusBody?.active).toBeNull();
    expect(statusBody?.lastFinished?.status).toBe('completed');
    expect(statusBody?.lastFinished?.results[0]?.newMatchesCount).toBe(1);

    // ニックネームが自動補完されていること
    const summary = dbManager.getPlayerSummary(guestId);
    expect(summary?.name).toBe('バックフィル雀士');

    // 未実行時のキャンセルは 404
    const cancelIdle = await app.request('/api/jobs/current/cancel', { method: 'POST' });
    expect(cancelIdle.status).toBe(404);
  });

  it('POST /api/clipboard/image validates PNG payload and invokes clipboard writer', async () => {
    const copiedBuffers: Buffer[] = [];
    const client = new AmaeApiClient({
      baseUrl: mockConfig.amaeApiBaseUrl,
      playerId: mockConfig.playerId,
      requestIntervalMs: 1500,
    });
    const app = createApp({
      config: mockConfig,
      dbManager,
      client,
      copyImageToClipboard: async (png) => {
        copiedBuffers.push(png);
      },
    });

    // Content-Type 不正は 415
    const wrongType = await app.request('/api/clipboard/image', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'not-a-png',
    });
    expect(wrongType.status).toBe(415);

    // PNG シグネチャ不正は 400
    const badPng = await app.request('/api/clipboard/image', {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array([1, 2, 3, 4]),
    });
    expect(badPng.status).toBe(400);

    // 正常な PNG ヘッダ付きデータは 200
    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const okRes = await app.request('/api/clipboard/image', {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: validPng,
    });
    expect(okRes.status).toBe(200);
    expect(copiedBuffers).toHaveLength(1);
    expect(copiedBuffers[0]?.equals(Buffer.from(validPng))).toBe(true);
  });

  it('GET /api/config resolves currentRanks accurately when daily_stats lags behind matches, spans days/modes, or crosses rank changes', async () => {
    const app = makeApp();

    // 1) 同日内で daily_stats が 1 戦目止まり（match_count=1）で、2 戦目が matches に先行保存されているケース
    repo.upsertMatches([
      {
        uuid: 'cr-1',
        gameType: 'pl3',
        startTime: 1797246938,
        endTime: 1797248299,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 2,
        score: 22600,
        gradingScore: -12,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
      {
        uuid: 'cr-2',
        gameType: 'pl3',
        startTime: 1797248338,
        endTime: 1797249838,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 3,
        score: 20800,
        gradingScore: -219,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
    ]);
    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-12-14',
      modeId: 24,
      matchCount: 1,
      roundCount: 8,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [0, 1, 0],
        rank_avg_score: [null, 22600, null],
        avg_rank: 2,
        negative_rate: 0,
        id: 106886568,
        level: { id: 20402, score: 2025, delta: -12 },
      }),
      extendedStatsJson: JSON.stringify({ count: 8 }),
      updatedAt: '2026-12-14T12:37:22.000Z',
    });

    const resSameDay = await app.request('/api/config');
    expect(resSameDay.status).toBe(200);
    const bodySameDay = (await resSameDay.json()) as ConfigResponse;
    // 2025 - 12 - 219 = 1794 (daily_stats のみの 2013 ではない)
    expect(bodySameDay.currentRanks.pl3?.level).toBe(20402);
    expect(bodySameDay.currentRanks.pl3?.currentPt).toBe(1794);
    expect(bodySameDay.currentRanks.pl3?.remainingPt).toBe(3200 - 1794);

    // 2) 翌日に別モード（mode=23 東風）で 1 戦打ち、まだ daily_stats が存在しないケース
    repo.upsertMatches([
      {
        uuid: 'cr-3',
        gameType: 'pl3',
        startTime: 1797330000,
        endTime: 1797330600,
        dateJst: '2026-12-15',
        modeId: 23,
        rank: 1,
        score: 48000,
        gradingScore: 106,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20402 }] }),
      },
    ]);

    const resNextDay = await app.request('/api/config');
    const bodyNextDay = (await resNextDay.json()) as ConfigResponse;
    // 1794 + 106 = 1900
    expect(bodyNextDay.currentRanks.pl3?.level).toBe(20402);
    expect(bodyNextDay.currentRanks.pl3?.currentPt).toBe(1900);
    expect(bodyNextDay.currentRanks.pl3?.dateJst).toBe('2026-12-15');

    // 3) その後に昇段（20402 -> 20403, initPt=1800）して 1 戦打ったケース
    repo.upsertMatches([
      {
        uuid: 'cr-4',
        gameType: 'pl3',
        startTime: 1797335000,
        endTime: 1797336000,
        dateJst: '2026-12-15',
        modeId: 24,
        rank: 1,
        score: 52000,
        gradingScore: 205,
        rawJson: JSON.stringify({ players: [{ accountId: 106886568, level: 20403 }] }),
      },
    ]);

    const resPromoted = await app.request('/api/config');
    const bodyPromoted = (await resPromoted.json()) as ConfigResponse;
    // 雀豪3 初期pt 1800 + 205 = 2005
    expect(bodyPromoted.currentRanks.pl3?.level).toBe(20403);
    expect(bodyPromoted.currentRanks.pl3?.levelLabel).toBe('雀豪3');
    expect(bodyPromoted.currentRanks.pl3?.currentPt).toBe(2005);
    expect(bodyPromoted.currentRanks.pl3?.maxPt).toBe(3600);
  });

  it('GET /api/level-statistics aggregates Amae-Koromo level_statistics and caches the snapshot', async () => {
    let calls = 0;
    const mockClient = {
      fetchLevelStatistics: async () => {
        calls += 1;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          rateLimited: false,
          serverError: false,
          networkError: false,
          url: 'https://example.com/api/v2/pl3/level_statistics',
          data: [
            [1, 20301, 500],
            [2, 20301, 300],
            [1, 20402, 100],
            [2, 20402, 80],
            [2, 20501, 20],
          ],
          rawText: '',
        };
      },
    } as unknown as AmaeApiClient;

    const app = createApp({ config: mockConfig, dbManager, client: mockClient });

    const res1 = await app.request('/api/level-statistics?gameType=pl3');
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as LevelStatisticsResponse;
    expect(body1.gameType).toBe('pl3');
    expect(body1.snapshot?.totalPlayers).toBe(1000);
    expect(body1.snapshot?.buckets).toEqual([
      { levelKey: 301, count: 800 },
      { levelKey: 402, count: 180 },
      { levelKey: 501, count: 20 },
    ]);

    // 2回目はキャッシュから返るため API 呼び出しは増えない
    const res2 = await app.request('/api/level-statistics?gameType=pl3');
    expect(res2.status).toBe(200);
    expect(calls).toBe(1);
  });

  it('POST /api/exports saves PNG and HTML under downloads/YYYY-MM-DD/ and deduplicates collisions', async () => {
    const tempWorkspace = mkdtempSync(path.join(tmpdir(), 'majsoul-export-test-'));
    try {
      const downloadsDir = path.join(tempWorkspace, 'data', 'downloads');
      const client = new AmaeApiClient({
        baseUrl: mockConfig.amaeApiBaseUrl,
        playerId: mockConfig.playerId,
        requestIntervalMs: 1500,
      });
      const app = createApp({
        config: { ...mockConfig, workspaceRoot: tempWorkspace },
        dbManager,
        client,
        downloadsDir,
      });

      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
      const pngRes = await app.request(
        '/api/exports?filename=majsoul_pl3_dashboard_20261216_0158.png&date=2026-12-16',
        {
          method: 'POST',
          headers: { 'content-type': 'image/png' },
          body: pngBytes,
        },
      );
      expect(pngRes.status).toBe(201);
      const pngBody = (await pngRes.json()) as ExportSaveResponse;
      expect(pngBody.dateDir).toBe('2026-12-16');
      expect(pngBody.filename).toBe('majsoul_pl3_dashboard_20261216_0158.png');
      expect(pngBody.relativePath).toBe(
        'data/downloads/2026-12-16/majsoul_pl3_dashboard_20261216_0158.png',
      );
      expect(pngBody.sizeBytes).toBe(pngBytes.byteLength);
      expect(existsSync(pngBody.savedPath)).toBe(true);
      expect(readFileSync(pngBody.savedPath).equals(pngBytes)).toBe(true);

      // 同じファイル名で再保存すると上書きせず _2 サフィックスになること
      const dupRes = await app.request(
        '/api/exports?filename=majsoul_pl3_dashboard_20261216_0158.png&date=2026-12-16',
        {
          method: 'POST',
          headers: { 'content-type': 'image/png' },
          body: pngBytes,
        },
      );
      expect(dupRes.status).toBe(201);
      const dupBody = (await dupRes.json()) as ExportSaveResponse;
      expect(dupBody.filename).toBe('majsoul_pl3_dashboard_20261216_0158_2.png');
      expect(dupBody.relativePath).toBe(
        'data/downloads/2026-12-16/majsoul_pl3_dashboard_20261216_0158_2.png',
      );
      expect(existsSync(dupBody.savedPath)).toBe(true);

      // HTML の保存
      const htmlContent = '<!DOCTYPE html><html><body>テスト戦績</body></html>';
      const htmlRes = await app.request(
        `/api/exports?filename=${encodeURIComponent('majsoul_pl3_テスト_20261216_0158.html')}&date=2026-12-16`,
        {
          method: 'POST',
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: htmlContent,
        },
      );
      expect(htmlRes.status).toBe(201);
      const htmlBody = (await htmlRes.json()) as ExportSaveResponse;
      expect(htmlBody.dateDir).toBe('2026-12-16');
      expect(htmlBody.filename).toBe('majsoul_pl3_テスト_20261216_0158.html');
      expect(htmlBody.relativePath).toBe(
        'data/downloads/2026-12-16/majsoul_pl3_テスト_20261216_0158.html',
      );
      expect(readFileSync(htmlBody.savedPath, 'utf8')).toBe(htmlContent);

      // バリデーションエラー系
      const badContentType = await app.request('/api/exports?filename=a.txt', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'hello',
      });
      expect(badContentType.status).toBe(415);

      const traversalFilename = await app.request('/api/exports?filename=../evil.png', {
        method: 'POST',
        headers: { 'content-type': 'image/png' },
        body: pngBytes,
      });
      expect(traversalFilename.status).toBe(400);

      const wrongExt = await app.request('/api/exports?filename=report.html', {
        method: 'POST',
        headers: { 'content-type': 'image/png' },
        body: pngBytes,
      });
      expect(wrongExt.status).toBe(400);

      const invalidDate = await app.request(
        '/api/exports?filename=report.html&date=2026-02-30',
        {
          method: 'POST',
          headers: { 'content-type': 'text/html' },
          body: htmlContent,
        },
      );
      expect(invalidDate.status).toBe(400);

      const invalidPng = await app.request('/api/exports?filename=fake.png', {
        method: 'POST',
        headers: { 'content-type': 'image/png' },
        body: Buffer.from('not-a-png'),
      });
      expect(invalidPng.status).toBe(400);

      const emptyBody = await app.request('/api/exports?filename=empty.html', {
        method: 'POST',
        headers: { 'content-type': 'text/html' },
        body: '',
      });
      expect(emptyBody.status).toBe(400);
    } finally {
      rmSync(tempWorkspace, { recursive: true, force: true });
    }
  });

  it('scales win/deal-in breakdown counts consistently when recent=1 selects a subset of same-day matches', async () => {
    const app = makeApp();

    // 2026-12-19 に四麻 (mode=9) を 5 戦・45 局打ったデータを投入
    repo.upsertMatches(
      Array.from({ length: 5 }, (_, i) => ({
        uuid: `pl4-d19-${i + 1}`,
        gameType: 'pl4' as const,
        startTime: 1797650000 + i * 2000,
        endTime: 1797651200 + i * 2000,
        dateJst: '2026-12-19',
        modeId: 9 as const,
        rank: i === 4 ? 4 : 1,
        score: i === 4 ? 12700 : 40000,
        gradingScore: i === 4 ? -127 : 100,
        rawJson: JSON.stringify({
          players: [{ accountId: 106886568, level: 10302 }],
        }),
      })),
    );
    repo.upsertDailyStats({
      gameType: 'pl4',
      dateJst: '2026-12-19',
      modeId: 9,
      matchCount: 5,
      roundCount: 45,
      statsJson: JSON.stringify({
        count: 5,
        rank_rates: [0.8, 0, 0, 0.2],
        rank_avg_score: [40000, null, null, 12700],
        avg_rank: 1.6,
        negative_rate: 0,
        id: 106886568,
      }),
      extendedStatsJson: JSON.stringify({
        count: 45,
        和牌率: 15 / 45,
        放铳率: 9 / 45,
        立直率: 7 / 45,
        副露率: 19 / 45,
        立直和了: 4,
        副露和了: 9,
        默听和了: 2,
        放铳至立直: 5,
        放铳至副露: 4,
        放铳至默听: null,
        放铳时立直率: 2 / 9,
        放铳时副露率: 2 / 9,
        立直后和牌率: 4 / 7,
        立直后放铳率: 2 / 7,
        立直后非瞬间放铳率: 2 / 7,
        一发率: 0.25,
        里宝率: null,
      }),
      updatedAt: '2026-12-19T12:00:00.000Z',
    });

    // 直近 1 戦: 9 局に按分され、和了内訳計 3 回・放銃相手内訳計 2 回で整合する
    const recent1Res = await app.request('/api/overview?gameType=pl4&recent=1');
    expect(recent1Res.status).toBe(200);
    const recent1 = (await recent1Res.json()) as OverviewResponse;
    expect(recent1.isPartialDayEstimated).toBe(true);
    expect(recent1.basic.matchCount).toBe(1);
    expect(recent1.extended.roundCount).toBe(9);
    expect(recent1.extended.riichiWinCount).toBe(1);
    expect(recent1.extended.callWinCount).toBe(2);
    expect(recent1.extended.damaWinCount).toBe(0);
    expect(
      recent1.extended.riichiWinCount +
        recent1.extended.callWinCount +
        recent1.extended.damaWinCount,
    ).toBe(Math.round(recent1.extended.roundCount * recent1.extended.winRate!));
    expect(recent1.extended.dealInToRiichiCount).toBe(1);
    expect(recent1.extended.dealInToCallCount).toBe(1);
    expect(recent1.extended.dealInToDamaCount).toBe(0);
    expect(
      recent1.extended.dealInToRiichiCount +
        recent1.extended.dealInToCallCount +
        recent1.extended.dealInToDamaCount,
    ).toBe(Math.round(recent1.extended.roundCount * recent1.extended.dealInRate!));

    // 直近 5 戦（当日全戦）では按分不要で元の整数回数のまま
    const recent5Res = await app.request('/api/overview?gameType=pl4&recent=5');
    expect(recent5Res.status).toBe(200);
    const recent5 = (await recent5Res.json()) as OverviewResponse;
    expect(recent5.isPartialDayEstimated).toBe(false);
    expect(recent5.extended.roundCount).toBe(45);
    expect(recent5.extended.riichiWinCount).toBe(4);
    expect(recent5.extended.callWinCount).toBe(9);
    expect(recent5.extended.damaWinCount).toBe(2);
    expect(recent5.extended.dealInToRiichiCount).toBe(5);
    expect(recent5.extended.dealInToCallCount).toBe(4);
    expect(recent5.extended.dealInToDamaCount).toBe(0);

    // luck-skill でも recent=1 の立直和了サンプル数が 4 ではなく 1 に按分される
    const lsRes = await app.request('/api/luck-skill?gameType=pl4&recent=1&baseline=room');
    expect(lsRes.status).toBe(200);
    const lsBody = (await lsRes.json()) as LuckSkillResponse;
    const ippatsu = lsBody.summary.luckFactors.find((f) => f.id === 'ippatsuRate');
    const uraDora = lsBody.summary.luckFactors.find((f) => f.id === 'uraDoraRate');
    expect(ippatsu?.sampleSize).toBe(1);
    expect(uraDora?.sampleSize).toBe(1);

    // match_stats を保存すると、同じ recent=1 が按分ではなく 1 試合の実測値 (8局・和了2回・放銃4回) に切り替わる
    repo.upsertMatchStats({
      uuid: 'pl4-d19-5',
      gameType: 'pl4',
      dateJst: '2026-12-19',
      modeId: 9,
      roundCount: 8,
      extendedStatsJson: JSON.stringify({
        count: 8,
        和牌率: 0.25,
        放铳率: 0.5,
        立直率: 0.25,
        副露率: 0.375,
        立直和了: 1,
        副露和了: 1,
        默听和了: null,
        放铳至立直: 2,
        放铳至副露: 2,
        放铳至默听: null,
        放铳时立直率: 0.25,
        放铳时副露率: 0.25,
        立直后放铳率: 0.5,
        立直后非瞬间放铳率: 0.5,
        净打点效率: -1162,
      }),
      updatedAt: '2026-12-19T12:05:00.000Z',
    });

    const exactRes = await app.request('/api/overview?gameType=pl4&recent=1');
    expect(exactRes.status).toBe(200);
    const exact = (await exactRes.json()) as OverviewResponse;
    expect(exact.isPartialDayEstimated).toBe(false);
    expect(exact.basic.matchCount).toBe(1);
    expect(exact.extended.roundCount).toBe(8);
    expect(exact.extended.winRate).toBeCloseTo(0.25);
    expect(exact.extended.dealInRate).toBeCloseTo(0.5);
    expect(exact.extended.netPointEfficiency).toBeCloseTo(-1162);
    expect(exact.extended.riichiWinCount).toBe(1);
    expect(exact.extended.callWinCount).toBe(1);
    expect(exact.extended.damaWinCount).toBe(0);
    expect(exact.extended.dealInToRiichiCount).toBe(2);
    expect(exact.extended.dealInToCallCount).toBe(2);
    expect(exact.extended.dealInToDamaCount).toBe(0);

    // luck-skill の match バケットも match_stats の実測局数 (8局) を使う
    const lsExactRes = await app.request(
      '/api/luck-skill?gameType=pl4&recent=1&bucketMode=match&matchStep=1&baseline=room',
    );
    expect(lsExactRes.status).toBe(200);
    const lsExact = (await lsExactRes.json()) as LuckSkillResponse;
    expect(lsExact.summary.roundCount).toBe(8);
    expect(lsExact.points[0]?.roundCount).toBe(8);
    expect(lsExact.points[0]?.netPointEfficiency).toBeCloseTo(-1162);
  });
});
