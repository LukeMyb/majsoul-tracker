import type { GameType } from './constants.js';
import type { PlayerExtendedStats } from './schemas.js';

export type StyleShiftKind = 'shift' | 'anomaly';
export type StyleShiftConfidence = 'high' | 'medium';

export type StyleMetricKey =
  | 'callRate'
  | 'riichiRate'
  | 'nonRiichiDealInRate'
  | 'damaRate'
  | 'drawTenpaiRate'
  | 'callDealInRate'
  | 'chaseRiichiRate'
  | 'riichiGoodShapeRate';

export interface StyleShiftMetricChange {
  readonly key: StyleMetricKey;
  readonly label: string;
  readonly before: number;
  readonly after: number;
  readonly diff: number;
  readonly zScore: number;
}

export interface StyleShiftSuggestion {
  readonly id: string;
  readonly kind: StyleShiftKind;
  readonly confidence: StyleShiftConfidence;
  readonly score: number;
  /** shift: 変化開始日 / anomaly: 異質区間の開始日 */
  readonly dateJst: string;
  /** anomaly のみ終了日（shift は null） */
  readonly endDateJst: string | null;
  /** 比較用 Before 期間（shift: 直前区間 / anomaly: 対象期間外の比較区間） */
  readonly beforeFrom: string;
  readonly beforeTo: string;
  /** 比較用 After 期間（shift: 直後区間 / anomaly: 対象期間そのもの） */
  readonly afterFrom: string;
  readonly afterTo: string;
  readonly beforeMatches: number;
  readonly beforeRounds: number;
  readonly afterMatches: number;
  readonly afterRounds: number;
  /** 変化内容の短い要約（例: "副露率 -4.8%・立直率 +3.2%"） */
  readonly headline: string;
  /** 変化の大きい上位指標 */
  readonly metrics: readonly StyleShiftMetricChange[];
  /** 平均起手向聴の差分（after - before）。正は配牌悪化、負は配牌良化 */
  readonly startingShantenDiff: number | null;
  /** 配牌差（起手向聴の偏り）の影響が疑われる場合 true */
  readonly startingShantenNote: boolean;
}

export interface StyleShiftDailyInput {
  readonly dateJst: string;
  readonly matchCount: number;
  readonly extendedStatsList: readonly PlayerExtendedStats[];
}

export interface StyleShiftDetectionResult {
  readonly totalMatches: number;
  readonly totalRounds: number;
  readonly sufficientData: boolean;
  readonly suggestions: readonly StyleShiftSuggestion[];
}

interface MetricSpec {
  readonly key: StyleMetricKey;
  readonly label: string;
  /** 実用上意味のある最小差分（割合: 0.03 = 3.0pt） */
  readonly minAbsDiff: number;
  /** 検定に必要な最小試行回数（前後それぞれ） */
  readonly minTrials: number;
  /** 総合スコア計算時の重み */
  readonly weight: number;
}

const STYLE_METRIC_SPECS: readonly MetricSpec[] = [
  { key: 'callRate', label: '副露率', minAbsDiff: 0.025, minTrials: 120, weight: 1.2 },
  { key: 'riichiRate', label: '立直率', minAbsDiff: 0.022, minTrials: 120, weight: 1.2 },
  {
    key: 'nonRiichiDealInRate',
    label: '非立直放銃率',
    minAbsDiff: 0.012,
    minTrials: 150,
    weight: 1.15,
  },
  { key: 'damaRate', label: 'ダマ率', minAbsDiff: 0.035, minTrials: 40, weight: 0.9 },
  { key: 'drawTenpaiRate', label: '流局聴牌率', minAbsDiff: 0.055, minTrials: 30, weight: 0.85 },
  { key: 'callDealInRate', label: '副露後放銃率', minAbsDiff: 0.03, minTrials: 45, weight: 0.9 },
  {
    key: 'chaseRiichiRate',
    label: '追っかけ立直率',
    minAbsDiff: 0.045,
    minTrials: 35,
    weight: 0.85,
  },
  {
    key: 'riichiGoodShapeRate',
    label: '立直好型率',
    minAbsDiff: 0.055,
    minTrials: 35,
    weight: 0.85,
  },
];

const METRIC_COUNT = STYLE_METRIC_SPECS.length;

