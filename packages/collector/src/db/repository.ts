import { MODE_IDS_BY_GAME_TYPE } from '@majsoul-tracker/shared';
import type {
  DailyStatsRecord,
  GameType,
  MatchRecord,
  MatchStatsRecord,
  Milestone,
  MilestoneGameType,
  ModeId,
  PlayerExtendedStats,
  PlayerMeta,
  PlayerStats,
  SyncLog,
  SyncRunType,
  SyncStatus,
} from '@majsoul-tracker/shared';
import type { SqliteDatabase } from './database.js';

export interface MatchUpsertInput {
  readonly uuid: string;
  readonly gameType: GameType;
  readonly startTime: number;
  readonly endTime: number;
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly rank: number;
  readonly score: number;
  readonly gradingScore: number;
  readonly rawJson: string;
}

export interface DailyStatsUpsertInput {
  readonly gameType: GameType;
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly matchCount: number;
  readonly roundCount: number;
  readonly statsJson: string;
  readonly extendedStatsJson: string;
  readonly updatedAt: string;
}

export interface MatchStatsUpsertInput {
  readonly uuid: string;
  readonly gameType: GameType;
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly roundCount: number;
  readonly extendedStatsJson: string;
  readonly updatedAt: string;
}

export interface QueryFilter {
  readonly gameType: GameType;
  readonly from?: string;
  readonly to?: string;
  readonly modeIds?: readonly ModeId[];
}

export interface DateRange {
  readonly minDate: string | null;
  readonly maxDate: string | null;
  readonly matchCount: number;
}

export interface MilestoneCreateInput {
  readonly gameType: MilestoneGameType;
  readonly dateJst: string;
  readonly title: string;
  readonly memo?: string;
}

export interface MilestoneUpdateInput {
  readonly gameType?: MilestoneGameType;
  readonly dateJst?: string;
  readonly title?: string;
  readonly memo?: string;
}

export interface SyncLogCreateInput {
  readonly gameType: GameType;
  readonly runType: SyncRunType;
  readonly status: SyncStatus;
  readonly newMatchesCount?: number;
  readonly updatedDaysCount?: number;
  readonly message?: string | null;
  readonly executedAt?: string;
}

export interface PlayerMetaUpsertInput {
  readonly playerId: number;
  readonly name?: string;
  readonly memo?: string;
}

interface RawMatchRow {
  uuid: string;
  game_type: GameType;
  start_time: number;
  end_time: number;
  date_jst: string;
  mode_id: ModeId;
  rank: number;
  score: number;
  grading_score: number;
  raw_json: string;
}

interface RawDailyStatsRow {
  game_type: GameType;
  date_jst: string;
  mode_id: ModeId;
  match_count: number;
  round_count: number;
  stats_json: string;
  extended_stats_json: string;
  updated_at: string;
}

interface RawMatchStatsRow {
  uuid: string;
  game_type: GameType;
  date_jst: string;
  mode_id: ModeId;
  round_count: number;
  extended_stats_json: string;
  updated_at: string;
}

interface RawMilestoneRow {
  id: number;
  game_type: MilestoneGameType;
  date_jst: string;
  title: string;
  memo: string;
  created_at: string;
  updated_at: string;
}

interface RawSyncLogRow {
  id: number;
  game_type: GameType;
  run_type: SyncRunType;
  status: SyncStatus;
  new_matches_count: number;
  updated_days_count: number;
  message: string | null;
  executed_at: string;
}

interface RawPlayerMetaRow {
  id: number;
  player_id: number;
  name: string;
  memo: string;
  created_at: string;
  updated_at: string;
}

function mapMatchRow(row: RawMatchRow, includeRawJson: boolean): MatchRecord {
  const base: MatchRecord = {
    uuid: row.uuid,
    gameType: row.game_type,
    startTime: row.start_time,
    endTime: row.end_time,
    dateJst: row.date_jst,
    modeId: row.mode_id,
    rank: row.rank,
    score: row.score,
    gradingScore: row.grading_score,
  };
  return includeRawJson ? { ...base, rawJson: row.raw_json } : base;
}

