import { getModesForGameType } from '@majsoul-tracker/shared';
import type { GameType, ModeId } from '@majsoul-tracker/shared';

export function isSameModeSet(a: readonly ModeId[], b: readonly ModeId[]): boolean {
  if (a.length !== b.length) return false;
  return b.every((x) => a.includes(x));
}

/**
 * 保存済みの選択モードを、対局履歴のあるモード一覧 (`playedModes`) に基づく実効選択モードへ正規化する。
 * - `playedModes === undefined`: 設定未ロード時は保存値をそのまま返す。
 * - `playedModes.length === 0`: 対局履歴が0戦のときは空配列を返す（UI側では全卓ボタン無効扱い）。
 * - `playedModes.length > 0`: 対局済みモードのみを残し、空になった場合は対局済み全モードへフォールバックする。
 */
export function resolveEffectiveSelectedModes(
  rawSelected: readonly ModeId[],
  playedModes: readonly ModeId[] | undefined,
): readonly ModeId[] {
  if (playedModes === undefined) {
    return rawSelected;
  }
  if (playedModes.length === 0) {
    return [];
  }
  const playedSet = new Set(playedModes);
  const filtered = rawSelected.filter((id) => playedSet.has(id));
  return filtered.length > 0 ? filtered : playedModes;
}

/**
 * 個別の卓ボタンをトグルしたときの次の保存用モード一覧を計算する。
 * - 未対局の卓はトグル不可（null を返す）。
 * - トグル結果が空になる場合、または対局済み卓すべてが選択された場合は
 *   「全卓」意図を保持するため当該ルールの全モードIDを返す。
 */
export function computeToggledModes(
  gameType: GameType,
  currentEffectiveModes: readonly ModeId[],
  targetModeId: ModeId,
  playedModes: readonly ModeId[] | undefined,
): readonly ModeId[] | null {
  const allModeIds = getModesForGameType(gameType).map((m) => m.id);
  const availableModeIds =
    playedModes === undefined
      ? allModeIds
      : allModeIds.filter((id) => playedModes.includes(id));

  if (!availableModeIds.includes(targetModeId)) {
    return null;
  }

  const next = currentEffectiveModes.includes(targetModeId)
    ? currentEffectiveModes.filter((id) => id !== targetModeId)
    : [...currentEffectiveModes, targetModeId];

  if (next.length === 0 || isSameModeSet(next, availableModeIds)) {
    return allModeIds;
  }
  return next;
}
