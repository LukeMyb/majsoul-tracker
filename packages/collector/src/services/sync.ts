import {
  extractPlayerResult,
  isValidModeId,
  jstDateToEndMs,
  jstDateToStartMs,
  MODE_IDS_BY_GAME_TYPE,
  PlayerExtendedStatsSchema,
  PlayerRecordsResponseSchema,
  PlayerStatsSchema,
  toJstDateString,
} from '@majsoul-tracker/shared';
import type {
  CollectorJobProgress,
  GameType,
  MatchRecord,
  ModeId,
  PlayerRecord,
  SyncStatus,
} from '@majsoul-tracker/shared';
import { AMAE_EPOCH_START_MS } from '../api/client.js';
import type { AmaeApiClient, AmaeApiResponse } from '../api/client.js';
import type { MatchUpsertInput, TrackerRepository } from '../db/repository.js';

export interface SyncLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

const defaultLogger: SyncLogger = {
  info: (msg) => console.log(msg),
  warn: (msg) => console.warn(msg),
  error: (msg) => console.error(msg),
};

export interface SyncExecutionResult {
  readonly gameType: GameType;
  readonly status: SyncStatus;
  readonly newMatchesCount: number;
  readonly updatedDaysCount: number;
  readonly skippedDaysCount: number;
  readonly message: string;
}

export interface BackfillOptions {
  readonly fromDateJst?: string;
  readonly force?: boolean;
  readonly skipRecords?: boolean;
  readonly skipMatchStats?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: CollectorJobProgress) => void;
}

const RECORDS_PAGE_LIMIT = 100;
/**
 * 対局数に対して daily_stats.match_count が不足している日を再同期対象とする猶予期間（最終対局終了から24時間）。
 * 24時間経過後に再取得してもなお不一致の場合は上流データの永続的な差異とみなし、毎回の無限リトライを防ぐ。
 */
const STALE_DAILY_STATS_RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

function checkFailureStatus(
  res: AmaeApiResponse<unknown>,
  context: string,
): { status: 'rate_limited' | 'error'; message: string } | null {
  if (res.rateLimited) {
    return {
      status: 'rate_limited',
      message: `${context}: HTTP 429 Too Many Requests (${res.rawText.slice(0, 200)})`,
    };
  }
  if (res.serverError) {
    return {
      status: 'error',
      message: `${context}: HTTP ${res.status} ${res.statusText}`,
    };
  }
  if (!res.ok) {
    return {
      status: 'error',
      message: `${context}: HTTP ${res.status} ${res.statusText} (${res.rawText.slice(0, 200)})`,
    };
  }
  return null;
}

function toMatchUpsertInput(
  record: PlayerRecord,
  gameType: GameType,
  playerId: number,
  allowedModes: readonly ModeId[],
): MatchUpsertInput | null {
  if (!isValidModeId(record.modeId) || !allowedModes.includes(record.modeId)) {
    return null;
  }
  const result = extractPlayerResult(record, playerId);
  if (!result) {
    return null;
  }
  return {
    uuid: record.uuid,
    gameType,
    startTime: record.startTime,
    endTime: record.endTime,
    dateJst: toJstDateString(record.startTime),
    modeId: record.modeId,
    rank: result.rank,
    score: result.score,
    gradingScore: result.gradingScore,
    rawJson: JSON.stringify(record),
  };
}

