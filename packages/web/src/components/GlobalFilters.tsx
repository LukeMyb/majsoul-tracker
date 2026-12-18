import { useState } from 'react';
import { Calendar, Filter, Hash } from 'lucide-react';
import { daysAgoJst, getModesForGameType, todayJst } from '@majsoul-tracker/shared';
import type { GameType, Milestone, ModeId } from '@majsoul-tracker/shared';
import {
  computeToggledModes,
  isSameModeSet,
  resolveEffectiveSelectedModes,
} from '../lib/modeFilter.js';

export type RangeMode = 'date' | 'count';

interface GlobalFiltersProps {
  readonly gameType: GameType;
  readonly rangeMode: RangeMode;
  readonly onChangeRangeMode: (mode: RangeMode) => void;
  readonly from: string;
  readonly to: string;
  readonly onChangeRange: (from: string, to: string) => void;
  readonly recentMatches: number | null;
  readonly skipMatches?: number;
  readonly onChangeRecentMatches: (count: number | null) => void;
  readonly onResetSkipMatches?: () => void;
  readonly selectedModes: readonly ModeId[];
  readonly playedModes?: readonly ModeId[];
  readonly onChangeModes: (modes: readonly ModeId[]) => void;
  readonly milestones: readonly Milestone[];
  readonly showDateRange?: boolean;
}

const RECENT_PRESETS = [20, 50, 100, 200, 500] as const;

