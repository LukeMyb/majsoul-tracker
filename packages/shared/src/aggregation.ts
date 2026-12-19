import { GAME_TYPE_META } from './constants.js';
import type { GameType } from './constants.js';
import { computeRankPerformance } from './rankPerformance.js';
import type { RankPerformanceSummary } from './rankPerformance.js';
import type { MatchRecord, PlayerExtendedStats } from './schemas.js';

export interface BasicStatsSummary {
  readonly gameType: GameType;
  readonly matchCount: number;
  readonly rankCounts: readonly number[];
  readonly rankRates: readonly (number | null)[];
  readonly avgRank: number | null;
  readonly topRate: number | null;
  readonly rentaiRate: number | null;
  readonly lastAvoidRate: number | null;
  readonly bustRate: number | null;
  readonly avgScore: number | null;
  readonly maxScore: number | null;
  readonly minScore: number | null;
  readonly totalGradingScore: number;
}

export interface ExtendedStatsSummary {
  readonly roundCount: number;
  // 総局数分母
  readonly winRate: number | null;
  readonly dealInRate: number | null;
  readonly callRate: number | null;
  readonly riichiRate: number | null;
  readonly drawRate: number | null;
  readonly blownRate: number | null;
  readonly avgPointEfficiency: number | null;
  readonly dealInPointLoss: number | null;
  readonly netPointEfficiency: number | null;
  readonly avgStartingShanten: number | null;
  readonly avgStartingShantenDealer: number | null;
  readonly avgStartingShantenNonDealer: number | null;
  // 和了回数分母
  readonly avgWinScore: number | null;
  readonly tsumoRate: number | null;
  readonly damaRate: number | null;
  readonly avgWinTurn: number | null;
  // 放銃回数分母
  readonly avgDealInScore: number | null;
  readonly dealInWhileRiichiRate: number | null;
  readonly dealInWhileCallRate: number | null;
  // 立直回数分母
  readonly riichiWinRate: number | null;
  readonly riichiDealInRate: number | null;
  readonly riichiNonInstantDealInRate: number | null;
  readonly riichiDrawRate: number | null;
  readonly avgRiichiTurn: number | null;
  readonly riichiNetScore: number | null;
  readonly firstRiichiRate: number | null;
  readonly chaseRiichiRate: number | null;
  readonly chasedRiichiRate: number | null;
  readonly furitenRiichiRate: number | null;
  readonly riichiGoodShapeRate: number | null;
  readonly riichiMultiWaitRate: number | null;
  readonly riichiGoodShape2Rate: number | null;
  // 立直和了・立直放銃分母
  readonly ippatsuRate: number | null;
  readonly uraDoraRate: number | null;
  readonly riichiAvgIncome: number | null;
  readonly riichiAvgExpense: number | null;
  // 副露回数分母
  readonly callWinRate: number | null;
  readonly callDealInRate: number | null;
  readonly callDrawRate: number | null;
  // 流局回数分母
  readonly drawTenpaiRate: number | null;
  // 被炸回数分母
  readonly avgBlownScore: number | null;
  // 回数合算
  readonly riichiWinCount: number;
  readonly callWinCount: number;
  readonly damaWinCount: number;
  readonly dealInToRiichiCount: number;
  readonly dealInToCallCount: number;
  readonly dealInToDamaCount: number;
  // 最大値系
  readonly maxRepeatDealer: number | null;
  readonly maxHan: number | null;
}

export interface OverviewStats {
  readonly basic: BasicStatsSummary;
  readonly extended: ExtendedStatsSummary;
  readonly rankPerformance: RankPerformanceSummary;
}

