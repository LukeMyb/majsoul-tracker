export const GAME_TYPES = ['pl4', 'pl3'] as const;
export type GameType = (typeof GAME_TYPES)[number];

export type RoomTier = 'gold' | 'jade' | 'throne';
export type RoundLength = 'east' | 'south';

export interface ModeDefinition {
  readonly id: ModeId;
  readonly gameType: GameType;
  readonly room: RoomTier;
  readonly length: RoundLength;
  readonly label: string;
  readonly shortLabel: string;
}

export const MODE_DEFINITIONS = [
  // 四麻 (pl4)
  { id: 8, gameType: 'pl4', room: 'gold', length: 'east', label: '金の間・東風', shortLabel: '金東' },
  { id: 9, gameType: 'pl4', room: 'gold', length: 'south', label: '金の間・半荘', shortLabel: '金南' },
  { id: 11, gameType: 'pl4', room: 'jade', length: 'east', label: '玉の間・東風', shortLabel: '玉東' },
  { id: 12, gameType: 'pl4', room: 'jade', length: 'south', label: '玉の間・半荘', shortLabel: '玉南' },
  { id: 15, gameType: 'pl4', room: 'throne', length: 'east', label: '王座の間・東風', shortLabel: '王東' },
  { id: 16, gameType: 'pl4', room: 'throne', length: 'south', label: '王座の間・半荘', shortLabel: '王南' },
  // 三麻 (pl3)
  { id: 21, gameType: 'pl3', room: 'gold', length: 'east', label: '金の間・東風', shortLabel: '金東' },
  { id: 22, gameType: 'pl3', room: 'gold', length: 'south', label: '金の間・半荘', shortLabel: '金南' },
  { id: 23, gameType: 'pl3', room: 'jade', length: 'east', label: '玉の間・東風', shortLabel: '玉東' },
  { id: 24, gameType: 'pl3', room: 'jade', length: 'south', label: '玉の間・半荘', shortLabel: '玉南' },
  { id: 25, gameType: 'pl3', room: 'throne', length: 'east', label: '王座の間・東風', shortLabel: '王東' },
  { id: 26, gameType: 'pl3', room: 'throne', length: 'south', label: '王座の間・半荘', shortLabel: '王南' },
] as const;

export type ModeId = (typeof MODE_DEFINITIONS)[number]['id'];

export const ALL_MODE_IDS: readonly ModeId[] = MODE_DEFINITIONS.map((m) => m.id);

export const MODE_IDS_BY_GAME_TYPE: Readonly<Record<GameType, readonly ModeId[]>> = {
  pl4: [16, 15, 12, 11, 9, 8],
  pl3: [26, 25, 24, 23, 22, 21],
};

export interface GameTypeMeta {
  readonly gameType: GameType;
  readonly label: string;
  readonly playerCount: 3 | 4;
  readonly initialScore: 25000 | 35000;
  readonly baseAvgRank: 2.0 | 2.5;
  readonly modeIds: readonly ModeId[];
}

export const GAME_TYPE_META: Readonly<Record<GameType, GameTypeMeta>> = {
  pl4: {
    gameType: 'pl4',
    label: '四麻',
    playerCount: 4,
    initialScore: 25000,
    baseAvgRank: 2.5,
    modeIds: MODE_IDS_BY_GAME_TYPE.pl4,
  },
  pl3: {
    gameType: 'pl3',
    label: '三麻',
    playerCount: 3,
    initialScore: 35000,
    baseAvgRank: 2.0,
    modeIds: MODE_IDS_BY_GAME_TYPE.pl3,
  },
};

export function isGameType(value: string): value is GameType {
  return value === 'pl4' || value === 'pl3';
}

export function isValidModeId(value: number): value is ModeId {
  return ALL_MODE_IDS.includes(value as ModeId);
}

export function getModesForGameType(gameType: GameType): readonly ModeDefinition[] {
  return MODE_DEFINITIONS.filter((m) => m.gameType === gameType);
}

export function getModeDefinition(modeId: number): ModeDefinition | undefined {
  return MODE_DEFINITIONS.find((m) => m.id === modeId);
}

export function formatModesQueryParam(modeIds: readonly number[]): string {
  return modeIds.join('.');
}

const LEVEL_TIER_LABELS: Readonly<Record<number, string>> = {
  1: '初心',
  2: '雀士',
  3: '雀傑',
  4: '雀豪',
  5: '雀聖',
};

/**
 * 雀魂の段位ID（例: 10401 / 20402 / 20701）を日本語の段位表記（例: 雀豪1 / 雀豪2 / 魂天Lv1）へ変換する。
 */
export function formatLevelLabel(level: number | null | undefined): string | null {
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }
  const tier = Math.floor((level % 1000) / 100);
  const sub = level % 100;
  if (tier === 6) {
    return sub <= 1 ? '魂天' : `魂天Lv${sub}`;
  }
  if (tier === 7) {
    return `魂天Lv${sub}`;
  }
  const tierLabel = LEVEL_TIER_LABELS[tier];
  if (!tierLabel || sub <= 0) {
    return null;
  }
  return `${tierLabel}${sub}`;
}