export function GlobalFilters({
  gameType,
  rangeMode,
  onChangeRangeMode,
  from,
  to,
  onChangeRange,
  recentMatches,
  skipMatches = 0,
  onChangeRecentMatches,
  onResetSkipMatches,
  selectedModes,
  playedModes,
  onChangeModes,
  milestones,
  showDateRange = true,
}: GlobalFiltersProps) {
  const [editingCount, setEditingCount] = useState<string | null>(null);
  const countInput = editingCount ?? (recentMatches === null ? '' : String(recentMatches));
  const modeDefs = getModesForGameType(gameType);
  const allModeIds = modeDefs.map((m) => m.id);
  const eastModeIds = modeDefs.filter((m) => m.length === 'east').map((m) => m.id);
  const southModeIds = modeDefs.filter((m) => m.length === 'south').map((m) => m.id);

  const availableModeIds =
    playedModes === undefined
      ? allModeIds
      : allModeIds.filter((id) => playedModes.includes(id));
  const availableEastModeIds = eastModeIds.filter((id) => availableModeIds.includes(id));
  const availableSouthModeIds = southModeIds.filter((id) => availableModeIds.includes(id));
  const effectiveSelectedModes = resolveEffectiveSelectedModes(selectedModes, playedModes);

  const hasAnyAvailableMode = availableModeIds.length > 0;
  const hasAvailableEast = availableEastModeIds.length > 0;
  const hasAvailableSouth = availableSouthModeIds.length > 0;

  const today = todayJst();
  const thisMonthStart = `${today.slice(0, 7)}-01`;

  const applyRecentPreset = (count: number | null) => {
    setEditingCount(null);
    onChangeRecentMatches(count);
  };

  const handleCountInputChange = (raw: string) => {
    setEditingCount(raw);
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1) {
      onChangeRecentMatches(parsed);
    }
  };

  const handleCountInputBlur = () => {
    setEditingCount(null);
  };

  const toggleMode = (id: ModeId) => {
    const next = computeToggledModes(gameType, effectiveSelectedModes, id, playedModes);
    if (next !== null) {
      onChangeModes(next);
    }
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-[#161b22] p-3 sm:p-3.5">
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        {/* 期間指定（日付 / 試合数） */}
        {showDateRange && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="flex items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-slate-400">
                {rangeMode === 'date' ? (
                  <Calendar className="h-3.5 w-3.5" />
                ) : (
                  <Hash className="h-3.5 w-3.5" />
                )}
                範囲
              </span>

              <div className="inline-flex shrink-0 rounded-md bg-slate-900 p-0.5 ring-1 ring-slate-800">
                <button
                  type="button"
                  onClick={() => onChangeRangeMode('date')}
                  className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    rangeMode === 'date'
                      ? 'bg-slate-700 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  日付
                </button>
                <button
                  type="button"
                  onClick={() => onChangeRangeMode('count')}
                  className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    rangeMode === 'count'
                      ? 'bg-slate-700 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  試合数
                </button>
              </div>
            </div>

            {rangeMode === 'date' ? (
              <>
                <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto sm:flex-wrap sm:overflow-visible">
                  {[
                    { label: '全期間', f: '', t: '' },
                    { label: '今日', f: today, t: today },
                    { label: '直近7日', f: daysAgoJst(6), t: today },
                    { label: '直近30日', f: daysAgoJst(29), t: today },
                    { label: '直近90日', f: daysAgoJst(89), t: today },
                    { label: '今月', f: thisMonthStart, t: today },
                  ].map((preset) => {
                    const active = from === preset.f && to === preset.t;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => onChangeRange(preset.f, preset.t)}
                        className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                            : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}

                  {milestones.length > 0 && (
                    <select
                      aria-label="マイルストーン以降を選択"
                      value=""
                      onChange={(e) => {
                        if (e.target.value) {
                          onChangeRange(e.target.value, today);
                        }
                      }}
                      className="shrink-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-amber-300 focus:border-amber-500 focus:outline-none"
                    >
                      <option value="">マイルストーン以降...</option>
                      {milestones.map((m) => (
                        <option key={m.id} value={m.dateJst}>
                          {m.dateJst} {m.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:flex sm:w-auto">
                  <input
                    type="date"
                    value={from}
                    onChange={(e) => onChangeRange(e.target.value, to)}
                    className="w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-emerald-500 focus:outline-none sm:w-auto"
                  />
                  <span className="text-xs text-slate-500">〜</span>
                  <input
                    type="date"
                    value={to}
                    onChange={(e) => onChangeRange(from, e.target.value)}
                    className="w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 tabular-nums focus:border-emerald-500 focus:outline-none sm:w-auto"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto sm:flex-wrap sm:overflow-visible">
                  <button
                    type="button"
                    onClick={() => applyRecentPreset(null)}
                    className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      skipMatches === 0 && recentMatches === null
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    全期間
                  </button>
                  {RECENT_PRESETS.map((cnt) => {
                    const active = skipMatches === 0 && recentMatches === cnt;
                    return (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => applyRecentPreset(cnt)}
                        className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                            : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        直近{cnt}戦
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-slate-400">
                    <span>{skipMatches > 0 ? '区間' : '直近'}</span>
                    <input
                      type="number"
                      min={1}
                      step={10}
                      placeholder="全戦"
                      value={countInput}
                      onChange={(e) => handleCountInputChange(e.target.value)}
                      onBlur={handleCountInputBlur}
                      className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-right text-xs text-slate-100 tabular-nums placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <span>戦</span>
                  </label>

                  {skipMatches > 0 && (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-200 tabular-nums">
                      最新から {skipMatches} 戦前まで
                      {onResetSkipMatches && (
                        <button
                          type="button"
                          onClick={onResetSkipMatches}
                          className="font-medium text-amber-300 underline-offset-2 hover:underline"
                        >
                          最新に戻す
                        </button>
                      )}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* モードフィルタ */}
        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-slate-400">
            <Filter className="h-3.5 w-3.5" />
            卓
          </span>

          <button
            type="button"
            disabled={!hasAnyAvailableMode}
            onClick={() => onChangeModes(allModeIds)}
            title={hasAnyAvailableMode ? '対局記録のある全卓を選択' : '対局記録なし'}
            className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition ${
              !hasAnyAvailableMode
                ? 'cursor-not-allowed bg-slate-950/40 text-slate-600 opacity-50'
                : isSameModeSet(effectiveSelectedModes, availableModeIds)
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            全卓
          </button>
          <button
            type="button"
            disabled={!hasAvailableEast}
            onClick={() => onChangeModes(eastModeIds)}
            title={hasAvailableEast ? '東風卓を選択' : '東風の対局記録なし'}
            className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition ${
              !hasAvailableEast
                ? 'cursor-not-allowed bg-slate-950/40 text-slate-600 opacity-50'
                : isSameModeSet(effectiveSelectedModes, availableEastModeIds)
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            東風
          </button>
          <button
            type="button"
            disabled={!hasAvailableSouth}
            onClick={() => onChangeModes(southModeIds)}
            title={hasAvailableSouth ? '半荘卓を選択' : '半荘の対局記録なし'}
            className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition ${
              !hasAvailableSouth
                ? 'cursor-not-allowed bg-slate-950/40 text-slate-600 opacity-50'
                : isSameModeSet(effectiveSelectedModes, availableSouthModeIds)
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            半荘
          </button>

          <span className="mx-1 h-4 w-px shrink-0 bg-slate-800" />

          {modeDefs.map((mode) => {
            const isAvailable = availableModeIds.includes(mode.id);
            const active = isAvailable && effectiveSelectedModes.includes(mode.id);
            return (
              <button
                key={mode.id}
                type="button"
                disabled={!isAvailable}
                onClick={() => toggleMode(mode.id)}
                title={isAvailable ? mode.label : `${mode.label}（対局記録なし）`}
                className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition ${
                  !isAvailable
                    ? 'cursor-not-allowed bg-slate-950/40 text-slate-600 opacity-50'
                    : active
                      ? 'bg-slate-700 text-slate-100 ring-1 ring-slate-600'
                      : 'bg-slate-900 text-slate-400 ring-1 ring-slate-800 hover:text-slate-200'
                }`}
              >
                {mode.shortLabel}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
