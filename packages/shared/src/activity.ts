import { GAME_TYPE_META } from './constants.js';
import type { GameType } from './constants.js';
import { getJstDateParts } from './date.js';
import type { MatchRecord } from './schemas.js';

export interface ActivityBucket {
  readonly key: string;
  readonly label: string;
  readonly matchCount: number;
  readonly rankCounts: readonly number[];
  readonly avgRank: number | null;
  readonly topRate: number | null;
  readonly lastAvoidRate: number | null;
  readonly totalGradingScore: number;
  readonly avgGradingScore: number | null;
}

export interface ActivityKpiSummary {
  readonly totalMatches: number;
  readonly activeDays: number;
  readonly avgMatchesPerActiveDay: number | null;
  readonly maxMatchesInDay: number;
  readonly maxMatchesDate: string | null;
  readonly longestStreakDays: number;
}

export interface ActivitySummary {
  readonly summary: ActivityKpiSummary;
  /** 月曜始まり（月・火・水・木・金・土・日） */
  readonly byWeekday: readonly ActivityBucket[];
  /** JST 0時〜23時 */
  readonly byHour: readonly ActivityBucket[];
  /** 深夜(0-5) / 朝(6-11) / 昼(12-17) / 夜(18-23) */
  readonly byTimeSlot: readonly ActivityBucket[];
  /** 1日の何戦目か（1戦目〜5戦目・6戦目+） */
  readonly byDailyGameOrder: readonly ActivityBucket[];
}

const WEEKDAY_SPECS: readonly {
  readonly key: string;
  readonly label: string;
  readonly jsDay: number;
}[] = [
  { key: 'mon', label: '月', jsDay: 1 },
  { key: 'tue', label: '火', jsDay: 2 },
  { key: 'wed', label: '水', jsDay: 3 },
  { key: 'thu', label: '木', jsDay: 4 },
  { key: 'fri', label: '金', jsDay: 5 },
  { key: 'sat', label: '土', jsDay: 6 },
  { key: 'sun', label: '日', jsDay: 0 },
];

const TIME_SLOT_SPECS: readonly {
  readonly key: string;
  readonly label: string;
}[] = [
  { key: 'late_night', label: '深夜 (0-5時)' },
  { key: 'morning', label: '朝 (6-11時)' },
  { key: 'afternoon', label: '昼 (12-17時)' },
  { key: 'evening', label: '夜 (18-23時)' },
];

const DAILY_ORDER_MAX_SINGLE = 5;
const DAILY_ORDER_SPECS: readonly {
  readonly key: string;
  readonly label: string;
}[] = [
  { key: '1', label: '1戦目' },
  { key: '2', label: '2戦目' },
  { key: '3', label: '3戦目' },
  { key: '4', label: '4戦目' },
  { key: '5', label: '5戦目' },
  { key: '6+', label: '6戦目+' },
];

interface MutableBucket {
  readonly key: string;
  readonly label: string;
  matchCount: number;
  rankSum: number;
  readonly rankCounts: number[];
  totalGradingScore: number;
}

function createMutableBucket(key: string, label: string, playerCount: number): MutableBucket {
  return {
    key,
    label,
    matchCount: 0,
    rankSum: 0,
    rankCounts: Array.from({ length: playerCount }, () => 0),
    totalGradingScore: 0,
  };
}

function addMatchToBucket(bucket: MutableBucket, match: MatchRecord, playerCount: number): void {
  bucket.matchCount += 1;
  bucket.rankSum += match.rank;
  bucket.totalGradingScore += match.gradingScore;
  if (match.rank >= 1 && match.rank <= playerCount) {
    bucket.rankCounts[match.rank - 1] = (bucket.rankCounts[match.rank - 1] ?? 0) + 1;
  }
}

function finalizeBucket(bucket: MutableBucket, playerCount: number): ActivityBucket {
  const n = bucket.matchCount;
  if (n === 0) {
    return {
      key: bucket.key,
      label: bucket.label,
      matchCount: 0,
      rankCounts: bucket.rankCounts,
      avgRank: null,
      topRate: null,
      lastAvoidRate: null,
      totalGradingScore: 0,
      avgGradingScore: null,
    };
  }
  const topCount = bucket.rankCounts[0] ?? 0;
  const lastCount = bucket.rankCounts[playerCount - 1] ?? 0;
  return {
    key: bucket.key,
    label: bucket.label,
    matchCount: n,
    rankCounts: bucket.rankCounts,
    avgRank: bucket.rankSum / n,
    topRate: topCount / n,
    lastAvoidRate: (n - lastCount) / n,
    totalGradingScore: bucket.totalGradingScore,
    avgGradingScore: bucket.totalGradingScore / n,
  };
}

function getTimeSlotIndex(hour: number): number {
  if (hour < 6) return 0;
  if (hour < 12) return 1;
  if (hour < 18) return 2;
  return 3;
}