// 検出パラメータ（対局数ではなく実局数ベースで判定して1日あたりの試合数偏りを吸収）
const MIN_TOTAL_ROUNDS_FOR_DETECTION = 500;
const MIN_SEGMENT_ROUNDS = 220;
const MAX_SHIFT_POINTS = 3;
const MAX_ANOMALIES = 3;
const SHIFT_SINGLE_Z_THRESHOLD = 2.75;
const SHIFT_COMPOSITE_SCORE_THRESHOLD = 11.5;
const SHIFT_HIGH_CONFIDENCE_Z = 3.5;
const SHIFT_HIGH_CONFIDENCE_SCORE = 18.0;

const ANOMALY_MIN_WINDOW_ROUNDS = 220;
const ANOMALY_TARGET_WINDOW_ROUNDS = 420;
const ANOMALY_MAX_WINDOW_RATIO = 0.42;
const ANOMALY_SINGLE_Z_THRESHOLD = 3.0;
const ANOMALY_COMPOSITE_SCORE_THRESHOLD = 13.5;
const ANOMALY_HIGH_CONFIDENCE_Z = 3.7;
const ANOMALY_HIGH_CONFIDENCE_SCORE = 20.0;

const STARTING_SHANTEN_NOTE_THRESHOLD = 0.12;

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp01(v: number | null | undefined): number {
  if (!isFiniteNum(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

interface PrefixData {
  readonly dates: readonly string[];
  readonly matches: Float64Array;
  readonly rounds: Float64Array;
  readonly shantenSum: Float64Array;
  readonly shantenWeight: Float64Array;
  /** metricIdx * (N + 1) + idx */
  readonly success: Float64Array;
  readonly trials: Float64Array;
  readonly length: number;
}

function buildPrefixData(dailyInputs: readonly StyleShiftDailyInput[]): PrefixData {
  // 局数 > 0 の日のみ日付昇順に並べる
  const sorted = [...dailyInputs]
    .filter((d) => d.extendedStatsList.some((s) => isFiniteNum(s.count) && s.count > 0))
    .sort((a, b) => a.dateJst.localeCompare(b.dateJst));

  const n = sorted.length;
  const stride = n + 1;
  const dates: string[] = [];
  const matches = new Float64Array(stride);
  const rounds = new Float64Array(stride);
  const shantenSum = new Float64Array(stride);
  const shantenWeight = new Float64Array(stride);
  const success = new Float64Array(METRIC_COUNT * stride);
  const trials = new Float64Array(METRIC_COUNT * stride);

  for (let i = 0; i < n; i += 1) {
    const day = sorted[i]!;
    dates.push(day.dateJst);

    let dayRounds = 0;
    let dayShantenSum = 0;
    let dayShantenWeight = 0;
    const daySuccess = new Float64Array(METRIC_COUNT);
    const dayTrials = new Float64Array(METRIC_COUNT);

    for (const s of day.extendedStatsList) {
      if (!isFiniteNum(s.count) || s.count <= 0) continue;
      const r = s.count;
      dayRounds += r;

      const winRate = clamp01(s.和牌率);
      const dealInRate = clamp01(s.放铳率);
      const callRate = clamp01(s.副露率);
      const riichiRate = clamp01(s.立直率);
      const drawRate = clamp01(s.流局率);

      const winCount = r * winRate;
      const dealInCount = r * dealInRate;
      const callCount = r * callRate;
      const riichiCount = r * riichiRate;
      const drawCount = r * drawRate;

      // 0: callRate
      dayTrials[0] += r;
      daySuccess[0] += callCount;
      // 1: riichiRate
      dayTrials[1] += r;
      daySuccess[1] += riichiCount;
      // 2: nonRiichiDealInRate
      dayTrials[2] += r;
      daySuccess[2] += dealInCount * (1 - clamp01(s.放铳时立直率));
      // 3: damaRate
      if (winCount > 0) {
        dayTrials[3] += winCount;
        daySuccess[3] += winCount * clamp01(s.默听率);
      }
      // 4: drawTenpaiRate
      if (drawCount > 0) {
        dayTrials[4] += drawCount;
        daySuccess[4] += drawCount * clamp01(s.流听率);
      }
      // 5: callDealInRate
      if (callCount > 0) {
        dayTrials[5] += callCount;
        daySuccess[5] += callCount * clamp01(s.副露后放铳率);
      }
      // 6: chaseRiichiRate
      if (riichiCount > 0) {
        dayTrials[6] += riichiCount;
        daySuccess[6] += riichiCount * clamp01(s.追立率);
      }
      // 7: riichiGoodShapeRate
      if (riichiCount > 0) {
        dayTrials[7] += riichiCount;
        daySuccess[7] += riichiCount * clamp01(s.立直好型);
      }

      if (isFiniteNum(s.平均起手向听)) {
        dayShantenSum += s.平均起手向听 * r;
        dayShantenWeight += r;
      }
    }

    matches[i + 1] = matches[i]! + day.matchCount;
    rounds[i + 1] = rounds[i]! + dayRounds;
    shantenSum[i + 1] = shantenSum[i]! + dayShantenSum;
    shantenWeight[i + 1] = shantenWeight[i]! + dayShantenWeight;

    for (let m = 0; m < METRIC_COUNT; m += 1) {
      const offset = m * stride;
      success[offset + i + 1] = success[offset + i]! + daySuccess[m]!;
      trials[offset + i + 1] = trials[offset + i]! + dayTrials[m]!;
    }
  }

  return {
    dates,
    matches,
    rounds,
    shantenSum,
    shantenWeight,
    success,
    trials,
    length: n,
  };
}

interface SegmentSlice {
  readonly start: number;
  readonly end: number;
}

interface ComparisonEvaluation {
  readonly compositeScore: number;
  readonly maxAbsZ: number;
  readonly changes: readonly StyleShiftMetricChange[];
  readonly startingShantenDiff: number | null;
  readonly startingShantenNote: boolean;
}

function sumMetric(
  arr: Float64Array,
  stride: number,
  metricIdx: number,
  slices: readonly SegmentSlice[],
): number {
  const offset = metricIdx * stride;
  let total = 0;
  for (const sl of slices) {
    total += arr[offset + sl.end]! - arr[offset + sl.start]!;
  }
  return total;
}

function sumScalar(arr: Float64Array, slices: readonly SegmentSlice[]): number {
  let total = 0;
  for (const sl of slices) {
    total += arr[sl.end]! - arr[sl.start]!;
  }
  return total;
}

function evaluateSlices(
  prefix: PrefixData,
  beforeSlices: readonly SegmentSlice[],
  afterSlices: readonly SegmentSlice[],
): ComparisonEvaluation {
  const stride = prefix.length + 1;
  const changes: StyleShiftMetricChange[] = [];
  let compositeScore = 0;
  let maxAbsZ = 0;

  for (let m = 0; m < METRIC_COUNT; m += 1) {
    const spec = STYLE_METRIC_SPECS[m]!;
    const nA = sumMetric(prefix.trials, stride, m, beforeSlices);
    const nB = sumMetric(prefix.trials, stride, m, afterSlices);
    if (nA < spec.minTrials || nB < spec.minTrials) continue;

    const kA = sumMetric(prefix.success, stride, m, beforeSlices);
    const kB = sumMetric(prefix.success, stride, m, afterSlices);
    const pA = kA / nA;
    const pB = kB / nB;
    const diff = pB - pA;
    if (Math.abs(diff) < spec.minAbsDiff) continue;

    const pooled = (kA + kB) / (nA + nB);
    const variance = pooled * (1 - pooled) * (1 / nA + 1 / nB);
    if (variance <= 1e-12) continue;

    const z = diff / Math.sqrt(variance);
    const absZ = Math.abs(z);
    if (absZ < 1.96) continue;

    // 極端な単一指標がスコアを支配しすぎないよう上限を設けて加算
    const cappedZ = Math.min(absZ, 6.0);
    compositeScore += spec.weight * cappedZ * cappedZ;
    if (absZ > maxAbsZ) {
      maxAbsZ = absZ;
    }

    changes.push({
      key: spec.key,
      label: spec.label,
      before: pA,
      after: pB,
      diff,
      zScore: z,
    });
  }

  changes.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));

  const shantenWeightA = sumScalar(prefix.shantenWeight, beforeSlices);
  const shantenWeightB = sumScalar(prefix.shantenWeight, afterSlices);
  let startingShantenDiff: number | null = null;
  if (shantenWeightA >= 100 && shantenWeightB >= 100) {
    const meanA = sumScalar(prefix.shantenSum, beforeSlices) / shantenWeightA;
    const meanB = sumScalar(prefix.shantenSum, afterSlices) / shantenWeightB;
    startingShantenDiff = meanB - meanA;
  }

  const startingShantenNote =
    startingShantenDiff !== null &&
    Math.abs(startingShantenDiff) >= STARTING_SHANTEN_NOTE_THRESHOLD;

  return {
    compositeScore,
    maxAbsZ,
    changes,
    startingShantenDiff,
    startingShantenNote,
  };
}

function formatSignedPt(diff: number): string {
  const pct = diff * 100;
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

function buildHeadline(changes: readonly StyleShiftMetricChange[]): string {
  return changes
    .slice(0, 3)
    .map((c) => `${c.label} ${formatSignedPt(c.diff)}`)
    .join('・');
}

function detectShiftBoundaries(prefix: PrefixData): readonly number[] {
  const n = prefix.length;
  if (n < 2) return [];

  const boundaries: number[] = [];

  function findBestSplit(start: number, end: number): { splitIdx: number; score: number } | null {
    const segRounds = prefix.rounds[end]! - prefix.rounds[start]!;
    if (segRounds < MIN_SEGMENT_ROUNDS * 2) return null;

    let bestIdx = -1;
    let bestScore = 0;

    for (let split = start + 1; split < end; split += 1) {
      const leftRounds = prefix.rounds[split]! - prefix.rounds[start]!;
      const rightRounds = prefix.rounds[end]! - prefix.rounds[split]!;
      if (leftRounds < MIN_SEGMENT_ROUNDS || rightRounds < MIN_SEGMENT_ROUNDS) {
        continue;
      }

      const ev = evaluateSlices(
        prefix,
        [{ start, end: split }],
        [{ start: split, end }],
      );
      if (ev.changes.length === 0) continue;

      const passes =
        ev.maxAbsZ >= SHIFT_SINGLE_Z_THRESHOLD ||
        ev.compositeScore >= SHIFT_COMPOSITE_SCORE_THRESHOLD;
      if (!passes) continue;

      if (ev.compositeScore > bestScore) {
        bestScore = ev.compositeScore;
        bestIdx = split;
      }
    }

    return bestIdx >= 0 ? { splitIdx: bestIdx, score: bestScore } : null;
  }

  // 反復的に最も強い変化点を追加（Binary Segmentation）
  for (let step = 0; step < MAX_SHIFT_POINTS; step += 1) {
    const sortedBounds = [0, ...boundaries, n].sort((a, b) => a - b);
    let globalBest: { splitIdx: number; score: number } | null = null;

    for (let i = 0; i < sortedBounds.length - 1; i += 1) {
      const start = sortedBounds[i]!;
      const end = sortedBounds[i + 1]!;
      const cand = findBestSplit(start, end);
      if (cand && (!globalBest || cand.score > globalBest.score)) {
        globalBest = cand;
      }
    }

    if (!globalBest) break;
    boundaries.push(globalBest.splitIdx);
  }

  boundaries.sort((a, b) => a - b);
  return boundaries;
}

interface RawAnomalyCandidate {
  readonly segStart: number;
  readonly segEnd: number;
  readonly winStart: number;
  readonly winEnd: number;
  readonly eval: ComparisonEvaluation;
}

function detectAnomaliesInSegment(
  prefix: PrefixData,
  segStart: number,
  segEnd: number,
): readonly RawAnomalyCandidate[] {
  const segRounds = prefix.rounds[segEnd]! - prefix.rounds[segStart]!;
  // ベースラインに十分なデータが必要なので、最低でも窓の2.5倍以上の局数がある区間のみ探索
  if (segRounds < ANOMALY_MIN_WINDOW_ROUNDS * 2.6) {
    return [];
  }

  const maxWinRounds = Math.min(
    Math.max(ANOMALY_TARGET_WINDOW_ROUNDS, segRounds * 0.25),
    segRounds * ANOMALY_MAX_WINDOW_RATIO,
  );

  const hits: RawAnomalyCandidate[] = [];

  for (let winStart = segStart; winStart < segEnd; winStart += 1) {
    // 目標局数に達する最初の winEnd を探す
    let winEnd = winStart + 1;
    while (
      winEnd < segEnd &&
      prefix.rounds[winEnd]! - prefix.rounds[winStart]! < ANOMALY_TARGET_WINDOW_ROUNDS
    ) {
      winEnd += 1;
    }

    const winRounds = prefix.rounds[winEnd]! - prefix.rounds[winStart]!;
    if (winRounds < ANOMALY_MIN_WINDOW_ROUNDS || winRounds > maxWinRounds) {
      continue;
    }

    const baselineSlices: SegmentSlice[] = [];
    if (winStart > segStart) {
      baselineSlices.push({ start: segStart, end: winStart });
    }
    if (winEnd < segEnd) {
      baselineSlices.push({ start: winEnd, end: segEnd });
    }
    const baselineRounds = sumScalar(prefix.rounds, baselineSlices);
    if (baselineRounds < MIN_SEGMENT_ROUNDS) {
      continue;
    }

    const ev = evaluateSlices(prefix, baselineSlices, [{ start: winStart, end: winEnd }]);
    if (ev.changes.length === 0) continue;

    const passes =
      ev.maxAbsZ >= ANOMALY_SINGLE_Z_THRESHOLD ||
      ev.compositeScore >= ANOMALY_COMPOSITE_SCORE_THRESHOLD;
    if (!passes) continue;

    hits.push({
      segStart,
      segEnd,
      winStart,
      winEnd,
      eval: ev,
    });
  }

  if (hits.length === 0) return [];

  // 非最大抑制（NMS）で重なる窓のうち最もスコアが高い区間を採用
  hits.sort((a, b) => b.eval.compositeScore - a.eval.compositeScore);
  const selected: RawAnomalyCandidate[] = [];
  for (const cand of hits) {
    const overlaps = selected.some(
      (s) => cand.winStart < s.winEnd && s.winStart < cand.winEnd,
    );
    if (!overlaps) {
      selected.push(cand);
    }
  }

  return selected;
}

/**
 * 日別詳細スタッツから「この期間から打ち方が変わった（shift）」および
 * 「この期間だけ打ち方が違う（anomaly）」を統計的に推測する。
 */
export function detectStyleShifts(
  _gameType: GameType,
  dailyInputs: readonly StyleShiftDailyInput[],
): StyleShiftDetectionResult {
  const prefix = buildPrefixData(dailyInputs);
  const totalMatches = Math.round(prefix.matches[prefix.length] ?? 0);
  const totalRounds = Math.round(prefix.rounds[prefix.length] ?? 0);

  if (totalRounds < MIN_TOTAL_ROUNDS_FOR_DETECTION || prefix.length < 4) {
    return {
      totalMatches,
      totalRounds,
      sufficientData: false,
      suggestions: [],
    };
  }

  const shiftBoundaries = detectShiftBoundaries(prefix);
  const allBounds = [0, ...shiftBoundaries, prefix.length];
  const suggestions: StyleShiftSuggestion[] = [];

  // 1. 定着した変化点（shift）を整形
  for (let i = 0; i < shiftBoundaries.length; i += 1) {
    const splitIdx = shiftBoundaries[i]!;
    const prevStart = allBounds[i]!;
    const nextEnd = allBounds[i + 2]!;

    const ev = evaluateSlices(
      prefix,
      [{ start: prevStart, end: splitIdx }],
      [{ start: splitIdx, end: nextEnd }],
    );
    if (ev.changes.length === 0) continue;

    const beforeFrom = prefix.dates[prevStart]!;
    const beforeTo = prefix.dates[splitIdx - 1]!;
    const afterFrom = prefix.dates[splitIdx]!;
    const afterTo = prefix.dates[nextEnd - 1]!;

    const confidence: StyleShiftConfidence =
      ev.maxAbsZ >= SHIFT_HIGH_CONFIDENCE_Z || ev.compositeScore >= SHIFT_HIGH_CONFIDENCE_SCORE
        ? 'high'
        : 'medium';

    suggestions.push({
      id: `shift-${afterFrom}`,
      kind: 'shift',
      confidence,
      score: Number(ev.compositeScore.toFixed(2)),
      dateJst: afterFrom,
      endDateJst: null,
      beforeFrom,
      beforeTo,
      afterFrom,
      afterTo,
      beforeMatches: Math.round(prefix.matches[splitIdx]! - prefix.matches[prevStart]!),
      beforeRounds: Math.round(prefix.rounds[splitIdx]! - prefix.rounds[prevStart]!),
      afterMatches: Math.round(prefix.matches[nextEnd]! - prefix.matches[splitIdx]!),
      afterRounds: Math.round(prefix.rounds[nextEnd]! - prefix.rounds[splitIdx]!),
      headline: buildHeadline(ev.changes),
      metrics: ev.changes.slice(0, 4),
      startingShantenDiff:
        ev.startingShantenDiff !== null ? Number(ev.startingShantenDiff.toFixed(3)) : null,
      startingShantenNote: ev.startingShantenNote,
    });
  }

  // 2. 各定常区間内の一時的異質区間（anomaly）を探索
  const anomalyCandidates: RawAnomalyCandidate[] = [];
  for (let i = 0; i < allBounds.length - 1; i += 1) {
    const segStart = allBounds[i]!;
    const segEnd = allBounds[i + 1]!;
    anomalyCandidates.push(...detectAnomaliesInSegment(prefix, segStart, segEnd));
  }

  anomalyCandidates.sort((a, b) => b.eval.compositeScore - a.eval.compositeScore);
  for (const cand of anomalyCandidates.slice(0, MAX_ANOMALIES)) {
    const afterFrom = prefix.dates[cand.winStart]!;
    const afterTo = prefix.dates[cand.winEnd - 1]!;

    // 比較用 Before 期間には、同じ定常区間内でより局数が多い側（前または後）を採用
    const leftRounds = prefix.rounds[cand.winStart]! - prefix.rounds[cand.segStart]!;
    const rightRounds = prefix.rounds[cand.segEnd]! - prefix.rounds[cand.winEnd]!;
    const useLeft = leftRounds >= rightRounds && cand.winStart > cand.segStart;
    const beforeFrom = useLeft ? prefix.dates[cand.segStart]! : prefix.dates[cand.winEnd]!;
    const beforeTo = useLeft
      ? prefix.dates[cand.winStart - 1]!
      : prefix.dates[cand.segEnd - 1]!;
    const beforeMatches = useLeft
      ? Math.round(prefix.matches[cand.winStart]! - prefix.matches[cand.segStart]!)
      : Math.round(prefix.matches[cand.segEnd]! - prefix.matches[cand.winEnd]!);
    const beforeRounds = Math.round(useLeft ? leftRounds : rightRounds);

    const confidence: StyleShiftConfidence =
      cand.eval.maxAbsZ >= ANOMALY_HIGH_CONFIDENCE_Z ||
      cand.eval.compositeScore >= ANOMALY_HIGH_CONFIDENCE_SCORE
        ? 'high'
        : 'medium';

    suggestions.push({
      id: `anomaly-${afterFrom}-${afterTo}`,
      kind: 'anomaly',
      confidence,
      score: Number(cand.eval.compositeScore.toFixed(2)),
      dateJst: afterFrom,
      endDateJst: afterTo,
      beforeFrom,
      beforeTo,
      afterFrom,
      afterTo,
      beforeMatches,
      beforeRounds,
      afterMatches: Math.round(prefix.matches[cand.winEnd]! - prefix.matches[cand.winStart]!),
      afterRounds: Math.round(prefix.rounds[cand.winEnd]! - prefix.rounds[cand.winStart]!),
      headline: buildHeadline(cand.eval.changes),
      metrics: cand.eval.changes.slice(0, 4),
      startingShantenDiff:
        cand.eval.startingShantenDiff !== null
          ? Number(cand.eval.startingShantenDiff.toFixed(3))
          : null,
      startingShantenNote: cand.eval.startingShantenNote,
    });
  }

  // 時系列（日付昇順）に並べて返す
  suggestions.sort((a, b) => a.dateJst.localeCompare(b.dateJst));

  return {
    totalMatches,
    totalRounds,
    sufficientData: true,
    suggestions,
  };
}
