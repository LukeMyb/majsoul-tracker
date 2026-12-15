import type { GameType } from './constants.js';

export interface LevelDistributionBucket {
  /** 段位キー（例: 203=雀士3, 301=雀傑1, ..., 503=雀聖3, 701=魂天Lv1, ...） */
  readonly levelKey: number;
  /** 当該段位のプレイヤー数（全サーバー合算） */
  readonly count: number;
}

export interface LevelDistributionSnapshot {
  readonly gameType: GameType;
  /** 牌譜屋収録プレイヤー総数（雀士3〜魂天の全サーバー合算） */
  readonly totalPlayers: number;
  /** levelKey 昇順にソートされた段位別人数 */
  readonly buckets: readonly LevelDistributionBucket[];
  /** 取得時刻 (ISO 8601) */
  readonly fetchedAt: string;
}

export interface RankTopPercentResult {
  /** 段位内進捗を加味した上位割合（0〜100、小さいほど上位） */
  readonly topPercent: number;
  /** 当該段位以上の累計上位割合（0〜100、進捗補間なし） */
  readonly tierTopPercent: number;
  /** 当該段位以上の累計プレイヤー数 */
  readonly playersAtOrAbove: number;
  /** 母数（牌譜屋全サーバー登録者数） */
  readonly totalPlayers: number;
}

function normalizeDistributionLevelKey(level: number): number | null {
  if (!Number.isInteger(level) || level <= 0) {
    return null;
  }
  const key = level % 1000;
  const tier = Math.floor(key / 100);
  const sub = key % 100;
  if (tier === 6) {
    // 魂天（Lv表記なし / 601）は魂天Lv1 (701) と同一視
    return 701;
  }
  if (tier === 7) {
    return sub >= 1 ? 700 + sub : 701;
  }
  if (tier >= 1 && tier <= 5 && sub >= 1 && sub <= 3) {
    return key;
  }
  return null;
}

/**
 * 雀魂牌譜屋の /api/v2/{pl3|pl4}/level_statistics レスポンス
 * （`[zone, levelId, playerCount][]`）を全サーバー合算の段位分布へ変換する。
 */
export function parseAmaeLevelStatistics(
  gameType: GameType,
  raw: unknown,
  fetchedAt = new Date().toISOString(),
): LevelDistributionSnapshot | null {
  if (!Array.isArray(raw)) {
    return null;
  }

  const countByKey = new Map<number, number>();
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 3) continue;
    const levelId = entry[1];
    const count = entry[2];
    if (typeof levelId !== 'number' || typeof count !== 'number') continue;
    if (!Number.isFinite(count) || count <= 0) continue;

    const key = normalizeDistributionLevelKey(levelId);
    if (key === null) continue;
    countByKey.set(key, (countByKey.get(key) ?? 0) + count);
  }

  if (countByKey.size === 0) {
    return null;
  }

  const buckets: LevelDistributionBucket[] = [...countByKey.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([levelKey, count]) => ({ levelKey, count }));

  const totalPlayers = buckets.reduce((acc, b) => acc + b.count, 0);
  if (totalPlayers <= 0) {
    return null;
  }

  return {
    gameType,
    totalPlayers,
    buckets,
    fetchedAt,
  };
}

/**
 * 指定段位（および任意の段位内進捗 0〜1）が牌譜屋全サーバー登録者の上位何%かを算出する。
 * 牌譜屋に収録されない下位段位（雀士2以下・初心）は null を返す。
 */
export function computeRankTopPercent(
  snapshot: LevelDistributionSnapshot | null | undefined,
  level: number | null | undefined,
  progress?: number | null,
): RankTopPercentResult | null {
  if (!snapshot || snapshot.totalPlayers <= 0 || snapshot.buckets.length === 0) {
    return null;
  }
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }

  const key = normalizeDistributionLevelKey(level);
  if (key === null) {
    return null;
  }

  const minBucketKey = snapshot.buckets[0]!.levelKey;
  if (key < minBucketKey) {
    // 雀士3未満（初心・雀士1〜2）は牌譜屋母数外のため非表示
    return null;
  }

  let strictlyAbove = 0;
  let atLevel = 0;
  for (const b of snapshot.buckets) {
    if (b.levelKey > key) {
      strictlyAbove += b.count;
    } else if (b.levelKey === key) {
      atLevel += b.count;
    }
  }

  const playersAtOrAbove = strictlyAbove + atLevel;
  const tierTopPercent = Math.max(
    0.001,
    Math.min(100, (playersAtOrAbove / snapshot.totalPlayers) * 100),
  );

  // 魂天（tier >= 7）は進捗補間せず、当該Lv以上の累計割合を使う
  const isKonten = key >= 700;
  const clampedProgress =
    !isKonten && typeof progress === 'number' && Number.isFinite(progress)
      ? Math.max(0, Math.min(1, progress))
      : 0;

  const interpolatedPlayers = Math.max(
    1,
    strictlyAbove + atLevel * (1 - clampedProgress),
  );
  const topPercent = Math.max(
    0.001,
    Math.min(100, (interpolatedPlayers / snapshot.totalPlayers) * 100),
  );

  return {
    topPercent,
    tierTopPercent,
    playersAtOrAbove,
    totalPlayers: snapshot.totalPlayers,
  };
}

/**
 * 上位%を視認しやすい表記（例: 上位 4.7% / 上位 0.12%）へフォーマットする。
 */
export function formatTopPercent(topPercent: number | null | undefined): string | null {
  if (typeof topPercent !== 'number' || !Number.isFinite(topPercent) || topPercent <= 0) {
    return null;
  }
  if (topPercent < 0.1) {
    return `上位 ${topPercent.toFixed(2)}%`;
  }
  if (topPercent < 1) {
    return `上位 ${topPercent.toFixed(2)}%`;
  }
  return `上位 ${topPercent.toFixed(1)}%`;
}
