import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jstDateToEndMs, todayJst } from '@majsoul-tracker/shared';
import type { AmaeApiClient, FetchStatsParams } from '../api/client.js';
import { openDatabase } from '../db/database.js';
import type { SqliteDatabase } from '../db/database.js';
import { TrackerRepository } from '../db/repository.js';
import { backfillGameType, syncGameType } from './sync.js';

const PLAYER_ID = 106886568;

const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

function makeOkResponse<T>(data: T) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    rateLimited: false,
    serverError: false,
    networkError: false,
    url: 'https://example.com/mock',
    rawText: JSON.stringify(data),
    data,
  };
}

describe('syncGameType & backfillGameType daily_stats consistency', () => {
  let db: SqliteDatabase;
  let repo: TrackerRepository;

  beforeEach(() => {
    db = openDatabase(':memory:');
    repo = new TrackerRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it('caps endMs to current time when fetching daily_stats for today', async () => {
    const today = todayJst();
    const nowSec = Math.floor(Date.now() / 1000);
    const receivedStatsParams: FetchStatsParams[] = [];

    const mockClient = {
      async fetchPlayerRecords() {
        return makeOkResponse([
          {
            modeId: 24,
            uuid: 'today-1',
            startTime: nowSec - 1200,
            endTime: nowSec - 600,
            players: [
              { accountId: PLAYER_ID, nickname: 'test', level: 20402, score: 55000, gradingScore: 200 },
              { accountId: 1, nickname: 'B', level: 20402, score: 30000, gradingScore: 0 },
              { accountId: 2, nickname: 'C', level: 20402, score: 20000, gradingScore: -200 },
            ],
          },
        ]);
      },
      async fetchPlayerStats(_gt: string, params: FetchStatsParams) {
        receivedStatsParams.push(params);
        return makeOkResponse({
          count: 1,
          level: { id: 20402, score: 1600, delta: 200 },
          rank_rates: [1, 0, 0],
          rank_avg_score: [55000, null, null],
          avg_rank: 1,
          negative_rate: 0,
          id: PLAYER_ID,
        });
      },
      async fetchPlayerExtendedStats() {
        return makeOkResponse({ count: 8 });
      },
    } as unknown as AmaeApiClient;

    const result = await syncGameType(repo, mockClient, PLAYER_ID, 'pl3', silentLogger);
    expect(result.status).toBe('success');
    expect(receivedStatsParams).toHaveLength(1);
    const dayEndMs = jstDateToEndMs(today);
    // 23:59:59.999 の固定未来タイムスタンプではなく現在時刻付近で上限を切っていること
    if (Date.now() < dayEndMs - 5000) {
      expect(receivedStatsParams[0]!.endMs).toBeLessThan(dayEndMs);
    }
    expect(receivedStatsParams[0]!.endMs).toBeGreaterThanOrEqual((nowSec - 600) * 1000);
  });

  it('refreshes stale daily_stats when newMatches is 0 within the retry window and skips permanently stale old days', async () => {
    const recentEndSec = Math.floor(Date.now() / 1000) - 3600;
    const oldEndSec = Math.floor(Date.now() / 1000) - 10 * 24 * 60 * 60;

    // 最近のstale日（matches=2, daily_stats=1, updated_at は最終対局直後）
    repo.upsertMatches([
      {
        uuid: 'recent-1',
        gameType: 'pl3',
        startTime: recentEndSec - 2000,
        endTime: recentEndSec - 1500,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 2,
        score: 22600,
        gradingScore: -12,
        rawJson: '{}',
      },
      {
        uuid: 'recent-2',
        gameType: 'pl3',
        startTime: recentEndSec - 1000,
        endTime: recentEndSec,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 3,
        score: 20800,
        gradingScore: -219,
        rawJson: '{}',
      },
      // 過去日で既に24時間以上後に再取得済みの不一致日（無限リトライしないこと）
      {
        uuid: 'old-1',
        gameType: 'pl3',
        startTime: oldEndSec - 2000,
        endTime: oldEndSec - 1500,
        dateJst: '2026-12-01',
        modeId: 24,
        rank: 1,
        score: 50000,
        gradingScore: 200,
        rawJson: '{}',
      },
      {
        uuid: 'old-2',
        gameType: 'pl3',
        startTime: oldEndSec - 1000,
        endTime: oldEndSec,
        dateJst: '2026-12-01',
        modeId: 24,
        rank: 1,
        score: 50000,
        gradingScore: 200,
        rawJson: '{}',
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
        level: { id: 20402, score: 2025, delta: -12 },
        rank_rates: [0, 1, 0],
        rank_avg_score: [null, 22600, null],
        avg_rank: 2,
        negative_rate: 0,
        id: PLAYER_ID,
      }),
      extendedStatsJson: JSON.stringify({ count: 8 }),
      updatedAt: new Date((recentEndSec + 600) * 1000).toISOString(),
    });

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-12-01',
      modeId: 24,
      matchCount: 1,
      roundCount: 8,
      statsJson: JSON.stringify({
        count: 1,
        rank_rates: [1, 0, 0],
        rank_avg_score: [50000, null, null],
        avg_rank: 1,
        negative_rate: 0,
        id: PLAYER_ID,
      }),
      extendedStatsJson: JSON.stringify({ count: 8 }),
      updatedAt: new Date((oldEndSec + 48 * 60 * 60) * 1000).toISOString(),
    });

    let statsCallCount = 0;
    const mockClient = {
      async fetchPlayerRecords() {
        return makeOkResponse([]);
      },
      async fetchPlayerStats() {
        statsCallCount += 1;
        return makeOkResponse({
          count: 2,
          level: { id: 20402, score: 2013, delta: -219 },
          rank_rates: [0, 0.5, 0.5],
          rank_avg_score: [null, 22600, 20800],
          avg_rank: 2.5,
          negative_rate: 0,
          id: PLAYER_ID,
        });
      },
      async fetchPlayerExtendedStats() {
        return makeOkResponse({ count: 16 });
      },
    } as unknown as AmaeApiClient;

    const res = await syncGameType(repo, mockClient, PLAYER_ID, 'pl3', silentLogger);
    expect(res.status).toBe('success');
    expect(res.newMatchesCount).toBe(0);
    expect(res.updatedDaysCount).toBe(1);
    expect(statsCallCount).toBe(1);
    expect(repo.getDailyStatsMatchCount('pl3', '2026-12-14', 24)).toBe(2);

    // 次の同期では stale が解消されているため daily_stats API を呼ばずに no_update
    const res2 = await syncGameType(repo, mockClient, PLAYER_ID, 'pl3', silentLogger);
    expect(res2.status).toBe('no_update');
    expect(statsCallCount).toBe(1);
  });

  it('does not overwrite existing daily_stats with a lower match_count from a stale API response', async () => {
    const recentEndSec = Math.floor(Date.now() / 1000) - 1800;
    repo.upsertMatches([
      {
        uuid: 'reg-1',
        gameType: 'pl3',
        startTime: recentEndSec - 2000,
        endTime: recentEndSec - 1500,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 1,
        score: 50000,
        gradingScore: 200,
        rawJson: '{}',
      },
      {
        uuid: 'reg-2',
        gameType: 'pl3',
        startTime: recentEndSec - 1000,
        endTime: recentEndSec - 500,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 2,
        score: 30000,
        gradingScore: 0,
        rawJson: '{}',
      },
      {
        uuid: 'reg-3',
        gameType: 'pl3',
        startTime: recentEndSec - 400,
        endTime: recentEndSec,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 3,
        score: 10000,
        gradingScore: -200,
        rawJson: '{}',
      },
    ]);

    repo.upsertDailyStats({
      gameType: 'pl3',
      dateJst: '2026-12-14',
      modeId: 24,
      matchCount: 2,
      roundCount: 16,
      statsJson: JSON.stringify({
        count: 2,
        rank_rates: [0.5, 0.5, 0],
        rank_avg_score: [50000, 30000, null],
        avg_rank: 1.5,
        negative_rate: 0,
        id: PLAYER_ID,
      }),
      extendedStatsJson: JSON.stringify({ count: 16 }),
      updatedAt: new Date((recentEndSec + 60) * 1000).toISOString(),
    });

    const mockClient = {
      async fetchPlayerRecords() {
        return makeOkResponse([]);
      },
      async fetchPlayerStats() {
        // CDN の古いエッジから count=1 が返ってしまったケース
        return makeOkResponse({
          count: 1,
          rank_rates: [1, 0, 0],
          rank_avg_score: [50000, null, null],
          avg_rank: 1,
          negative_rate: 0,
          id: PLAYER_ID,
        });
      },
      async fetchPlayerExtendedStats() {
        return makeOkResponse({ count: 8 });
      },
    } as unknown as AmaeApiClient;

    const res = await syncGameType(repo, mockClient, PLAYER_ID, 'pl3', silentLogger);
    expect(res.status).toBe('success');
    expect(res.updatedDaysCount).toBe(0);
    // 既存の matchCount=2 が 1 に退行していないこと
    expect(repo.getDailyStatsMatchCount('pl3', '2026-12-14', 24)).toBe(2);
  });

  it('backfillGameType re-fetches stale daily_stats even when force is false', async () => {
    repo.upsertMatches([
      {
        uuid: 'bf-1',
        gameType: 'pl3',
        startTime: 1797200000,
        endTime: 1797200900,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 1,
        score: 50000,
        gradingScore: 200,
        rawJson: '{}',
      },
      {
        uuid: 'bf-2',
        gameType: 'pl3',
        startTime: 1797202000,
        endTime: 1797202900,
        dateJst: '2026-12-14',
        modeId: 24,
        rank: 2,
        score: 30000,
        gradingScore: 0,
        rawJson: '{}',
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
        rank_rates: [1, 0, 0],
        rank_avg_score: [50000, null, null],
        avg_rank: 1,
        negative_rate: 0,
        id: PLAYER_ID,
      }),
      extendedStatsJson: JSON.stringify({ count: 8 }),
      updatedAt: '2026-12-14T10:00:00.000Z',
    });

    const mockClient = {
      async fetchPlayerRecords() {
        return makeOkResponse([]);
      },
      async fetchPlayerStats() {
        return makeOkResponse({
          count: 2,
          rank_rates: [0.5, 0.5, 0],
          rank_avg_score: [50000, 30000, null],
          avg_rank: 1.5,
          negative_rate: 0,
          id: PLAYER_ID,
        });
      },
      async fetchPlayerExtendedStats() {
        return makeOkResponse({ count: 16 });
      },
    } as unknown as AmaeApiClient;

    const res = await backfillGameType(
      repo,
      mockClient,
      PLAYER_ID,
      'pl3',
      { skipRecords: true, force: false },
      silentLogger,
    );
    expect(res.status).toBe('success');
    expect(res.updatedDaysCount).toBe(1);
    expect(res.skippedDaysCount).toBe(0);
    expect(repo.getDailyStatsMatchCount('pl3', '2026-12-14', 24)).toBe(2);
    expect(repo.hasMatchStats('bf-1')).toBe(true);
    expect(repo.hasMatchStats('bf-2')).toBe(true);
  });

  it('syncGameType reuses daily_stats for single-match days and fetches per-match stats for multi-match days', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const today = todayJst();
    const extCalls: FetchStatsParams[] = [];

    const mockClient = {
      async fetchPlayerRecords() {
        return makeOkResponse([
          {
            modeId: 9,
            uuid: 'pl4-m1',
            startTime: nowSec - 3000,
            endTime: nowSec - 2000,
            players: [
              { accountId: PLAYER_ID, nickname: 'me', level: 10302, score: 45000, gradingScore: 100 },
              { accountId: 1, nickname: 'B', level: 10302, score: 25000, gradingScore: 0 },
              { accountId: 2, nickname: 'C', level: 10302, score: 20000, gradingScore: -20 },
              { accountId: 3, nickname: 'D', level: 10302, score: 10000, gradingScore: -80 },
            ],
          },
          {
            modeId: 9,
            uuid: 'pl4-m2',
            startTime: nowSec - 1500,
            endTime: nowSec - 500,
            players: [
              { accountId: PLAYER_ID, nickname: 'me', level: 10302, score: 12700, gradingScore: -127 },
              { accountId: 1, nickname: 'B', level: 10302, score: 40000, gradingScore: 90 },
              { accountId: 2, nickname: 'C', level: 10302, score: 27300, gradingScore: 30 },
              { accountId: 3, nickname: 'D', level: 10302, score: 20000, gradingScore: 7 },
            ],
          },
        ]);
      },
      async fetchPlayerStats() {
        return makeOkResponse({
          count: 2,
          rank_rates: [0.5, 0, 0, 0.5],
          rank_avg_score: [45000, null, null, 12700],
          avg_rank: 2.5,
          negative_rate: 0,
          id: PLAYER_ID,
        });
      },
      async fetchPlayerExtendedStats(_gt: string, params: FetchStatsParams) {
        extCalls.push(params);
        if (params.startMs === (nowSec - 3000) * 1000 && params.endMs === (nowSec - 2000) * 1000) {
          return makeOkResponse({ count: 10, 和牌率: 0.4, 立直和了: 2, 副露和了: 2 });
        }
        if (params.startMs === (nowSec - 1500) * 1000 && params.endMs === (nowSec - 500) * 1000) {
          return makeOkResponse({ count: 8, 和牌率: 0.25, 放铳率: 0.5, 立直和了: 1, 副露和了: 1, 放铳至立直: 2, 放铳至副露: 2 });
        }
        return makeOkResponse({ count: 18, 和牌率: 6 / 18, 放铳率: 4 / 18, 立直和了: 3, 副露和了: 3, 放铳至立直: 2, 放铳至副露: 2 });
      },
    } as unknown as AmaeApiClient;

    const res = await syncGameType(repo, mockClient, PLAYER_ID, 'pl4', silentLogger);
    expect(res.status).toBe('success');
    // 1回は daily_stats、残り2回は各試合の match_stats
    expect(extCalls).toHaveLength(3);
    const saved = repo.queryMatchStatsByUuids(['pl4-m1', 'pl4-m2']);
    expect(saved.get('pl4-m1')?.roundCount).toBe(10);
    expect(saved.get('pl4-m2')?.roundCount).toBe(8);
    expect(saved.get('pl4-m2')?.extendedStats['放铳至立直']).toBe(2);
    expect(saved.get('pl4-m2')?.dateJst).toBe(today);
  });
});
