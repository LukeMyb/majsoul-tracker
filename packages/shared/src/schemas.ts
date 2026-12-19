import { z } from 'zod';
import { GAME_TYPES } from './constants.js';
import type { GameType, ModeId } from './constants.js';

export const GameTypeSchema = z.enum(GAME_TYPES);

export const PlayerRecordPlayerSchema = z.object({
  accountId: z.number(),
  nickname: z.string(),
  level: z.number(),
  score: z.number(),
  gradingScore: z.number().optional().default(0),
});

export const PlayerRecordSchema = z
  .object({
    _id: z.string().optional(),
    modeId: z.number(),
    uuid: z.string(),
    startTime: z.number(),
    endTime: z.number(),
    players: z.array(PlayerRecordPlayerSchema).min(3).max(4),
  })
  .passthrough();

export const PlayerRecordsResponseSchema = z.array(PlayerRecordSchema);

export const PlayerLevelSchema = z.object({
  id: z.number(),
  score: z.number(),
  delta: z.number(),
});

export const PlayerStatsSchema = z
  .object({
    count: z.number(),
    level: PlayerLevelSchema.optional(),
    max_level: PlayerLevelSchema.optional(),
    rank_rates: z.array(z.number().nullable()),
    rank_avg_score: z.array(z.number().nullable()),
    avg_rank: z.number().nullable(),
    negative_rate: z.number().nullable(),
    id: z.number(),
    nickname: z.string().optional(),
    played_modes: z.array(z.number()).optional(),
  })
  .passthrough();

const nullableNumber = z.number().nullable().optional();

export const PlayerExtendedStatsSchema = z
  .object({
    count: z.number(),
    id: z.number().optional(),
    played_modes: z.array(z.number()).optional(),
    // 基本・和了・放銃・副露・立直
    和牌率: nullableNumber,
    自摸率: nullableNumber,
    默听率: nullableNumber,
    放铳率: nullableNumber,
    副露率: nullableNumber,
    立直率: nullableNumber,
    平均打点: nullableNumber,
    最大连庄: nullableNumber,
    和了巡数: nullableNumber,
    平均铳点: nullableNumber,
    流局率: nullableNumber,
    流听率: nullableNumber,
    一发率: nullableNumber,
    里宝率: nullableNumber,
    被炸率: nullableNumber,
    平均被炸点数: nullableNumber,
    放铳时立直率: nullableNumber,
    放铳时副露率: nullableNumber,
    立直后放铳率: nullableNumber,
    立直后非瞬间放铳率: nullableNumber,
    副露后放铳率: nullableNumber,
    立直后和牌率: nullableNumber,
    副露后和牌率: nullableNumber,
    立直后流局率: nullableNumber,
    副露后流局率: nullableNumber,
    放铳至立直: nullableNumber,
    放铳至副露: nullableNumber,
    放铳至默听: nullableNumber,
    立直和了: nullableNumber,
    副露和了: nullableNumber,
    默听和了: nullableNumber,
    立直巡目: nullableNumber,
    立直收支: nullableNumber,
    立直收入: nullableNumber,
    立直支出: nullableNumber,
    先制率: nullableNumber,
    追立率: nullableNumber,
    被追率: nullableNumber,
    振听立直率: nullableNumber,
    立直好型: nullableNumber,
    立直多面: nullableNumber,
    立直好型2: nullableNumber,
    最大累计番数: nullableNumber,
    打点效率: nullableNumber,
    铳点损失: nullableNumber,
    净打点效率: nullableNumber,
    平均起手向听: nullableNumber,
    平均起手向听亲: nullableNumber,
    平均起手向听子: nullableNumber,
  })
  .passthrough();

export type PlayerRecordPlayer = z.infer<typeof PlayerRecordPlayerSchema>;
export type PlayerRecord = z.infer<typeof PlayerRecordSchema>;
export type PlayerLevel = z.infer<typeof PlayerLevelSchema>;
export type PlayerStats = z.infer<typeof PlayerStatsSchema>;
export type PlayerExtendedStats = z.infer<typeof PlayerExtendedStatsSchema>;

export interface MatchRecord {
  readonly uuid: string;
  readonly gameType: GameType;
  readonly startTime: number;
  readonly endTime: number;
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly rank: number;
  readonly score: number;
  readonly gradingScore: number;
  readonly rawJson?: string;
}

export interface DailyStatsRecord {
  readonly gameType: GameType;
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly matchCount: number;
  readonly roundCount: number;
  readonly stats: PlayerStats;
  readonly extendedStats: PlayerExtendedStats;
  readonly updatedAt: string;
}

export interface MatchStatsRecord {
  readonly uuid: string;
  readonly gameType: GameType;
  readonly dateJst: string;
  readonly modeId: ModeId;
  readonly roundCount: number;
  readonly extendedStats: PlayerExtendedStats;
  readonly updatedAt: string;
}

export type MilestoneGameType = GameType | 'all';

export interface Milestone {
  readonly id: number;
  readonly gameType: MilestoneGameType;
  readonly dateJst: string;
  readonly title: string;
  readonly memo: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type SyncRunType = 'sync' | 'backfill';
export type SyncStatus = 'success' | 'no_update' | 'rate_limited' | 'error' | 'cancelled';

export interface SyncLog {
  readonly id: number;
  readonly gameType: GameType;
  readonly runType: SyncRunType;
  readonly status: SyncStatus;
  readonly newMatchesCount: number;
  readonly updatedDaysCount: number;
  readonly message: string | null;
  readonly executedAt: string;
}

export interface PlayerMeta {
  readonly playerId: number;
  readonly name: string;
  readonly memo: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * 対局レコードの players 配列（座席順）から指定プレイヤーの順位・素点・段位pt変動を算出する。
 * 同点の場合は座席順（配列インデックス昇順＝起家寄り）を上位とする。
 */
export function extractPlayerResult(
  record: PlayerRecord,
  playerId: number,
): { rank: number; score: number; gradingScore: number } | null {
  const indexed = record.players.map((p, seat) => ({ ...p, seat }));
  indexed.sort((a, b) => b.score - a.score || a.seat - b.seat);
  const rankIndex = indexed.findIndex((p) => p.accountId === playerId);
  if (rankIndex === -1) {
    return null;
  }
  const me = indexed[rankIndex]!;
  return {
    rank: rankIndex + 1,
    score: me.score,
    gradingScore: me.gradingScore,
  };
}

/**
 * matches.raw_json から指定プレイヤーの段位ID（level）を安全に抽出する。
 */
export function extractPlayerLevel(
  rawJson: string | undefined,
  playerId: number,
): number | null {
  if (!rawJson) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson) as {
      players?: Array<{ accountId?: unknown; level?: unknown }>;
    };
    if (!Array.isArray(parsed.players)) {
      return null;
    }
    const me = parsed.players.find((p) => p.accountId === playerId);
    return typeof me?.level === 'number' && Number.isInteger(me.level) ? me.level : null;
  } catch {
    return null;
  }
}

/**
 * matches.raw_json から指定プレイヤーのニックネームを安全に抽出する。
 */
export function extractPlayerNickname(
  rawJson: string | undefined,
  playerId: number,
): string | null {
  if (!rawJson) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson) as {
      players?: Array<{ accountId?: unknown; nickname?: unknown }>;
    };
    if (!Array.isArray(parsed.players)) {
      return null;
    }
    const me = parsed.players.find((p) => p.accountId === playerId);
    if (typeof me?.nickname === 'string') {
      const trimmed = me.nickname.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    return null;
  } catch {
    return null;
  }
}