function parseDateToUtcDayNumber(dateJst: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateJst);
  if (!match) return null;
  const utcMs = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.floor(utcMs / (24 * 60 * 60 * 1000));
}

function computeLongestStreakDays(sortedUniqueDates: readonly string[]): number {
  if (sortedUniqueDates.length === 0) return 0;
  let longest = 1;
  let current = 1;
  let prevDayNum = parseDateToUtcDayNumber(sortedUniqueDates[0]!);

  for (let i = 1; i < sortedUniqueDates.length; i += 1) {
    const dayNum = parseDateToUtcDayNumber(sortedUniqueDates[i]!);
    if (dayNum !== null && prevDayNum !== null && dayNum === prevDayNum + 1) {
      current += 1;
      if (current > longest) longest = current;
    } else {
      current = 1;
    }
    prevDayNum = dayNum;
  }
  return longest;
}

/**
 * 対局一覧（startTime 昇順推奨）から稼働・コンディション分析用の集計を生成する。
 */
export function aggregateActivity(
  gameType: GameType,
  matches: readonly MatchRecord[],
): ActivitySummary {
  const { playerCount } = GAME_TYPE_META[gameType];

  const sortedMatches = [...matches].sort(
    (a, b) => a.startTime - b.startTime || a.uuid.localeCompare(b.uuid),
  );

  const weekdayBuckets = WEEKDAY_SPECS.map((s) =>
    createMutableBucket(s.key, s.label, playerCount),
  );
  // jsDay (0=Sun..6=Sat) -> weekdayBuckets index (0=Mon..6=Sun)
  const weekdayIndexByJsDay = new Map<number, number>(
    WEEKDAY_SPECS.map((s, idx) => [s.jsDay, idx]),
  );

  const hourBuckets = Array.from({ length: 24 }, (_, hour) =>
    createMutableBucket(String(hour).padStart(2, '0'), `${hour}時`, playerCount),
  );

  const timeSlotBuckets = TIME_SLOT_SPECS.map((s) =>
    createMutableBucket(s.key, s.label, playerCount),
  );

  const dailyOrderBuckets = DAILY_ORDER_SPECS.map((s) =>
    createMutableBucket(s.key, s.label, playerCount),
  );

  const dailyMatchCounts = new Map<string, number>();

  for (const m of sortedMatches) {
    const jst = getJstDateParts(m.startTime);
    const weekdayIdx = weekdayIndexByJsDay.get(jst.dayOfWeek) ?? 0;
    addMatchToBucket(weekdayBuckets[weekdayIdx]!, m, playerCount);

    const hourBucket = hourBuckets[jst.hour];
    if (hourBucket) {
      addMatchToBucket(hourBucket, m, playerCount);
    }

    const slotIdx = getTimeSlotIndex(jst.hour);
    addMatchToBucket(timeSlotBuckets[slotIdx]!, m, playerCount);

    // 1日の連戦数（m.dateJst ごとの昇順カウント）
    const dayKey = m.dateJst || jst.dateJst;
    const orderInDay = (dailyMatchCounts.get(dayKey) ?? 0) + 1;
    dailyMatchCounts.set(dayKey, orderInDay);

    const orderBucketIdx =
      orderInDay <= DAILY_ORDER_MAX_SINGLE ? orderInDay - 1 : DAILY_ORDER_MAX_SINGLE;
    addMatchToBucket(dailyOrderBuckets[orderBucketIdx]!, m, playerCount);
  }

  const sortedDates = [...dailyMatchCounts.keys()].sort((a, b) => a.localeCompare(b));
  const activeDays = sortedDates.length;
  let maxMatchesInDay = 0;
  let maxMatchesDate: string | null = null;
  for (const date of sortedDates) {
    const count = dailyMatchCounts.get(date) ?? 0;
    if (count > maxMatchesInDay || (count === maxMatchesInDay && maxMatchesDate !== null && date > maxMatchesDate)) {
      maxMatchesInDay = count;
      maxMatchesDate = date;
    }
  }

  const totalMatches = sortedMatches.length;

  return {
    summary: {
      totalMatches,
      activeDays,
      avgMatchesPerActiveDay: activeDays > 0 ? totalMatches / activeDays : null,
      maxMatchesInDay,
      maxMatchesDate,
      longestStreakDays: computeLongestStreakDays(sortedDates),
    },
    byWeekday: weekdayBuckets.map((b) => finalizeBucket(b, playerCount)),
    byHour: hourBuckets.map((b) => finalizeBucket(b, playerCount)),
    byTimeSlot: timeSlotBuckets.map((b) => finalizeBucket(b, playerCount)),
    byDailyGameOrder: dailyOrderBuckets.map((b) => finalizeBucket(b, playerCount)),
  };
}