async function fetchAndSaveDailyStats(
  repo: TrackerRepository,
  client: AmaeApiClient,
  playerId: number,
  gameType: GameType,
  dateJst: string,
  modeId: ModeId,
  options: { readonly force?: boolean; readonly logger?: SyncLogger } = {},
): Promise<{ status: 'ok'; updated: boolean } | { status: 'rate_limited' | 'error'; message: string }> {
  const force = options.force ?? false;
  const logger = options.logger ?? defaultLogger;
  const startMs = jstDateToStartMs(dateJst);
  const dayEndMs = jstDateToEndMs(dateJst);
  const nowMs = Date.now();
  const latestEndSec = repo.getLatestMatchEndTimeForDayMode(gameType, dateJst, modeId);
  const latestEndMs = latestEndSec !== null ? latestEndSec * 1000 + 999 : 0;
  // 当日（dayEndMs が未来）は現在時刻で上限を切ることで、同一日内に固定の未来 endMs を
  // 繰り返し叩いて CDN/API の古いキャッシュ応答を引き続ける現象を防ぐ。
  const endMs =
    dayEndMs > nowMs
      ? Math.min(dayEndMs, Math.max(startMs, nowMs, latestEndMs))
      : dayEndMs;

  const statsRes = await client.fetchPlayerStats(gameType, {
    playerId,
    startMs,
    endMs,
    modeIds: [modeId],
  });
  const statsFail = checkFailureStatus(statsRes, `${gameType} player_stats (${dateJst}, mode=${modeId})`);
  if (statsFail) {
    return statsFail;
  }
  const parsedStats = PlayerStatsSchema.safeParse(statsRes.data);
  if (!parsedStats.success) {
    return {
      status: 'error',
      message: `${gameType} player_stats スキーマ検証失敗 (${dateJst}, mode=${modeId}): ${parsedStats.error.message}`,
    };
  }

  const existingMatchCount = repo.getDailyStatsMatchCount(gameType, dateJst, modeId);
  if (!force && existingMatchCount !== null && parsedStats.data.count < existingMatchCount) {
    logger.warn(
      `[sync:${gameType}] daily_stats ${dateJst} mode=${modeId}: API応答の対局数 (${parsedStats.data.count}) が既存値 (${existingMatchCount}) より少ないため上書きをスキップ`,
    );
    return { status: 'ok', updated: false };
  }

  const extRes = await client.fetchPlayerExtendedStats(gameType, {
    playerId,
    startMs,
    endMs,
    modeIds: [modeId],
  });
  const extFail = checkFailureStatus(
    extRes,
    `${gameType} player_extended_stats (${dateJst}, mode=${modeId})`,
  );
  if (extFail) {
    return extFail;
  }
  const parsedExt = PlayerExtendedStatsSchema.safeParse(extRes.data);
  if (!parsedExt.success) {
    return {
      status: 'error',
      message: `${gameType} player_extended_stats スキーマ検証失敗 (${dateJst}, mode=${modeId}): ${parsedExt.error.message}`,
    };
  }

  repo.upsertDailyStats({
    gameType,
    dateJst,
    modeId,
    matchCount: parsedStats.data.count,
    roundCount: parsedExt.data.count,
    statsJson: JSON.stringify(parsedStats.data),
    extendedStatsJson: JSON.stringify(parsedExt.data),
    updatedAt: new Date().toISOString(),
  });

  return { status: 'ok', updated: true };
}

async function fetchAndSaveMatchStats(
  repo: TrackerRepository,
  client: AmaeApiClient,
  playerId: number,
  gameType: GameType,
  match: Pick<MatchRecord, 'uuid' | 'startTime' | 'endTime' | 'dateJst' | 'modeId'>,
  options: { readonly force?: boolean; readonly logger?: SyncLogger } = {},
): Promise<
  | { status: 'ok'; updated: boolean; reusedDaily: boolean }
  | { status: 'rate_limited' | 'error'; message: string }