function mapDailyStatsRow(row: RawDailyStatsRow): DailyStatsRecord {
  return {
    gameType: row.game_type,
    dateJst: row.date_jst,
    modeId: row.mode_id,
    matchCount: row.match_count,
    roundCount: row.round_count,
    stats: JSON.parse(row.stats_json) as PlayerStats,
    extendedStats: JSON.parse(row.extended_stats_json) as PlayerExtendedStats,
    updatedAt: row.updated_at,
  };
}

function mapMatchStatsRow(row: RawMatchStatsRow): MatchStatsRecord {
  return {
    uuid: row.uuid,
    gameType: row.game_type,
    dateJst: row.date_jst,
    modeId: row.mode_id,
    roundCount: row.round_count,
    extendedStats: JSON.parse(row.extended_stats_json) as PlayerExtendedStats,
    updatedAt: row.updated_at,
  };
}

function mapMilestoneRow(row: RawMilestoneRow): Milestone {
  return {
    id: row.id,
    gameType: row.game_type,
    dateJst: row.date_jst,
    title: row.title,
    memo: row.memo,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSyncLogRow(row: RawSyncLogRow): SyncLog {
  return {
    id: row.id,
    gameType: row.game_type,
    runType: row.run_type,
    status: row.status,
    newMatchesCount: row.new_matches_count,
    updatedDaysCount: row.updated_days_count,
    message: row.message,
    executedAt: row.executed_at,
  };
}

function mapPlayerMetaRow(row: RawPlayerMetaRow): PlayerMeta {
  return {
    playerId: row.player_id,
    name: row.name,
    memo: row.memo,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function buildFilterWhere(filter: QueryFilter): { sql: string; params: unknown[] } {
  const clauses: string[] = ['game_type = ?'];
  const params: unknown[] = [filter.gameType];

  if (filter.from) {
    clauses.push('date_jst >= ?');
    params.push(filter.from);
  }
  if (filter.to) {
    clauses.push('date_jst <= ?');
    params.push(filter.to);
  }
  if (filter.modeIds && filter.modeIds.length > 0) {
    const placeholders = filter.modeIds.map(() => '?').join(', ');
    clauses.push(`mode_id IN (${placeholders})`);
    params.push(...filter.modeIds);
  }

  return { sql: clauses.join(' AND '), params };
}

export class TrackerRepository {
  private readonly db: SqliteDatabase;

  constructor(db: SqliteDatabase) {
    this.db = db;
  }

  // --- matches ---

  getLatestMatchStartTime(gameType: GameType): number | null {
    const row = this.db
      .prepare('SELECT MAX(start_time) AS latest FROM matches WHERE game_type = ?')
      .get(gameType) as { latest: number | null } | undefined;
    return row?.latest ?? null;
  }

  hasMatchUuid(uuid: string): boolean {
    const row = this.db.prepare('SELECT 1 AS found FROM matches WHERE uuid = ?').get(uuid) as
      | { found: number }
      | undefined;
    return row !== undefined;
  }

  getExistingMatchUuids(uuids: readonly string[]): Set<string> {
    if (uuids.length === 0) {
      return new Set();
    }
    const placeholders = uuids.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT uuid FROM matches WHERE uuid IN (${placeholders})`)
      .all(...uuids) as { uuid: string }[];
    return new Set(rows.map((r) => r.uuid));
  }

  upsertMatches(inputs: readonly MatchUpsertInput[]): number {
    if (inputs.length === 0) {
      return 0;
    }
    const stmt = this.db.prepare(`
      INSERT INTO matches (
        uuid, game_type, start_time, end_time, date_jst, mode_id, rank, score, grading_score, raw_json
      ) VALUES (
        @uuid, @gameType, @startTime, @endTime, @dateJst, @modeId, @rank, @score, @gradingScore, @rawJson
      )
      ON CONFLICT(uuid) DO UPDATE SET
        game_type = excluded.game_type,
        start_time = excluded.start_time,
        end_time = excluded.end_time,
        date_jst = excluded.date_jst,
        mode_id = excluded.mode_id,
        rank = excluded.rank,
        score = excluded.score,
        grading_score = excluded.grading_score,
        raw_json = excluded.raw_json
    `);

    const tx = this.db.transaction((rows: readonly MatchUpsertInput[]) => {
      for (const row of rows) {
        stmt.run(row);
      }
    });
    tx(inputs);
    return inputs.length;
  }

  queryMatches(
    filter: QueryFilter,
    options?: {
      readonly order?: 'asc' | 'desc';
      readonly limit?: number;
      readonly offset?: number;
      readonly includeRawJson?: boolean;
    },
  ): MatchRecord[] {
    const { sql, params } = buildFilterWhere(filter);
    const orderDir = options?.order === 'asc' ? 'ASC' : 'DESC';
    const limitClause = options?.limit !== undefined ? ' LIMIT ?' : '';
    const offsetClause = options?.offset !== undefined ? ' OFFSET ?' : '';
    if (options?.limit !== undefined) params.push(options.limit);
    if (options?.offset !== undefined) params.push(options.offset);

    const rows = this.db
      .prepare(
        `SELECT * FROM matches WHERE ${sql} ORDER BY start_time ${orderDir}${limitClause}${offsetClause}`,
      )
      .all(...params) as RawMatchRow[];

    const includeRawJson = options?.includeRawJson ?? false;
    return rows.map((r) => mapMatchRow(r, includeRawJson));
  }

  countMatches(filter: QueryFilter): number {
    const { sql, params } = buildFilterWhere(filter);
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM matches WHERE ${sql}`)
      .get(...params) as { cnt: number };
    return row.cnt;
  }

  getDateRange(gameType: GameType): DateRange {
    const row = this.db
      .prepare(
        'SELECT MIN(date_jst) AS minDate, MAX(date_jst) AS maxDate, COUNT(*) AS matchCount FROM matches WHERE game_type = ?',
      )
      .get(gameType) as DateRange;
    return row;
  }

  getPlayedModeIds(gameType: GameType): ModeId[] {
    const allowed = MODE_IDS_BY_GAME_TYPE[gameType];
    const rows = this.db
      .prepare('SELECT DISTINCT mode_id AS modeId FROM matches WHERE game_type = ? ORDER BY mode_id ASC')
      .all(gameType) as Array<{ modeId: number }>;
    return rows
      .map((r) => r.modeId)
      .filter((id): id is ModeId => allowed.includes(id as ModeId));
  }

  getDistinctMatchDayModes(
    gameType: GameType,
    fromDateJst?: string,
  ): Array<{ dateJst: string; modeId: ModeId; matchCount: number }> {
    const params: unknown[] = [gameType];
    let where = 'game_type = ?';
    if (fromDateJst) {
      where += ' AND date_jst >= ?';
      params.push(fromDateJst);
    }
    const rows = this.db
      .prepare(
        `SELECT date_jst AS dateJst, mode_id AS modeId, COUNT(*) AS matchCount
         FROM matches
         WHERE ${where}
         GROUP BY date_jst, mode_id
         ORDER BY date_jst ASC, mode_id ASC`,
      )
      .all(...params) as Array<{ dateJst: string; modeId: ModeId; matchCount: number }>;
    return rows;
  }

  getLatestMatchEndTimeForDayMode(
    gameType: GameType,
    dateJst: string,
    modeId: ModeId,
  ): number | null {
    const row = this.db
      .prepare(
        'SELECT MAX(end_time) AS latest FROM matches WHERE game_type = ? AND date_jst = ? AND mode_id = ?',
      )
      .get(gameType, dateJst, modeId) as { latest: number | null } | undefined;
    return row?.latest ?? null;
  }

  getStaleDailyStatsTargets(
    gameType: GameType,
    fromDateJst?: string,
  ): Array<{
    dateJst: string;
    modeId: ModeId;
    matchCount: number;
    maxEndTime: number;
    dailyMatchCount: number | null;
    dailyUpdatedAt: string | null;
  }> {
    const params: unknown[] = [gameType];
    let where = 'm.game_type = ?';
    if (fromDateJst) {
      where += ' AND m.date_jst >= ?';
      params.push(fromDateJst);
    }
    const rows = this.db
      .prepare(
        `SELECT
           m.date_jst AS dateJst,
           m.mode_id AS modeId,
           COUNT(*) AS matchCount,
           MAX(m.end_time) AS maxEndTime,
           MAX(d.match_count) AS dailyMatchCount,
           MAX(d.updated_at) AS dailyUpdatedAt
         FROM matches m
         LEFT JOIN daily_stats d
           ON d.game_type = m.game_type
          AND d.date_jst = m.date_jst
          AND d.mode_id = m.mode_id
         WHERE ${where}
         GROUP BY m.date_jst, m.mode_id
         HAVING MAX(d.match_count) IS NULL OR MAX(d.match_count) < COUNT(*)
         ORDER BY m.date_jst ASC, m.mode_id ASC`,
      )
      .all(...params) as Array<{
      dateJst: string;
      modeId: ModeId;
      matchCount: number;
      maxEndTime: number;
      dailyMatchCount: number | null;
      dailyUpdatedAt: string | null;
    }>;
    return rows;
  }

  // --- daily_stats ---

  hasDailyStats(gameType: GameType, dateJst: string, modeId: ModeId): boolean {
    const row = this.db
      .prepare(
        'SELECT 1 AS found FROM daily_stats WHERE game_type = ? AND date_jst = ? AND mode_id = ?',
      )
      .get(gameType, dateJst, modeId) as { found: number } | undefined;
    return row !== undefined;
  }

  getDailyStatsMatchCount(gameType: GameType, dateJst: string, modeId: ModeId): number | null {
    const row = this.db
      .prepare(
        'SELECT match_count AS matchCount FROM daily_stats WHERE game_type = ? AND date_jst = ? AND mode_id = ?',
      )
      .get(gameType, dateJst, modeId) as { matchCount: number } | undefined;
    return row?.matchCount ?? null;
  }

  upsertDailyStats(input: DailyStatsUpsertInput): void {
    this.db
      .prepare(
        `
      INSERT INTO daily_stats (
        game_type, date_jst, mode_id, match_count, round_count, stats_json, extended_stats_json, updated_at
      ) VALUES (
        @gameType, @dateJst, @modeId, @matchCount, @roundCount, @statsJson, @extendedStatsJson, @updatedAt
      )
      ON CONFLICT(game_type, date_jst, mode_id) DO UPDATE SET
        match_count = excluded.match_count,
        round_count = excluded.round_count,
        stats_json = excluded.stats_json,
        extended_stats_json = excluded.extended_stats_json,
        updated_at = excluded.updated_at
    `,
      )
      .run(input);
  }

  queryDailyStats(filter: QueryFilter): DailyStatsRecord[] {
    const { sql, params } = buildFilterWhere(filter);
    const rows = this.db
      .prepare(`SELECT * FROM daily_stats WHERE ${sql} ORDER BY date_jst ASC, mode_id ASC`)
      .all(...params) as RawDailyStatsRow[];
    return rows.map(mapDailyStatsRow);
  }

  getDailyStatsRecord(
    gameType: GameType,
    dateJst: string,
    modeId: ModeId,
  ): DailyStatsRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM daily_stats WHERE game_type = ? AND date_jst = ? AND mode_id = ?',
      )
      .get(gameType, dateJst, modeId) as RawDailyStatsRow | undefined;
    return row ? mapDailyStatsRow(row) : null;
  }

  countMatchesForDayMode(gameType: GameType, dateJst: string, modeId: ModeId): number {
    const row = this.db
      .prepare(
        'SELECT COUNT(*) AS cnt FROM matches WHERE game_type = ? AND date_jst = ? AND mode_id = ?',
      )
      .get(gameType, dateJst, modeId) as { cnt: number };
    return row.cnt;
  }

  // --- match_stats ---

  hasMatchStats(uuid: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS found FROM match_stats WHERE uuid = ?')
      .get(uuid) as { found: number } | undefined;
    return row !== undefined;
  }

  upsertMatchStats(input: MatchStatsUpsertInput): void {
    this.db
      .prepare(
        `
      INSERT INTO match_stats (
        uuid, game_type, date_jst, mode_id, round_count, extended_stats_json, updated_at
      ) VALUES (
        @uuid, @gameType, @dateJst, @modeId, @roundCount, @extendedStatsJson, @updatedAt
      )
      ON CONFLICT(uuid) DO UPDATE SET
        game_type = excluded.game_type,
        date_jst = excluded.date_jst,
        mode_id = excluded.mode_id,
        round_count = excluded.round_count,
        extended_stats_json = excluded.extended_stats_json,
        updated_at = excluded.updated_at
    `,
      )
      .run(input);
  }

  queryMatchStatsByUuids(uuids: readonly string[]): Map<string, MatchStatsRecord> {
    const result = new Map<string, MatchStatsRecord>();
    if (uuids.length === 0) {
      return result;
    }
    const CHUNK_SIZE = 500;
    for (let i = 0; i < uuids.length; i += CHUNK_SIZE) {
      const chunk = uuids.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = this.db
        .prepare(`SELECT * FROM match_stats WHERE uuid IN (${placeholders})`)
        .all(...chunk) as RawMatchStatsRow[];
      for (const row of rows) {
        result.set(row.uuid, mapMatchStatsRow(row));
      }
    }
    return result;
  }

  getMatchesMissingMatchStats(
    gameType: GameType,
    options?: {
      readonly fromDateJst?: string;
      readonly minEndTimeSec?: number;
      readonly order?: 'asc' | 'desc';
    },
  ): MatchRecord[] {
    const clauses: string[] = ['m.game_type = ?', 'ms.uuid IS NULL'];
    const params: unknown[] = [gameType];
    if (options?.fromDateJst) {
      clauses.push('m.date_jst >= ?');
      params.push(options.fromDateJst);
    }
    if (options?.minEndTimeSec !== undefined) {
      clauses.push('m.end_time >= ?');
      params.push(options.minEndTimeSec);
    }
    const orderDir = options?.order === 'asc' ? 'ASC' : 'DESC';
    const rows = this.db
      .prepare(
        `SELECT m.*
         FROM matches m
         LEFT JOIN match_stats ms ON ms.uuid = m.uuid
         WHERE ${clauses.join(' AND ')}
         ORDER BY m.start_time ${orderDir}`,
      )
      .all(...params) as RawMatchRow[];
    return rows.map((r) => mapMatchRow(r, false));
  }

  countMatchStats(gameType: GameType): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM match_stats WHERE game_type = ?')
      .get(gameType) as { cnt: number };
    return row.cnt;
  }

  // --- milestones ---

  listMilestones(gameType?: GameType): Milestone[] {
    if (!gameType) {
      const rows = this.db
        .prepare('SELECT * FROM milestones ORDER BY date_jst DESC, id DESC')
        .all() as RawMilestoneRow[];
      return rows.map(mapMilestoneRow);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM milestones WHERE game_type = ? OR game_type = 'all' ORDER BY date_jst DESC, id DESC`,
      )
      .all(gameType) as RawMilestoneRow[];
    return rows.map(mapMilestoneRow);
  }

  getMilestoneById(id: number): Milestone | null {
    const row = this.db.prepare('SELECT * FROM milestones WHERE id = ?').get(id) as
      | RawMilestoneRow
      | undefined;
    return row ? mapMilestoneRow(row) : null;
  }

  createMilestone(input: MilestoneCreateInput): Milestone {
    const now = new Date().toISOString();
    const info = this.db
      .prepare(
        `INSERT INTO milestones (game_type, date_jst, title, memo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(input.gameType, input.dateJst, input.title, input.memo ?? '', now, now);
    return this.getMilestoneById(Number(info.lastInsertRowid))!;
  }

  updateMilestone(id: number, input: MilestoneUpdateInput): Milestone | null {
    const existing = this.getMilestoneById(id);
    if (!existing) {
      return null;
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE milestones
         SET game_type = ?, date_jst = ?, title = ?, memo = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.gameType ?? existing.gameType,
        input.dateJst ?? existing.dateJst,
        input.title ?? existing.title,
        input.memo ?? existing.memo,
        now,
        id,
      );
    return this.getMilestoneById(id);
  }

  deleteMilestone(id: number): boolean {
    const info = this.db.prepare('DELETE FROM milestones WHERE id = ?').run(id);
    return info.changes > 0;
  }

  // --- sync_logs ---

  insertSyncLog(input: SyncLogCreateInput): SyncLog {
    const executedAt = input.executedAt ?? new Date().toISOString();
    const info = this.db
      .prepare(
        `INSERT INTO sync_logs (
           game_type, run_type, status, new_matches_count, updated_days_count, message, executed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.gameType,
        input.runType,
        input.status,
        input.newMatchesCount ?? 0,
        input.updatedDaysCount ?? 0,
        input.message ?? null,
        executedAt,
      );
    const row = this.db
      .prepare('SELECT * FROM sync_logs WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as RawSyncLogRow;
    return mapSyncLogRow(row);
  }

  getLatestSyncLog(gameType: GameType): SyncLog | null {
    const row = this.db
      .prepare(
        'SELECT * FROM sync_logs WHERE game_type = ? ORDER BY executed_at DESC, id DESC LIMIT 1',
      )
      .get(gameType) as RawSyncLogRow | undefined;
    return row ? mapSyncLogRow(row) : null;
  }

  listSyncLogs(limit = 20): SyncLog[] {
    const rows = this.db
      .prepare('SELECT * FROM sync_logs ORDER BY executed_at DESC, id DESC LIMIT ?')
      .all(limit) as RawSyncLogRow[];
    return rows.map(mapSyncLogRow);
  }

  getLatestSyncExecutedAt(): string | null {
    const row = this.db
      .prepare('SELECT executed_at AS executedAt FROM sync_logs ORDER BY executed_at DESC, id DESC LIMIT 1')
      .get() as { executedAt: string } | undefined;
    return row?.executedAt ?? null;
  }

  getLatestMatchRawJson(): string | null {
    const row = this.db
      .prepare('SELECT raw_json AS rawJson FROM matches ORDER BY start_time DESC LIMIT 1')
      .get() as { rawJson: string } | undefined;
    return row?.rawJson ?? null;
  }

  // --- player_meta ---

  getPlayerMeta(): PlayerMeta | null {
    const row = this.db
      .prepare('SELECT * FROM player_meta WHERE id = 1')
      .get() as RawPlayerMetaRow | undefined;
    return row ? mapPlayerMetaRow(row) : null;
  }

  upsertPlayerMeta(input: PlayerMetaUpsertInput): PlayerMeta {
    const existing = this.getPlayerMeta();
    const now = new Date().toISOString();
    const nextName = input.name !== undefined ? input.name.trim() : (existing?.name ?? '');
    const nextMemo = input.memo !== undefined ? input.memo.trim() : (existing?.memo ?? '');
    const createdAt = existing?.createdAt ?? now;

    this.db
      .prepare(
        `
      INSERT INTO player_meta (id, player_id, name, memo, created_at, updated_at)
      VALUES (1, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        player_id = excluded.player_id,
        name = excluded.name,
        memo = excluded.memo,
        updated_at = excluded.updated_at
    `,
      )
      .run(input.playerId, nextName, nextMemo, createdAt, now);

    return this.getPlayerMeta()!;
  }
}
