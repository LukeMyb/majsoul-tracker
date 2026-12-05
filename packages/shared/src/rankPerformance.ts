import { formatLevelLabel, GAME_TYPE_META, getModeDefinition } from './constants.js';
import type { GameType, ModeId, RoundLength } from './constants.js';
import type { MatchRecord } from './schemas.js';

export interface RankPerformanceSummary {
  /** 計算の基準とした卓ID（対象期間内で直近に打った対局の卓） */
  readonly referenceModeId: ModeId | null;
  /** 計算の基準とした卓ラベル（例: 玉の間・半荘） */
  readonly referenceModeLabel: string | null;
  /** 計算に使用した現在（期間内最新）の段位ID */
  readonly referenceLevel: number | null;
  /** 計算に使用した段位ラベル（例: 雀豪2） */
  readonly referenceLevelLabel: string | null;
  /** 1試合あたりの段位pt期待値（基準卓・最新段位ベース、段位不明時は実績平均） */
  readonly expectedGradingPt: number | null;
  /** 1試合あたりの実績段位pt平均（totalGradingScore / matchCount） */
  readonly actualAvgGradingPt: number | null;
  /** 安定段位の連続インデックス（期間比較の差分計算用: 雀士1=1.0 〜 雀聖3=12.0 〜 魂天=13.0+） */
  readonly stableRankIndex: number | null;
  /** 安定段位の整数ラベル（雀士1〜雀聖3 / 魂天 / 雀士1未満） */
  readonly stableRankLabel: string | null;
  /** 次の段位ラベル（魂天の場合は null） */
  readonly nextStableRankLabel: string | null;
  /** 現在の安定段位から次段位までの進捗率（0〜1。魂天は 1、雀士1未満は 0） */
  readonly stableRankProgress: number | null;
  /** 安定段位（魂天の場合は雀聖3基準）で打ち続けた場合の1戦あたり期待pt */
  readonly stableRankCurrentPt: number | null;
  /** 次段位で打ち続けた場合の1戦あたり期待pt（魂天の場合は null） */
  readonly stableRankNextPt: number | null;
  /** 安定段位のティア色分け用レベルID */
  readonly stableRankColorLevel: number | null;
  /** ラス0回で理論上上限なしの場合 true */
  readonly isNoLast: boolean;
  /** 対局数が少なく信頼度が低い目安（matchCount < 100） */
  readonly isLowSample: boolean;
}

/**
 * 卓IDごとの 1位〜(人数-1)位 の順位点（ウマ込み）。
 * 雀魂の公式段位戦ルール（金・玉・王座、東風・半荘、四麻・三麻）に準拠。
 */
const MODE_PLACEMENT_BONUSES: Readonly<Record<ModeId, readonly number[]>> = {
  // 四麻 (pl4): ウマ [+15, +5, -5, -15] + 部屋ボーナス
  8: [55, 25, -5], // 金の間・東風 (+40, +20, 0)
  9: [95, 45, -5], // 金の間・半荘 (+80, +40, 0)
  11: [70, 35, -5], // 玉の間・東風 (+55, +30, 0)
  12: [125, 60, -5], // 玉の間・半荘 (+110, +55, 0)
  15: [75, 35, -5], // 王座の間・東風 (+60, +30, 0)
  16: [135, 65, -5], // 王座の間・半荘 (+120, +60, 0)
  // 三麻 (pl3): ウマ [+15, 0, -15] + 部屋ボーナス
  21: [70, 0], // 金の間・東風 (+55, 0)
  22: [120, 0], // 金の間・半荘 (+105, 0)
  23: [90, 0], // 玉の間・東風 (+75, 0)
  24: [175, 0], // 玉の間・半荘 (+160, 0)
  25: [135, 0], // 王座の間・東風 (+120, 0)
  26: [255, 0], // 王座の間・半荘 (+240, 0)
};

interface RankStepMeta {
  readonly label: string;
  readonly colorLevel: number;
}

const RANK_STEP_METAS: readonly RankStepMeta[] = [
  { label: '雀士1', colorLevel: 201 },
  { label: '雀士2', colorLevel: 202 },
  { label: '雀士3', colorLevel: 203 },
  { label: '雀傑1', colorLevel: 301 },
  { label: '雀傑2', colorLevel: 302 },
  { label: '雀傑3', colorLevel: 303 },
  { label: '雀豪1', colorLevel: 401 },
  { label: '雀豪2', colorLevel: 402 },
  { label: '雀豪3', colorLevel: 403 },
  { label: '雀聖1', colorLevel: 501 },
  { label: '雀聖2', colorLevel: 502 },
  { label: '雀聖3', colorLevel: 503 },
];

interface PenaltyTable {
  /** 雀士1(idx=0) 〜 雀聖3(idx=11) のラス時固定減点（ウマ -15 込みの正値） */
  readonly steps: readonly number[];
  /** 魂天到達ライン以降の連続インデックス計算用ステップ幅 */
  readonly extensionStep: number;
}