> {
  const force = options.force ?? false;
  const logger = options.logger ?? defaultLogger;

  if (!force && repo.hasMatchStats(match.uuid)) {
    return { status: 'ok', updated: false, reusedDaily: false };
  }

  // 同日同卓が1試合のみかつ daily_stats が1戦分として取得済みの場合は API コールを節約して流用する
  if (!force && repo.countMatchesForDayMode(gameType, match.dateJst, match.modeId) === 1) {
    const daily = repo.getDailyStatsRecord(gameType, match.dateJst, match.modeId);
    if (daily && daily.matchCount === 1 && daily.roundCount > 0) {
      repo.upsertMatchStats({
        uuid: match.uuid,
        gameType,
        dateJst: match.dateJst,
        modeId: match.modeId,
        roundCount: daily.roundCount,
        extendedStatsJson: JSON.stringify(daily.extendedStats),
        updatedAt: new Date().toISOString(),
      });
      return { status: 'ok', updated: true, reusedDaily: true };
    }
  }

  const startMs = match.startTime * 1000;
  const endMs = Math.max(match.startTime, match.endTime) * 1000;
  const extRes = await client.fetchPlayerExtendedStats(gameType, {
    playerId,
    startMs,
    endMs,
    modeIds: [match.modeId],
  });
  const extFail = checkFailureStatus(
    extRes,
    `${gameType} player_extended_stats (match=${match.uuid}, ${match.dateJst}, mode=${match.modeId})`,
  );
  if (extFail) {
    return extFail;
  }

  const parsedExt = PlayerExtendedStatsSchema.safeParse(extRes.data);
  if (!parsedExt.success) {
    return {
      status: 'error',
      message: `${gameType} player_extended_stats スキーマ検証失敗 (match=${match.uuid}): ${parsedExt.error.message}`,
    };
  }

  if (parsedExt.data.count <= 0) {
    logger.warn(
      `[sync:${gameType}] match_stats ${match.uuid} (${match.dateJst}, mode=${match.modeId}): 局数が 0 のため保存をスキップ`,
    );
    return { status: 'ok', updated: false, reusedDaily: false };
  }

  repo.upsertMatchStats({
    uuid: match.uuid,
    gameType,
    dateJst: match.dateJst,
    modeId: match.modeId,
    roundCount: parsedExt.data.count,
    extendedStatsJson: JSON.stringify(parsedExt.data),
    updatedAt: new Date().toISOString(),
  });

  return { status: 'ok', updated: true, reusedDaily: false };
}

