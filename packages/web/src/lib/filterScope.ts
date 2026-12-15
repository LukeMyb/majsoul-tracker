import { getModeDefinition, getModesForGameType } from '@majsoul-tracker/shared';
import type { GameType, ModeId, RoomTier, RoundLength } from '@majsoul-tracker/shared';

export type ModeSlot = `${RoomTier}:${RoundLength}`;

export const ALL_MODE_SLOTS: readonly ModeSlot[] = [
  'gold:east',
  'gold:south',
  'jade:east',
  'jade:south',
  'throne:east',
  'throne:south',
];

const MODE_SLOT_SET = new Set<string>(ALL_MODE_SLOTS);

export interface FilterScopeSettings {
  readonly separateByTab: boolean;
  readonly separateByGameType: boolean;
  readonly separateByModes: boolean;
  readonly separateByPlayer: boolean;
}

export const DEFAULT_FILTER_SCOPE_SETTINGS: FilterScopeSettings = {
  separateByTab: true,
  separateByGameType: true,
  separateByModes: false,
  separateByPlayer: false,
};

export function parseFilterScopeSettings(raw: unknown): FilterScopeSettings | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const separateByTab =
    typeof obj.separateByTab === 'boolean'
      ? obj.separateByTab
      : DEFAULT_FILTER_SCOPE_SETTINGS.separateByTab;
  const separateByGameType =
    typeof obj.separateByGameType === 'boolean'
      ? obj.separateByGameType
      : DEFAULT_FILTER_SCOPE_SETTINGS.separateByGameType;
  const separateByModes =
    typeof obj.separateByModes === 'boolean'
      ? obj.separateByModes
      : DEFAULT_FILTER_SCOPE_SETTINGS.separateByModes;
  const separateByPlayer =
    typeof obj.separateByPlayer === 'boolean'
      ? obj.separateByPlayer
      : DEFAULT_FILTER_SCOPE_SETTINGS.separateByPlayer;
  return {
    separateByTab,
    separateByGameType,
    separateByModes,
    separateByPlayer,
  };
}

export function isModeSlot(value: unknown): value is ModeSlot {
  return typeof value === 'string' && MODE_SLOT_SET.has(value);
}

/**
 * ModeId 配列をルール非依存のスロット配列（正規順・重複除去）へ変換する。
 */
export function modeIdsToSlots(modeIds: readonly ModeId[]): readonly ModeSlot[] {
  const seen = new Set<ModeSlot>();
  for (const id of modeIds) {
    const def = getModeDefinition(id);
    if (def) {
      seen.add(`${def.room}:${def.length}`);
    }
  }
  return ALL_MODE_SLOTS.filter((slot) => seen.has(slot));
}

/**
 * スロット配列を指定ルール（三麻/四麻）の ModeId 配列へ変換する。
 */
export function slotsToModeIds(
  gameType: GameType,
  slots: readonly ModeSlot[],
): readonly ModeId[] {
  const slotSet = new Set(slots);
  return getModesForGameType(gameType)
    .filter((m) => slotSet.has(`${m.room}:${m.length}`))
    .map((m) => m.id);
}

/**
 * 選択中の卓から「卓ごとに分離」用の安定シグネチャを生成する。
 * 対局済み全卓（または全6卓・空配列）が選ばれている場合は 'all' を返す。
 */
export function buildModeSignature(
  selectedModes: readonly ModeId[],
  playedModes: readonly ModeId[] | undefined,
): string {
  if (selectedModes.length === 0) {
    return 'all';
  }
  if (playedModes !== undefined) {
    if (playedModes.length === 0) {
      return 'all';
    }
    const allPlayedSelected = playedModes.every((id) => selectedModes.includes(id));
    if (allPlayedSelected) {
      return 'all';
    }
  }
  const slots = modeIdsToSlots(selectedModes);
  if (slots.length === 0 || slots.length === ALL_MODE_SLOTS.length) {
    return 'all';
  }
  return slots.join(',');
}

export function getPlayerScopeKey(activePlayerId: number | null): string {
  return activePlayerId === null ? 'self' : String(activePlayerId);
}

/**
 * 卓フィルタ（selectedModes）用の保存スコープキーを生成する。
 * 適用軸: タブ / 三麻・四麻 / プレイヤー
 */
export function buildModeSelectionScopeKey(
  settings: FilterScopeSettings,
  context: {
    readonly tab: string;
    readonly gameType: GameType;
    readonly playerKey: string;
  },
): string {
  const parts: string[] = [];
  if (settings.separateByTab) parts.push(`tab:${context.tab}`);
  if (settings.separateByGameType) parts.push(`gt:${context.gameType}`);
  if (settings.separateByPlayer) parts.push(`p:${context.playerKey}`);
  return parts.length > 0 ? parts.join('|') : 'global';
}

/**
 * 範囲指定（日付 / 試合数）用の保存スコープキーを生成する。
 * 適用軸: タブ / 三麻・四麻 / 卓 / プレイヤー
 */
export function buildRangeScopeKey(
  settings: FilterScopeSettings,
  context: {
    readonly tab: string;
    readonly gameType: GameType;
    readonly modeSignature: string;
    readonly playerKey: string;
  },
): string {
  const parts: string[] = [];
  if (settings.separateByTab) parts.push(`tab:${context.tab}`);
  if (settings.separateByGameType) parts.push(`gt:${context.gameType}`);
  if (settings.separateByModes) parts.push(`m:${context.modeSignature}`);
  if (settings.separateByPlayer) parts.push(`p:${context.playerKey}`);
  return parts.length > 0 ? parts.join('|') : 'global';
}

/**
 * 各タブ内の表示トグル用スコープキーを生成する（タブ自体はベースキー側で区別される）。
 * 適用軸: 三麻・四麻 / 卓 / プレイヤー
 * すべて同期（false）のときは空文字を返し、従来のベースキーをそのまま使用する。
 */
export function buildViewToggleScopeKey(
  settings: FilterScopeSettings,
  context: {
    readonly gameType: GameType;
    readonly modeSignature: string;
    readonly playerKey: string;
  },
): string {
  const parts: string[] = [];
  if (settings.separateByGameType) parts.push(`gt:${context.gameType}`);
  if (settings.separateByModes) parts.push(`m:${context.modeSignature}`);
  if (settings.separateByPlayer) parts.push(`p:${context.playerKey}`);
  return parts.join('|');
}

export function scopedStorageKey(baseKey: string, scopeKey?: string): string {
  return scopeKey ? `${baseKey}@${scopeKey}` : baseKey;
}