export function aggregateMatches(
  gameType: GameType,
  matches: readonly Pick<MatchRecord, 'rank' | 'score' | 'gradingScore'>[],
): BasicStatsSummary {
  const playerCount = GAME_TYPE_META[gameType].playerCount;
  const rankCounts = Array.from({ length: playerCount }, () => 0);
  const matchCount = matches.length;

  if (matchCount === 0) {
    return {
      gameType,
      matchCount: 0,
      rankCounts,
      rankRates: Array.from({ length: playerCount }, () => null),
      avgRank: null,
      topRate: null,
      rentaiRate: null,
      lastAvoidRate: null,
      bustRate: null,
      avgScore: null,
      maxScore: null,
      minScore: null,
      totalGradingScore: 0,
    };
  }

  let rankSum = 0;
  let scoreSum = 0;
  let bustCount = 0;
  let maxScore = -Infinity;
  let minScore = Infinity;
  let totalGradingScore = 0;

  for (const m of matches) {
    if (m.rank >= 1 && m.rank <= playerCount) {
      rankCounts[m.rank - 1] = (rankCounts[m.rank - 1] ?? 0) + 1;
    }
    rankSum += m.rank;
    scoreSum += m.score;
    if (m.score < 0) {
      bustCount += 1;
    }
    if (m.score > maxScore) maxScore = m.score;
    if (m.score < minScore) minScore = m.score;
    totalGradingScore += m.gradingScore;
  }

  const rankRates = rankCounts.map((c) => c / matchCount);
  const topRate = (rankCounts[0] ?? 0) / matchCount;
  const rentaiRate = ((rankCounts[0] ?? 0) + (rankCounts[1] ?? 0)) / matchCount;
  const lastCount = rankCounts[playerCount - 1] ?? 0;
  const lastAvoidRate = (matchCount - lastCount) / matchCount;

  return {
    gameType,
    matchCount,
    rankCounts,
    rankRates,
    avgRank: rankSum / matchCount,
    topRate,
    rentaiRate,
    lastAvoidRate,
    bustRate: bustCount / matchCount,
    avgScore: scoreSum / matchCount,
    maxScore,
    minScore,
    totalGradingScore,
  };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * 非負の小数カウント列を、元の合計の四捨五入値と一致するように最大剰余法（Hamilton 法）で整数配分する。
 * すべての値がすでに整数の場合は元の値をそのまま返す。
 */
export function allocateIntegerCounts(rawCounts: readonly number[]): number[] {
  const sanitized = rawCounts.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const totalRaw = sanitized.reduce((acc, v) => acc + v, 0);
  const targetTotal = Math.round(totalRaw);
  const floors = sanitized.map((v) => Math.floor(v));
  const remainder = targetTotal - floors.reduce((acc, v) => acc + v, 0);

  if (remainder <= 0) {
    return floors;
  }

  const order = sanitized
    .map((v, idx) => ({ idx, frac: v - floors[idx]!, raw: v }))
    .sort((a, b) => b.frac - a.frac || b.raw - a.raw || a.idx - b.idx);

  const result = [...floors];
  for (let i = 0; i < remainder && i < order.length; i += 1) {
    const idx = order[i]!.idx;
    result[idx] = (result[idx] ?? 0) + 1;
  }
  return result;
}

/**
 * 日次の拡張スタッツを試合数比率（ratio）で按分する。
 * 局数（count）だけでなく回数系フィールド（立直和了・副露和了・ダマ和了・放銃相手内訳）も同じ
 * 実効局数比（scaledCount / origCount）で按分することで、局数×和了率／放銃率と内訳合計の整合性を保つ。
 */
export function scaleExtendedStats(
  stats: PlayerExtendedStats,
  ratio: number,
  options?: { readonly minCount?: number },
): PlayerExtendedStats {
  if (!Number.isFinite(ratio) || ratio >= 1) {
    return stats;
  }
  const origCount = isFiniteNumber(stats.count) && stats.count > 0 ? stats.count : 0;
  if (origCount <= 0 || ratio <= 0) {
    const zeroIfNumber = (v: number | null | undefined): number | null | undefined =>
      isFiniteNumber(v) ? 0 : v;
    return {
      ...stats,
      count: 0,
      立直和了: zeroIfNumber(stats['立直和了']),
      副露和了: zeroIfNumber(stats['副露和了']),
      默听和了: zeroIfNumber(stats['默听和了']),
      放铳至立直: zeroIfNumber(stats['放铳至立直']),
      放铳至副露: zeroIfNumber(stats['放铳至副露']),
      放铳至默听: zeroIfNumber(stats['放铳至默听']),
    };
  }

  const minCount = options?.minCount ?? 0;
  const scaledCount = Math.max(minCount, Math.round(origCount * ratio));
  const effectiveRatio = scaledCount / origCount;
  const scaleCount = (v: number | null | undefined): number | null | undefined =>
    isFiniteNumber(v) ? v * effectiveRatio : v;

  return {
    ...stats,
    count: scaledCount,
    立直和了: scaleCount(stats['立直和了']),
    副露和了: scaleCount(stats['副露和了']),
    默听和了: scaleCount(stats['默听和了']),
    放铳至立直: scaleCount(stats['放铳至立直']),
    放铳至副露: scaleCount(stats['放铳至副露']),
    放铳至默听: scaleCount(stats['放铳至默听']),
  };
}

interface WeightedAccumulator {
  weightedSum: number;
  weightSum: number;
}

function createAcc(): WeightedAccumulator {
  return { weightedSum: 0, weightSum: 0 };
}

function addWeighted(acc: WeightedAccumulator, value: number | null | undefined, weight: number): void {
  if (!isFiniteNumber(value) || !Number.isFinite(weight) || weight <= 0) {
    return;
  }
  acc.weightedSum += value * weight;
  acc.weightSum += weight;
}

/**
 * 率系指標用の加重平均加算。
 * 牌譜屋（Amae-Koromo）の日次APIは発生回数0の率項目を 0 ではなく null で返すため、
 * 分母イベント回数（weight）が > 0 の日は null/undefined を 0 として加重平均し、
 * 日次集約による上振れバイアスを除去する。
 */
function addWeightedRate(
  acc: WeightedAccumulator,
  value: number | null | undefined,
  weight: number,
): void {
  if (!Number.isFinite(weight) || weight <= 0) {
    return;
  }
  const normalized = isFiniteNumber(value) ? value : 0;
  acc.weightedSum += normalized * weight;
  acc.weightSum += weight;
}

function finalizeWeighted(acc: WeightedAccumulator): number | null {
  if (acc.weightSum <= 0) {
    return null;
  }
  return acc.weightedSum / acc.weightSum;
}

export function aggregateExtendedStats(
  statsList: readonly PlayerExtendedStats[],
): ExtendedStatsSummary {
  let roundCount = 0;

  // 総局数分母
  const winRate = createAcc();
  const dealInRate = createAcc();
  const callRate = createAcc();
  const riichiRate = createAcc();
  const drawRate = createAcc();
  const blownRate = createAcc();
  const avgPointEfficiency = createAcc();
  const dealInPointLoss = createAcc();
  const netPointEfficiency = createAcc();
  const avgStartingShanten = createAcc();
  const avgStartingShantenDealer = createAcc();
  const avgStartingShantenNonDealer = createAcc();

  // 和了回数分母
  const avgWinScore = createAcc();
  const tsumoRate = createAcc();
  const damaRate = createAcc();
  const avgWinTurn = createAcc();

  // 放銃回数分母
  const avgDealInScore = createAcc();
  const dealInWhileRiichiRate = createAcc();
  const dealInWhileCallRate = createAcc();

  // 立直回数分母
  const riichiWinRate = createAcc();
  const riichiDealInRate = createAcc();
  const riichiNonInstantDealInRate = createAcc();
  const riichiDrawRate = createAcc();
  const avgRiichiTurn = createAcc();
  const riichiNetScore = createAcc();
  const firstRiichiRate = createAcc();
  const chaseRiichiRate = createAcc();
  const chasedRiichiRate = createAcc();
  const furitenRiichiRate = createAcc();
  const riichiGoodShapeRate = createAcc();
  const riichiMultiWaitRate = createAcc();
  const riichiGoodShape2Rate = createAcc();

  // 立直和了・立直放銃分母
  const ippatsuRate = createAcc();
  const uraDoraRate = createAcc();
  const riichiAvgIncome = createAcc();
  const riichiAvgExpense = createAcc();

  // 副露回数分母
  const callWinRate = createAcc();
  const callDealInRate = createAcc();
  const callDrawRate = createAcc();

  // 流局回数分母
  const drawTenpaiRate = createAcc();

  // 被炸回数分母
  const avgBlownScore = createAcc();

  // 回数合算
  let riichiWinCount = 0;
  let callWinCount = 0;
  let damaWinCount = 0;
  let dealInToRiichiCount = 0;
  let dealInToCallCount = 0;
  let dealInToDamaCount = 0;

  // 最大値
  let maxRepeatDealer: number | null = null;
  let maxHan: number | null = null;

  for (const s of statsList) {
    const c = isFiniteNumber(s.count) && s.count > 0 ? s.count : 0;
    if (c === 0) {
      continue;
    }
    roundCount += c;

    // 推定イベント回数
    const estWins = isFiniteNumber(s['和牌率']) ? s['和牌率'] * c : 0;
    const estDealIns = isFiniteNumber(s['放铳率']) ? s['放铳率'] * c : 0;
    const estRiichis = isFiniteNumber(s['立直率']) ? s['立直率'] * c : 0;
    const estCalls = isFiniteNumber(s['副露率']) ? s['副露率'] * c : 0;
    const estDraws = isFiniteNumber(s['流局率']) ? s['流局率'] * c : 0;
    const estBlowns = isFiniteNumber(s['被炸率']) ? s['被炸率'] * c : 0;

    const estRiichiWins = isFiniteNumber(s['立直和了'])
      ? s['立直和了']
      : isFiniteNumber(s['立直后和牌率'])
        ? estRiichis * s['立直后和牌率']
        : 0;
    const estRiichiDealIns = isFiniteNumber(s['立直后放铳率'])
      ? estRiichis * s['立直后放铳率']
      : 0;

    // 総局数分母
    addWeightedRate(winRate, s['和牌率'], c);
    addWeightedRate(dealInRate, s['放铳率'], c);
    addWeightedRate(callRate, s['副露率'], c);
    addWeightedRate(riichiRate, s['立直率'], c);
    addWeightedRate(drawRate, s['流局率'], c);
    addWeightedRate(blownRate, s['被炸率'], c);
    // 牌譜屋の日次APIは和了0回で打点效率=null・放銃0回で铳点损失=null・どちらか0回で净打点效率=nullを返す。
    // 発生0回の日は0扱い・差分で補完し、無放銃日や無和了日の欠落バイアスを防ぐ。
    const dayPointEfficiency = isFiniteNumber(s['打点效率'])
      ? s['打点效率']
      : estWins === 0
        ? 0
        : null;
    const dayDealInLoss = isFiniteNumber(s['铳点损失'])
      ? s['铳点损失']
      : estDealIns === 0
        ? 0
        : null;
    const dayNetPointEfficiency = isFiniteNumber(s['净打点效率'])
      ? s['净打点效率']
      : dayPointEfficiency !== null && dayDealInLoss !== null
        ? dayPointEfficiency - dayDealInLoss
        : null;

    addWeighted(avgPointEfficiency, dayPointEfficiency, c);
    addWeighted(dealInPointLoss, dayDealInLoss, c);
    addWeighted(netPointEfficiency, dayNetPointEfficiency, c);
    addWeighted(avgStartingShanten, s['平均起手向听'], c);
    addWeighted(avgStartingShantenDealer, s['平均起手向听亲'], c);
    addWeighted(avgStartingShantenNonDealer, s['平均起手向听子'], c);

    // 和了回数分母
    addWeighted(avgWinScore, s['平均打点'], estWins);
    addWeightedRate(tsumoRate, s['自摸率'], estWins);
    addWeightedRate(damaRate, s['默听率'], estWins);
    addWeighted(avgWinTurn, s['和了巡数'], estWins);

    // 放銃回数分母
    addWeighted(avgDealInScore, s['平均铳点'], estDealIns);
    addWeightedRate(dealInWhileRiichiRate, s['放铳时立直率'], estDealIns);
    addWeightedRate(dealInWhileCallRate, s['放铳时副露率'], estDealIns);

    // 立直回数分母
    addWeightedRate(riichiWinRate, s['立直后和牌率'], estRiichis);
    addWeightedRate(riichiDealInRate, s['立直后放铳率'], estRiichis);
    addWeightedRate(riichiNonInstantDealInRate, s['立直后非瞬间放铳率'], estRiichis);
    addWeightedRate(riichiDrawRate, s['立直后流局率'], estRiichis);
    addWeighted(avgRiichiTurn, s['立直巡目'], estRiichis);
    addWeighted(riichiNetScore, s['立直收支'], estRiichis);
    addWeightedRate(firstRiichiRate, s['先制率'], estRiichis);
    addWeightedRate(chaseRiichiRate, s['追立率'], estRiichis);
    addWeightedRate(chasedRiichiRate, s['被追率'], estRiichis);
    addWeightedRate(furitenRiichiRate, s['振听立直率'], estRiichis);
    addWeightedRate(riichiGoodShapeRate, s['立直好型'], estRiichis);
    addWeightedRate(riichiMultiWaitRate, s['立直多面'], estRiichis);
    addWeightedRate(riichiGoodShape2Rate, s['立直好型2'], estRiichis);

    // 立直和了・立直放銃分母
    addWeightedRate(ippatsuRate, s['一发率'], estRiichiWins);
    addWeightedRate(uraDoraRate, s['里宝率'], estRiichiWins);
    addWeighted(riichiAvgIncome, s['立直收入'], estRiichiWins);
    addWeighted(riichiAvgExpense, s['立直支出'], estRiichiDealIns);

    // 副露回数分母
    addWeightedRate(callWinRate, s['副露后和牌率'], estCalls);
    addWeightedRate(callDealInRate, s['副露后放铳率'], estCalls);
    addWeightedRate(callDrawRate, s['副露后流局率'], estCalls);

    // 流局回数分母
    addWeightedRate(drawTenpaiRate, s['流听率'], estDraws);

    // 被炸回数分母
    addWeighted(avgBlownScore, s['平均被炸点数'], estBlowns);

    // 回数合算
    if (isFiniteNumber(s['立直和了'])) riichiWinCount += s['立直和了'];
    if (isFiniteNumber(s['副露和了'])) callWinCount += s['副露和了'];
    if (isFiniteNumber(s['默听和了'])) damaWinCount += s['默听和了'];
    if (isFiniteNumber(s['放铳至立直'])) dealInToRiichiCount += s['放铳至立直'];
    if (isFiniteNumber(s['放铳至副露'])) dealInToCallCount += s['放铳至副露'];
    if (isFiniteNumber(s['放铳至默听'])) dealInToDamaCount += s['放铳至默听'];

    // 最大値
    if (isFiniteNumber(s['最大连庄'])) {
      maxRepeatDealer = maxRepeatDealer === null ? s['最大连庄'] : Math.max(maxRepeatDealer, s['最大连庄']);
    }
    if (isFiniteNumber(s['最大累计番数'])) {
      maxHan = maxHan === null ? s['最大累计番数'] : Math.max(maxHan, s['最大累计番数']);
    }
  }

  const [riichiWinInt = 0, callWinInt = 0, damaWinInt = 0] = allocateIntegerCounts([
    riichiWinCount,
    callWinCount,
    damaWinCount,
  ]);
  const [dealInToRiichiInt = 0, dealInToCallInt = 0, dealInToDamaInt = 0] = allocateIntegerCounts([
    dealInToRiichiCount,
    dealInToCallCount,
    dealInToDamaCount,
  ]);

  return {
    roundCount: Math.round(roundCount),
    winRate: finalizeWeighted(winRate),
    dealInRate: finalizeWeighted(dealInRate),
    callRate: finalizeWeighted(callRate),
    riichiRate: finalizeWeighted(riichiRate),
    drawRate: finalizeWeighted(drawRate),
    blownRate: finalizeWeighted(blownRate),
    avgPointEfficiency: finalizeWeighted(avgPointEfficiency),
    dealInPointLoss: finalizeWeighted(dealInPointLoss),
    netPointEfficiency: finalizeWeighted(netPointEfficiency),
    avgStartingShanten: finalizeWeighted(avgStartingShanten),
    avgStartingShantenDealer: finalizeWeighted(avgStartingShantenDealer),
    avgStartingShantenNonDealer: finalizeWeighted(avgStartingShantenNonDealer),
    avgWinScore: finalizeWeighted(avgWinScore),
    tsumoRate: finalizeWeighted(tsumoRate),
    damaRate: finalizeWeighted(damaRate),
    avgWinTurn: finalizeWeighted(avgWinTurn),
    avgDealInScore: finalizeWeighted(avgDealInScore),
    dealInWhileRiichiRate: finalizeWeighted(dealInWhileRiichiRate),
    dealInWhileCallRate: finalizeWeighted(dealInWhileCallRate),
    riichiWinRate: finalizeWeighted(riichiWinRate),
    riichiDealInRate: finalizeWeighted(riichiDealInRate),
    riichiNonInstantDealInRate: finalizeWeighted(riichiNonInstantDealInRate),
    riichiDrawRate: finalizeWeighted(riichiDrawRate),
    avgRiichiTurn: finalizeWeighted(avgRiichiTurn),
    riichiNetScore: finalizeWeighted(riichiNetScore),
    firstRiichiRate: finalizeWeighted(firstRiichiRate),
    chaseRiichiRate: finalizeWeighted(chaseRiichiRate),
    chasedRiichiRate: finalizeWeighted(chasedRiichiRate),
    furitenRiichiRate: finalizeWeighted(furitenRiichiRate),
    riichiGoodShapeRate: finalizeWeighted(riichiGoodShapeRate),
    riichiMultiWaitRate: finalizeWeighted(riichiMultiWaitRate),
    riichiGoodShape2Rate: finalizeWeighted(riichiGoodShape2Rate),
    ippatsuRate: finalizeWeighted(ippatsuRate),
    uraDoraRate: finalizeWeighted(uraDoraRate),
    riichiAvgIncome: finalizeWeighted(riichiAvgIncome),
    riichiAvgExpense: finalizeWeighted(riichiAvgExpense),
    callWinRate: finalizeWeighted(callWinRate),
    callDealInRate: finalizeWeighted(callDealInRate),
    callDrawRate: finalizeWeighted(callDrawRate),
    drawTenpaiRate: finalizeWeighted(drawTenpaiRate),
    avgBlownScore: finalizeWeighted(avgBlownScore),
    riichiWinCount: riichiWinInt,
    callWinCount: callWinInt,
    damaWinCount: damaWinInt,
    dealInToRiichiCount: dealInToRiichiInt,
    dealInToCallCount: dealInToCallInt,
    dealInToDamaCount: dealInToDamaInt,
    maxRepeatDealer,
    maxHan,
  };
}

export function aggregateOverview(
  gameType: GameType,
  matches: readonly Pick<MatchRecord, 'modeId' | 'rank' | 'score' | 'gradingScore'>[],
  statsList: readonly PlayerExtendedStats[],
  referenceLevel: number | null = null,
): OverviewStats {
  return {
    basic: aggregateMatches(gameType, matches),
    extended: aggregateExtendedStats(statsList),
    rankPerformance: computeRankPerformance(gameType, matches, referenceLevel),
  };
}

export function diffNullable(a: number | null, b: number | null): number | null {
  if (a === null || b === null) {
    return null;
  }
  return b - a;
}