export async function syncGameType(
  repo: TrackerRepository,
  client: AmaeApiClient,
  playerId: number,
  gameType: GameType,
  logger: SyncLogger = defaultLogger,
): Promise<SyncExecutionResult> {
  const allowedModes = MODE_IDS_BY_GAME_TYPE[gameType];
  const latestStartTime = repo.getLatestMatchStartTime(gameType);
  const startMs = latestStartTime !== null ? latestStartTime * 1000 : AMAE_EPOCH_START_MS;
  let cursorEndMs = Date.now();

  const newMatches: MatchUpsertInput[] = [];
  const seenUuids = new Set<string>();

  logger.info(
    `[sync:${gameType}] 開始 (ローカル最新 start_time=${latestStartTime ?? 'なし'})`,
  );

  while (cursorEndMs >= startMs) {
    const res = await client.fetchPlayerRecords(gameType, {
      playerId,
      startMs,
      endMs: cursorEndMs,
      modeIds: allowedModes,
      limit: RECORDS_PAGE_LIMIT,
      descending: true,
    });

    const fail = checkFailureStatus(res, `${gameType} player_records`);
    if (fail) {
      repo.insertSyncLog({
        gameType,
        runType: 'sync',
        status: fail.status,
        newMatchesCount: 0,
        updatedDaysCount: 0,
        message: fail.message,
      });
      logger.error(`[sync:${gameType}] 中断: ${fail.message}`);
      return {
        gameType,
        status: fail.status,
        newMatchesCount: 0,
        updatedDaysCount: 0,
        skippedDaysCount: 0,
        message: fail.message,
      };
    }

    const parsed = PlayerRecordsResponseSchema.safeParse(res.data);
    if (!parsed.success) {
      const msg = `${gameType} player_records スキーマ検証失敗: ${parsed.error.message}`;
      repo.insertSyncLog({
        gameType,
        runType: 'sync',
        status: 'error',
        message: msg,
      });
      logger.error(`[sync:${gameType}] ${msg}`);
      return {
        gameType,
        status: 'error',
        newMatchesCount: 0,
        updatedDaysCount: 0,
        skippedDaysCount: 0,
        message: msg,
      };
    }

    const page = parsed.data;
    if (page.length === 0) {
      break;
    }

    const existingUuids = repo.getExistingMatchUuids(page.map((r) => r.uuid));
    let encounteredExisting = false;
    let oldestStartTime = Infinity;

    for (const record of page) {
      if (record.startTime < oldestStartTime) {
        oldestStartTime = record.startTime;
      }
      if (existingUuids.has(record.uuid)) {
        encounteredExisting = true;
        continue;
      }
      if (seenUuids.has(record.uuid)) {
        continue;
      }
      const input = toMatchUpsertInput(record, gameType, playerId, allowedModes);
      if (input) {
        seenUuids.add(record.uuid);
        newMatches.push(input);
      }
    }

    if (encounteredExisting || page.length < RECORDS_PAGE_LIMIT) {
      break;
    }

    const nextCursor = oldestStartTime * 1000 - 1;
    if (!Number.isFinite(nextCursor) || nextCursor >= cursorEndMs) {
      break;
    }
    cursorEndMs = nextCursor;
  }

  if (newMatches.length > 0) {
    repo.upsertMatches(newMatches);
    logger.info(`[sync:${gameType}] 新規対局 ${newMatches.length} 件を保存`);
  }

  const targetMap = new Map<string, { dateJst: string; modeId: ModeId }>();
  for (const m of newMatches) {
    const key = `${m.dateJst}#${m.modeId}`;
    if (!targetMap.has(key)) {
      targetMap.set(key, { dateJst: m.dateJst, modeId: m.modeId });
    }
  }

  // 対局数に対して daily_stats.match_count が不足・欠損している日（API反映遅れやキャッシュヒット等）も再同期対象に含める
  const staleTargets = repo.getStaleDailyStatsTargets(gameType);
  for (const stale of staleTargets) {
    const key = `${stale.dateJst}#${stale.modeId}`;
    if (targetMap.has(key)) {
      continue;
    }
    const updatedAtMs = stale.dailyUpdatedAt ? Date.parse(stale.dailyUpdatedAt) : Number.NaN;
    const withinRetryWindow =
      stale.dailyMatchCount === null ||
      !Number.isFinite(updatedAtMs) ||
      updatedAtMs < stale.maxEndTime * 1000 + STALE_DAILY_STATS_RETRY_WINDOW_MS;
    if (withinRetryWindow) {
      targetMap.set(key, { dateJst: stale.dateJst, modeId: stale.modeId });
    }
  }

  const targets = [...targetMap.values()].sort(
    (a, b) => a.dateJst.localeCompare(b.dateJst) || a.modeId - b.modeId,
  );

  // 新規対局＋直近24時間以内で match_stats 未取得の対局を試合単位スタッツ取得対象に含める
  const matchStatsTargetMap = new Map<
    string,
    Pick<MatchRecord, 'uuid' | 'startTime' | 'endTime' | 'dateJst' | 'modeId'>
  >();
  for (const m of newMatches) {
    matchStatsTargetMap.set(m.uuid, m);
  }
  const recentMissingMatchStats = repo.getMatchesMissingMatchStats(gameType, {
    minEndTimeSec: Math.floor((Date.now() - STALE_DAILY_STATS_RETRY_WINDOW_MS) / 1000),
    order: 'asc',
  });
  for (const m of recentMissingMatchStats) {
    if (!matchStatsTargetMap.has(m.uuid)) {
      matchStatsTargetMap.set(m.uuid, m);
    }
  }
  const matchStatsTargets = [...matchStatsTargetMap.values()].sort(
    (a, b) => a.startTime - b.startTime,
  );

  if (newMatches.length === 0 && targets.length === 0 && matchStatsTargets.length === 0) {
    const msg = '新規対局なし';
    repo.insertSyncLog({
      gameType,
      runType: 'sync',
      status: 'no_update',
      newMatchesCount: 0,
      updatedDaysCount: 0,
      message: msg,
    });
    logger.info(`[sync:${gameType}] 新規対局 0 件のため終了 (daily_stats APIはスキップ)`);
    return {
      gameType,
      status: 'no_update',
      newMatchesCount: 0,
      updatedDaysCount: 0,
      skippedDaysCount: 0,
      message: msg,
    };
  }

  let updatedDaysCount = 0;
  for (const [idx, target] of targets.entries()) {
    logger.info(
      `[sync:${gameType}] daily_stats 取得 (${idx + 1}/${targets.length}): ${target.dateJst} mode=${target.modeId}`,
    );
    const statResult = await fetchAndSaveDailyStats(
      repo,
      client,
      playerId,
      gameType,
      target.dateJst,
      target.modeId,
      { logger },
    );
    if (statResult.status !== 'ok') {
      repo.insertSyncLog({
        gameType,
        runType: 'sync',
        status: statResult.status,
        newMatchesCount: newMatches.length,
        updatedDaysCount,
        message: statResult.message,
      });
      logger.error(`[sync:${gameType}] 中断: ${statResult.message}`);
      return {
        gameType,
        status: statResult.status,
        newMatchesCount: newMatches.length,
        updatedDaysCount,
        skippedDaysCount: 0,
        message: statResult.message,
      };
    }
    if (statResult.updated) {
      updatedDaysCount += 1;
    }
  }

  let updatedMatchStatsCount = 0;
  for (const [idx, match] of matchStatsTargets.entries()) {
    logger.info(
      `[sync:${gameType}] match_stats 取得 (${idx + 1}/${matchStatsTargets.length}): ${match.dateJst} mode=${match.modeId} (${match.uuid})`,
    );
    const matchStatRes = await fetchAndSaveMatchStats(repo, client, playerId, gameType, match, {
      logger,
    });
    if (matchStatRes.status !== 'ok') {
      repo.insertSyncLog({
        gameType,
        runType: 'sync',
        status: matchStatRes.status,
        newMatchesCount: newMatches.length,
        updatedDaysCount,
        message: matchStatRes.message,
      });
      logger.error(`[sync:${gameType}] 中断: ${matchStatRes.message}`);
      return {
        gameType,
        status: matchStatRes.status,
        newMatchesCount: newMatches.length,
        updatedDaysCount,
        skippedDaysCount: 0,
        message: matchStatRes.message,
      };
    }
    if (matchStatRes.updated) {
      updatedMatchStatsCount += 1;
    }
  }

  const msg = `新規対局 ${newMatches.length} 件、日別スタッツ ${updatedDaysCount} 件、試合別スタッツ ${updatedMatchStatsCount} 件を更新`;
  repo.insertSyncLog({
    gameType,
    runType: 'sync',
    status: 'success',
    newMatchesCount: newMatches.length,
    updatedDaysCount,
    message: msg,
  });
  logger.info(`[sync:${gameType}] 完了: ${msg}`);

  return {
    gameType,
    status: 'success',
    newMatchesCount: newMatches.length,
    updatedDaysCount,
    skippedDaysCount: 0,
    message: msg,
  };
}

