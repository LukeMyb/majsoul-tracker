const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Unix秒またはUnixミリ秒を JST (Asia/Tokyo, UTC+9) の YYYY-MM-DD 文字列へ変換する。
 */
export function toJstDateString(unixTimestamp: number): string {
  const ms = unixTimestamp < 1e12 ? unixTimestamp * 1000 : unixTimestamp;
  const jst = new Date(ms + JST_OFFSET_MS);
  const year = jst.getUTCFullYear();
  const month = pad2(jst.getUTCMonth() + 1);
  const day = pad2(jst.getUTCDate());
  return `${year}-${month}-${day}`;
}

export interface JstDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  /** 0=日, 1=月, ..., 6=土 (Date#getUTCDay 準拠) */
  readonly dayOfWeek: number;
  /** 0..23 */
  readonly hour: number;
  readonly dateJst: string;
}

/**
 * Unix秒またはUnixミリ秒を JST (UTC+9) の日時要素へ分解する。
 */
export function getJstDateParts(unixTimestamp: number): JstDateParts {
  const ms = unixTimestamp < 1e12 ? unixTimestamp * 1000 : unixTimestamp;
  const jst = new Date(ms + JST_OFFSET_MS);
  const year = jst.getUTCFullYear();
  const month = jst.getUTCMonth() + 1;
  const day = jst.getUTCDate();
  return {
    year,
    month,
    day,
    dayOfWeek: jst.getUTCDay(),
    hour: jst.getUTCHours(),
    dateJst: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

/**
 * YYYY-MM-DD (JST) の 00:00:00.000 を Unixミリ秒 (UTC) へ変換する。
 */
export function jstDateToStartMs(dateJst: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateJst);
  if (!match) {
    throw new Error(`Invalid JST date string: ${dateJst} (expected YYYY-MM-DD)`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return Date.UTC(year, month - 1, day, 0, 0, 0, 0) - JST_OFFSET_MS;
}

/**
 * YYYY-MM-DD (JST) の 23:59:59.999 を Unixミリ秒 (UTC) へ変換する。
 */
export function jstDateToEndMs(dateJst: string): number {
  return jstDateToStartMs(dateJst) + DAY_MS - 1;
}

/**
 * 現在のJST日付を YYYY-MM-DD で返す。
 */
export function todayJst(nowMs: number = Date.now()): string {
  return toJstDateString(nowMs);
}

/**
 * 現在から指定日数前のJST日付を YYYY-MM-DD で返す。
 */
export function daysAgoJst(days: number, nowMs: number = Date.now()): string {
  return toJstDateString(nowMs - days * DAY_MS);
}