const RANK_PENALTY_TABLES: Readonly<Record<`${GameType}:${RoundLength}`, PenaltyTable>> = {
  'pl4:east': {
    steps: [25, 35, 45, 55, 65, 75, 95, 105, 115, 125, 135, 145],
    extensionStep: 10,
  },
  'pl4:south': {
    steps: [35, 55, 75, 95, 115, 135, 180, 195, 210, 225, 240, 255],
    extensionStep: 15,
  },
  'pl3:east': {
    steps: [25, 35, 45, 55, 65, 75, 95, 110, 125, 140, 155, 170],
    extensionStep: 15,
  },
  'pl3:south': {
    steps: [35, 55, 75, 95, 115, 135, 180, 205, 230, 255, 280, 305],
    extensionStep: 25,
  },
};

const LOW_SAMPLE_THRESHOLD = 100;

/**
 * 雀魂の段位ID（例: 10402 / 20501）を 1..12（雀士1..雀聖3）のインデックスへ変換する。
 * 魂天（tier >= 6）は雀聖3相当(12)に丸める。初心（tier === 1）や不正値は null。
 */
function levelIdToPenaltyStepIndex(level: number | null | undefined): number | null {
  if (typeof level !== 'number' || !Number.isInteger(level) || level <= 0) {
    return null;
  }
  const tier = Math.floor((level % 1000) / 100);
  const sub = level % 100;
  if (tier >= 6) {
    return 12;
  }
  if (tier < 2 || tier > 5 || sub < 1 || sub > 3) {
    return null;
  }
  return (tier - 2) * 3 + sub;
}

function getLastPenaltyForLevel(
  gameType: GameType,
  length: RoundLength,
  level: number | null | undefined,
): number | null {
  const stepIdx = levelIdToPenaltyStepIndex(level);
  if (stepIdx === null) return null;
  const table = RANK_PENALTY_TABLES[`${gameType}:${length}`];
  return table.steps[stepIdx - 1] ?? null;
}

interface ResolvedStableRank {
  readonly index: number;
  readonly label: string;
  readonly nextLabel: string | null;
  readonly progress: number;
  readonly colorLevel: number;
  readonly currentPenalty: number;
  readonly nextPenalty: number | null;
}

/**
 * 均衡ラスペナルティ値（正値）から整数段位（雀士1〜雀聖3 / 魂天 / 雀士1未満）と
 * 次段位までの進捗率（0〜1）を算出する。
 */
function resolveStableRank(
  equilibriumPenalty: number,
  gameType: GameType,
  length: RoundLength,
): ResolvedStableRank {
  const { steps, extensionStep } = RANK_PENALTY_TABLES[`${gameType}:${length}`];
  const minP = steps[0]!;
  const maxP = steps[steps.length - 1]!;

  // 雀士1 未満
  if (equilibriumPenalty < minP) {
    const firstDiff = steps[1]! - steps[0]! || extensionStep;
    return {
      index: 1 - (minP - equilibriumPenalty) / firstDiff,
      label: '雀士1未満',
      nextLabel: RANK_STEP_METAS[0]!.label,
      progress: 0,
      colorLevel: 101,
      currentPenalty: minP,
      nextPenalty: minP,
    };
  }

  // 雀聖3 のラス減点を超えてプラス収支 → 魂天到達ペース
  if (equilibriumPenalty > maxP) {
    return {
      index: steps.length + (equilibriumPenalty - maxP) / extensionStep,
      label: '魂天',
      nextLabel: null,
      progress: 1,
      colorLevel: 601,
      currentPenalty: maxP,
      nextPenalty: null,
    };
  }

  // ちょうど雀聖3 ライン
  if (equilibriumPenalty === maxP) {
    const meta = RANK_STEP_METAS[steps.length - 1]!;
    return {
      index: steps.length,
      label: meta.label,
      nextLabel: '魂天',
      progress: 0,
      colorLevel: meta.colorLevel,
      currentPenalty: maxP,
      nextPenalty: null,
    };
  }

  // 雀士1 〜 雀聖2 の間
  for (let i = 0; i < steps.length - 1; i += 1) {
    const lo = steps[i]!;
    const hi = steps[i + 1]!;
    if (equilibriumPenalty >= lo && equilibriumPenalty < hi) {
      const frac = hi > lo ? (equilibriumPenalty - lo) / (hi - lo) : 0;
      const currentMeta = RANK_STEP_METAS[i]!;
      const nextMeta = RANK_STEP_METAS[i + 1]!;
      return {
        index: i + 1 + frac,
        label: currentMeta.label,
        nextLabel: nextMeta.label,
        progress: Math.max(0, Math.min(1, frac)),
        colorLevel: currentMeta.colorLevel,
        currentPenalty: lo,
        nextPenalty: hi,
      };
    }
  }

  const lastMeta = RANK_STEP_METAS[steps.length - 1]!;
  return {
    index: steps.length,
    label: lastMeta.label,
    nextLabel: '魂天',
    progress: 0,
    colorLevel: lastMeta.colorLevel,
    currentPenalty: maxP,
    nextPenalty: null,
  };
}