export async function backfillGameType(
  repo: TrackerRepository,
  client: AmaeApiClient,
  playerId: number,
  gameType: GameType,
  options: BackfillOptions = {},
  logger: SyncLogger = defaultLogger,
): Promise<SyncExecutionResult> {
  const allowedModes = MODE_IDS_BY_GAME_TYPE[gameType];
  const startMs = options.fromDateJst
    ? jstDateToStartMs(options.fromDateJst)
    : AMAE_EPOCH_START_MS;
  let cursorEndMs = Date.now();
  const force = options.force ?? false;
  const skipRecords = options.skipRecords ?? false;
  const skipMatchStats = options.skipMatchStats ?? false;

  let totalNewMatches = 0;
  let totalFetchedMatches = 0;
  let pageCount = 0;

  logger.info(
    `[backfill:${gameType}] 開始 (from=${options.fromDateJst ?? '全期間'}, force=${force}, skipRecords=${skipRecords})`,
  );

  const emitProgress = (progress: CollectorJobProgress) => {
    options.onProgress?.(progress);
  };

  emitProgress({
    gameType,
    phase: 'records',
    fetchedMatches: 0,
    newMatches: 0,
    processedDays: 0,
    totalDays: 0,
    skippedDays: 0,
    message: '対局履歴を取得中...',
  });

  while (!skipRecords && cursorEndMs >= startMs) {
    if (options.signal?.aborted) {
      const msg = `中断されました（対局 ${totalNewMatches} 件を保存済み）`;
      repo.insertSyncLog({
        gameType,
        runType: 'backfill',
        status: 'cancelled',
        newMatchesCount: totalNewMatches,
        updatedDaysCount: 0,
        message: msg,
      });
      logger.warn(`[backfill:${gameType}] ${msg}`);
      return {
        gameType,
        status: 'cancelled',
        newMatchesCount: totalNewMatches,
        updatedDaysCount: 0,
        skippedDaysCount: 0,
        message: msg,
      };
    }

    pageCount += 1;
    const res = await client.fetchPlayerRecords(gameType, {
      playerId,
      startMs,
      endMs: cursorEndMs,
      modeIds: allowedModes,
      limit: RECORDS_PAGE_LIMIT,
      descending: true,
    });

    const fail = checkFailureStatus(res, `${gameType} player_records (page=${pageCount})`);
    if (fail) {
      repo.insertSyncLog({
        gameType,
        runType: 'backfill',
        status: fail.status,
        newMatchesCount: totalNewMatches,
        updatedDaysCount: 0,
        message: fail.message,
      });
      logger.error(`[backfill:${gameType}] 中断: ${fail.message}`);
      return {
        gameType,
        status: fail.status,
        newMatchesCount: totalNewMatches,
        updatedDaysCount: 0,
        skippedDaysCount: 0,
        message: fail.message,
      };
    }

    const parsed = PlayerRecordsResponseSchema.safeParse(res.data);
    if (!parsed.success) {
      const msg = `${gameType} player_records スキーマ検証失敗: ${parsed.error.message}`;
      repo.insertSyncLog({
        gameType,
        runType: 'backfill',
        status: 'error',
        newMatchesCount: totalNewMatches,
        message: msg,
      });
      logger.error(`[backfill:${gameType}] ${msg}`);
      return {
        gameType,
        status: 'error',
        newMatchesCount: totalNewMatches,
        updatedDaysCount: 0,
        skippedDaysCount: 0,
        message: msg,
      };
    }

    const page = parsed.data;
    if (page.length === 0) {
      break;
    }

    const existingUuids = repo.getExistingMatchUuids(page.map((r) => r.uuid));
    const upsertBatch: MatchUpsertInput[] = [];
    let oldestStartTime = Infinity;

    for (const record of page) {
      if (record.startTime < oldestStartTime) {
        oldestStartTime = record.startTime;
      }
      const input = toMatchUpsertInput(record, gameType, playerId, allowedModes);
      if (input) {
        upsertBatch.push(input);
        if (!existingUuids.has(record.uuid)) {
          totalNewMatches += 1;
        }
      }
    }

    repo.upsertMatches(upsertBatch);
    totalFetchedMatches += upsertBatch.length;
    logger.info(
      `[backfill:${gameType}] records page ${pageCount}: ${page.length} 件取得 (累計 ${totalFetchedMatches} 件 / 新規 ${totalNewMatches} 件)`,
    );
    emitProgress({
      gameType,
      phase: 'records',
      fetchedMatches: totalFetchedMatches,
      newMatches: totalNewMatches,
      processedDays: 0,
      totalDays: 0,
      skippedDays: 0,
      message: `対局履歴を取得中 (${totalFetchedMatches} 件取得 / 新規 ${totalNewMatches} 件)`,
    });

    if (page.length < RECORDS_PAGE_LIMIT) {
      break;
    }

    const nextCursor = oldestStartTime * 1000 - 1;
    if (!Number.isFinite(nextCursor) || nextCursor >= cursorEndMs) {
      break;
    }
    cursorEndMs = nextCursor;
  }

  const dayModes = repo.getDistinctMatchDayModes(gameType, options.fromDateJst);
  logger.info(
    `[backfill:${gameType}] 対象 (date_jst, mode_id) 組み合わせ数: ${dayModes.length}`,
  );

  let updatedDaysCount = 0;
  let skippedDaysCount = 0;

  emitProgress({
    gameType,
    phase: 'daily_stats',
    fetchedMatches: totalFetchedMatches,
    newMatches: totalNewMatches,
    processedDays: 0,
    totalDays: dayModes.length,
    skippedDays: 0,
    message: `日別スタッツ取得準備中 (0/${dayModes.length})`,
  });

  for (const [idx, item] of dayModes.entries()) {
    if (options.signal?.aborted) {
      const msg = `中断されました（新規対局 ${totalNewMatches} 件、日別スタッツ ${updatedDaysCount}/${dayModes.length} 件更新）`;
      repo.insertSyncLog({
        gameType,
        runType: 'backfill',
        status: 'cancelled',
        newMatchesCount: totalNewMatches,
        updatedDaysCount,
        message: msg,
      });
      logger.warn(`[backfill:${gameType}] ${msg}`);
      return {
        gameType,
        status: 'cancelled',
        newMatchesCount: totalNewMatches,
        updatedDaysCount,
        skippedDaysCount,
        message: msg,
      };
    }

    const existingDailyCount = repo.getDailyStatsMatchCount(gameType, item.dateJst, item.modeId);
    if (!force && existingDailyCount !== null && existingDailyCount >= item.matchCount) {
      skippedDaysCount += 1;
      emitProgress({
        gameType,
        phase: 'daily_stats',
        fetchedMatches: totalFetchedMatches,
        newMatches: totalNewMatches,
        processedDays: idx + 1,
        totalDays: dayModes.length,
        skippedDays: skippedDaysCount,
        message: `日別スタッツ確認中 (${idx + 1}/${dayModes.length})`,
      });
      continue;
    }

    logger.info(
      `[backfill:${gameType}] daily_stats 取得 (${idx + 1}/${dayModes.length}): ${item.dateJst} mode=${item.modeId} (対局数=${item.matchCount})`,
    );
    emitProgress({
      gameType,
      phase: 'daily_stats',
      fetchedMatches: totalFetchedMatches,
      newMatches: totalNewMatches,
      processedDays: idx,
      totalDays: dayModes.length,
      skippedDays: skippedDaysCount,
      message: `日別スタッツ取得中 (${idx + 1}/${dayModes.length}): ${item.dateJst}`,
    });

    const statResult = await fetchAndSaveDailyStats(
      repo,
      client,
      playerId,
      gameType,
      item.dateJst,
      item.modeId,
      { force, logger },
    );

    if (statResult.status !== 'ok') {
      repo.insertSyncLog({
        gameType,
        runType: 'backfill',
        status: statResult.status,
        newMatchesCount: totalNewMatches,
        updatedDaysCount,
        message: statResult.message,
      });
      logger.error(
        `[backfill:${gameType}] 中断 (次回再実行で続きから再開可能): ${statResult.message}`,
      );
      return {
        gameType,
        status: statResult.status,
        newMatchesCount: totalNewMatches,
        updatedDaysCount,
        skippedDaysCount,
        message: statResult.message,
      };
    }

    if (statResult.updated) {
      updatedDaysCount += 1;
    }
    emitProgress({
      gameType,
      phase: 'daily_stats',
      fetchedMatches: totalFetchedMatches,
      newMatches: totalNewMatches,
      processedDays: idx + 1,
      totalDays: dayModes.length,
      skippedDays: skippedDaysCount,
      message: `日別スタッツ取得完了 (${idx + 1}/${dayModes.length}): ${item.dateJst}`,
    });
  }

  let updatedMatchStatsCount = 0;
  let reusedMatchStatsCount = 0;
  if (!skipMatchStats) {
    const targetMatches = force
      ? repo.queryMatches({ gameType, from: options.fromDateJst }, { order: 'desc' })
      : repo.getMatchesMissingMatchStats(gameType, {
          fromDateJst: options.fromDateJst,
          order: 'desc',
        });

    if (targetMatches.length > 0) {
      logger.info(
        `[backfill:${gameType}] 試合別スタッツ取得対象: ${targetMatches.length} 件（新しい対局から順に取得）`,
      );
      emitProgress({
        gameType,
        phase: 'match_stats',
        fetchedMatches: totalFetchedMatches,
        newMatches: totalNewMatches,
        processedDays: 0,
        totalDays: targetMatches.length,
        skippedDays: skippedDaysCount,
        message: `試合別スタッツ取得準備中 (0/${targetMatches.length})`,
      });

      for (const [idx, match] of targetMatches.entries()) {
        if (options.signal?.aborted) {
          const msg = `中断されました（新規対局 ${totalNewMatches} 件、日別スタッツ ${updatedDaysCount} 件、試合別スタッツ ${updatedMatchStatsCount}/${targetMatches.length} 件更新）`;
          repo.insertSyncLog({
            gameType,
            runType: 'backfill',
            status: 'cancelled',
            newMatchesCount: totalNewMatches,
            updatedDaysCount,
            message: msg,
          });
          logger.warn(`[backfill:${gameType}] ${msg}`);
          return {
            gameType,
            status: 'cancelled',
            newMatchesCount: totalNewMatches,
            updatedDaysCount,
            skippedDaysCount,
            message: msg,
          };
        }

        emitProgress({
          gameType,
          phase: 'match_stats',
          fetchedMatches: totalFetchedMatches,
          newMatches: totalNewMatches,
          processedDays: idx,
          totalDays: targetMatches.length,
          skippedDays: skippedDaysCount,
          message: `試合別スタッツ取得中 (${idx + 1}/${targetMatches.length}): ${match.dateJst}`,
        });

        const matchStatRes = await fetchAndSaveMatchStats(repo, client, playerId, gameType, match, {
          force,
          logger,
        });

        if (matchStatRes.status !== 'ok') {
          repo.insertSyncLog({
            gameType,
            runType: 'backfill',
            status: matchStatRes.status,
            newMatchesCount: totalNewMatches,
            updatedDaysCount,
            message: matchStatRes.message,
          });
          logger.error(
            `[backfill:${gameType}] 中断 (次回再実行で続きから再開可能): ${matchStatRes.message}`,
          );
          return {
            gameType,
            status: matchStatRes.status,
            newMatchesCount: totalNewMatches,
            updatedDaysCount,
            skippedDaysCount,
            message: matchStatRes.message,
          };
        }

        if (matchStatRes.updated) {
          updatedMatchStatsCount += 1;
          if (matchStatRes.reusedDaily) {
            reusedMatchStatsCount += 1;
          } else {
            logger.info(
              `[backfill:${gameType}] match_stats 取得 (${idx + 1}/${targetMatches.length}): ${match.dateJst} mode=${match.modeId} (${match.uuid})`,
            );
          }
        }

        emitProgress({
          gameType,
          phase: 'match_stats',
          fetchedMatches: totalFetchedMatches,
          newMatches: totalNewMatches,
          processedDays: idx + 1,
          totalDays: targetMatches.length,
          skippedDays: skippedDaysCount,
          message: `試合別スタッツ取得中 (${idx + 1}/${targetMatches.length}): ${match.dateJst}`,
        });
      }
    }
  }

  const matchStatsSummary =
    updatedMatchStatsCount > 0
      ? `、試合別スタッツ ${updatedMatchStatsCount} 件更新${reusedMatchStatsCount > 0 ? `（うち日別流用 ${reusedMatchStatsCount} 件）` : ''}`
      : '';
  const msg = `新規対局 ${totalNewMatches} 件、日別スタッツ ${updatedDaysCount} 件更新（既存スキップ ${skippedDaysCount} 件）${matchStatsSummary}`;
  emitProgress({
    gameType,
    phase: 'done',
    fetchedMatches: totalFetchedMatches,
    newMatches: totalNewMatches,
    processedDays: dayModes.length,
    totalDays: dayModes.length,
    skippedDays: skippedDaysCount,
    message: msg,
  });
  repo.insertSyncLog({
    gameType,
    runType: 'backfill',
    status: 'success',
    newMatchesCount: totalNewMatches,
    updatedDaysCount,
    message: msg,
  });
  logger.info(`[backfill:${gameType}] 完了: ${msg}`);

  return {
    gameType,
    status: 'success',
    newMatchesCount: totalNewMatches,
    updatedDaysCount,
    skippedDaysCount,
    message: msg,
  };
}