export interface LevelPtSpec {
  readonly initPt: number;
  readonly maxPt: number;
  /** 昇段ラインが次段位の初期ptと連続するように定めた通算オフセット */
  readonly originPt: number;
  /** 各段位の 0〜maxPt を単純に積み上げた段位推移用ベースオフセット */
  readonly stackedBasePt: number;
}

const LEVEL_PT_SPECS: Readonly<Record<number, LevelPtSpec>> = {
  101: { initPt: 0, maxPt: 20, originPt: 0, stackedBasePt: 0 },
  102: { initPt: 0, maxPt: 80, originPt: 20, stackedBasePt: 20 },
  103: { initPt: 0, maxPt: 200, originPt: 100, stackedBasePt: 100 },
  201: { initPt: 300, maxPt: 600, originPt: 0, stackedBasePt: 300 },
  202: { initPt: 400, maxPt: 800, originPt: 200, stackedBasePt: 900 },
  203: { initPt: 500, maxPt: 1000, originPt: 500, stackedBasePt: 1700 },
  301: { initPt: 600, maxPt: 1200, originPt: 900, stackedBasePt: 2700 },
  302: { initPt: 700, maxPt: 1400, originPt: 1400, stackedBasePt: 3900 },
  303: { initPt: 1000, maxPt: 2000, originPt: 1800, stackedBasePt: 5300 },
  401: { initPt: 1400, maxPt: 2800, originPt: 2400, stackedBasePt: 7300 },
  402: { initPt: 1600, maxPt: 3200, originPt: 3600, stackedBasePt: 10100 },
  403: { initPt: 1800, maxPt: 3600, originPt: 5000, stackedBasePt: 13300 },
  501: { initPt: 2000, maxPt: 4000, originPt: 6600, stackedBasePt: 16900 },
  502: { initPt: 3000, maxPt: 6000, originPt: 7600, stackedBasePt: 20900 },
  503: { initPt: 4500, maxPt: 9000, originPt: 9100, stackedBasePt: 26900 },
};

/**
 * 雀魂の段位IDに対応する初期pt・昇段必要pt・連続通算オフセットを返す。
 */
export function getLevelPtSpec(level: number | null | undefined): LevelPtSpec | null {
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }
  const key = level % 1000;
  const fixed = LEVEL_PT_SPECS[key];
  if (fixed) {
    return fixed;
  }
  const tier = Math.floor(key / 100);
  const sub = key % 100;
  if (tier === 6 || (tier === 7 && sub >= 1)) {
    const lvIndex = tier === 6 ? 0 : sub - 1;
    return {
      initPt: 1000,
      maxPt: 2000,
      originPt: 17100 + lvIndex * 1000,
      stackedBasePt: 35900 + lvIndex * 2000,
    };
  }
  return null;
}

const MAX_KONTEN_SUB = 20;

/**
 * 雀魂の段位IDから昇段先の段位IDを返す（プレフィックス 10000/20000 を維持）。
 * 最上位段位や不正IDの場合は null を返す。
 */
export function getNextLevel(level: number | null | undefined): number | null {
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }
  const modePrefix = Math.floor(level / 1000) * 1000;
  const key = level % 1000;
  const tier = Math.floor(key / 100);
  const sub = key % 100;

  if (tier >= 1 && tier <= 5) {
    if (sub === 1 || sub === 2) {
      return modePrefix + tier * 100 + (sub + 1);
    }
    if (sub === 3) {
      if (tier < 5) {
        return modePrefix + (tier + 1) * 100 + 1;
      }
      return modePrefix + 701;
    }
    return null;
  }

  if (tier === 6) {
    const nextSub = sub <= 1 ? 2 : sub + 1;
    return nextSub <= MAX_KONTEN_SUB ? modePrefix + 700 + nextSub : null;
  }

  if (tier === 7 && sub >= 1 && sub < MAX_KONTEN_SUB) {
    return modePrefix + 700 + (sub + 1);
  }

  return null;
}

/**
 * 雀魂の段位IDから降段先の段位IDを返す（プレフィックス 10000/20000 を維持）。
 * 降段が発生しない段位（初心1〜3・雀士1）や不正IDの場合は null を返す。
 */
export function getPrevLevel(level: number | null | undefined): number | null {
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }
  const modePrefix = Math.floor(level / 1000) * 1000;
  const key = level % 1000;
  const tier = Math.floor(key / 100);
  const sub = key % 100;

  // 初心1〜3・雀士1 は降段なし
  if (tier === 1 || (tier === 2 && sub === 1)) {
    return null;
  }

  if (tier >= 2 && tier <= 5) {
    if (sub === 2 || sub === 3) {
      return modePrefix + tier * 100 + (sub - 1);
    }
    if (sub === 1) {
      return modePrefix + (tier - 1) * 100 + 3;
    }
    return null;
  }

  if (tier === 6 || (tier === 7 && sub === 1)) {
    return modePrefix + 503;
  }

  if (tier === 7 && sub >= 2) {
    return modePrefix + 700 + (sub - 1);
  }

  return null;
}