export function computeRankPerformance(
  gameType: GameType,
  matches: readonly Pick<MatchRecord, 'modeId' | 'rank' | 'score' | 'gradingScore'>[],
  referenceLevel: number | null = null,
): RankPerformanceSummary {
  const matchCount = matches.length;
  if (matchCount === 0) {
    return {
      referenceModeId: null,
      referenceModeLabel: null,
      referenceLevel: null,
      referenceLevelLabel: null,
      expectedGradingPt: null,
      actualAvgGradingPt: null,
      stableRankIndex: null,
      stableRankLabel: null,
      nextStableRankLabel: null,
      stableRankProgress: null,
      stableRankCurrentPt: null,
      stableRankNextPt: null,
      stableRankColorLevel: null,
      isNoLast: false,
      isLowSample: false,
    };
  }

  const meta = GAME_TYPE_META[gameType];
  const playerCount = meta.playerCount;
  const initialScore = meta.initialScore;

  // 対象期間内で直近（最新）に打った対局の卓を基準卓とする
  const latestMatch = matches[matchCount - 1]!;
  const referenceModeId = latestMatch.modeId;
  const modeDef = getModeDefinition(referenceModeId);
  const placementBonuses = MODE_PLACEMENT_BONUSES[referenceModeId];

  let totalGradingScore = 0;
  let nonPenaltySum = 0;
  let lastCount = 0;

  for (const m of matches) {
    totalGradingScore += m.gradingScore;
    const rawPt = Math.ceil((m.score - initialScore) / 1000);
    if (m.rank === playerCount) {
      lastCount += 1;
      nonPenaltySum += rawPt;
    } else {
      const bonus = placementBonuses?.[m.rank - 1] ?? 0;
      nonPenaltySum += bonus + rawPt;
    }
  }

  const actualAvgGradingPt = totalGradingScore / matchCount;
  const isLowSample = matchCount < LOW_SAMPLE_THRESHOLD;
  const referenceLevelLabel = formatLevelLabel(referenceLevel);

  if (!modeDef || !placementBonuses) {
    return {
      referenceModeId,
      referenceModeLabel: modeDef?.label ?? null,
      referenceLevel,
      referenceLevelLabel,
      expectedGradingPt: actualAvgGradingPt,
      actualAvgGradingPt,
      stableRankIndex: null,
      stableRankLabel: null,
      nextStableRankLabel: null,
      stableRankProgress: null,
      stableRankCurrentPt: null,
      stableRankNextPt: null,
      stableRankColorLevel: null,
      isNoLast: lastCount === 0,
      isLowSample,
    };
  }

  const lastPenalty = getLastPenaltyForLevel(gameType, modeDef.length, referenceLevel);
  const expectedGradingPt =
    lastPenalty !== null
      ? (nonPenaltySum - lastCount * lastPenalty) / matchCount
      : actualAvgGradingPt;

  if (lastCount === 0) {
    return {
      referenceModeId,
      referenceModeLabel: modeDef.label,
      referenceLevel,
      referenceLevelLabel,
      expectedGradingPt,
      actualAvgGradingPt,
      stableRankIndex: null,
      stableRankLabel: '魂天',
      nextStableRankLabel: null,
      stableRankProgress: 1,
      stableRankCurrentPt: nonPenaltySum / matchCount,
      stableRankNextPt: null,
      stableRankColorLevel: 601,
      isNoLast: true,
      isLowSample,
    };
  }

  const equilibriumPenalty = nonPenaltySum / lastCount;
  const resolved = resolveStableRank(equilibriumPenalty, gameType, modeDef.length);
  const stableRankCurrentPt = (nonPenaltySum - lastCount * resolved.currentPenalty) / matchCount;
  const stableRankNextPt =
    resolved.nextPenalty !== null
      ? (nonPenaltySum - lastCount * resolved.nextPenalty) / matchCount
      : null;

  return {
    referenceModeId,
    referenceModeLabel: modeDef.label,
    referenceLevel,
    referenceLevelLabel,
    expectedGradingPt,
    actualAvgGradingPt,
    stableRankIndex: resolved.index,
    stableRankLabel: resolved.label,
    nextStableRankLabel: resolved.nextLabel,
    stableRankProgress: resolved.progress,
    stableRankCurrentPt,
    stableRankNextPt,
    stableRankColorLevel: resolved.colorLevel,
    isNoLast: false,
    isLowSample,
  };
}
