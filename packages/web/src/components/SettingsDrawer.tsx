import { useEffect } from 'react';
import { RotateCcw, Settings, SlidersHorizontal, X } from 'lucide-react';
import { DEFAULT_FILTER_SCOPE_SETTINGS } from '../lib/filterScope.js';
import type { FilterScopeSettings } from '../lib/filterScope.js';

interface SettingsDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly filterScope: FilterScopeSettings;
  readonly onChangeFilterScope: (next: FilterScopeSettings) => void;
  readonly onResetFilterScope: () => void;
}

interface ScopeOptionItem {
  readonly key: keyof FilterScopeSettings;
  readonly label: string;
  readonly description: string;
}

const SCOPE_OPTIONS: readonly ScopeOptionItem[] = [
  {
    key: 'separateByTab',
    label: 'タブごとに分離',
    description: 'ダッシュボード / 期間比較 / 稼働 / 運・実力 の間で範囲指定や卓フィルタを別々に保存します',
  },
  {
    key: 'separateByGameType',
    label: '三麻 / 四麻ごとに分離',
    description: '三麻と四麻の間で範囲指定・卓フィルタ・各タブの表示トグルを別々に保存します',
  },
  {
    key: 'separateByModes',
    label: '卓ごとに分離',
    description: '選択中の卓（全卓・玉南など）ごとに範囲指定や各タブの表示トグルを別々に保存します',
  },
  {
    key: 'separateByPlayer',
    label: 'プレイヤーごとに分離',
    description: 'プレイヤー切替時に範囲指定・卓フィルタ・各タブの表示トグルをプレイヤー別に保存します',
  },
];

export function SettingsDrawer({
  open,
  onClose,
  filterScope,
  onChangeFilterScope,
  onResetFilterScope,
}: SettingsDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const isDefault =
    filterScope.separateByTab === DEFAULT_FILTER_SCOPE_SETTINGS.separateByTab &&
    filterScope.separateByGameType === DEFAULT_FILTER_SCOPE_SETTINGS.separateByGameType &&
    filterScope.separateByModes === DEFAULT_FILTER_SCOPE_SETTINGS.separateByModes &&
    filterScope.separateByPlayer === DEFAULT_FILTER_SCOPE_SETTINGS.separateByPlayer;

  const handleToggle = (key: keyof FilterScopeSettings) => {
    onChangeFilterScope({
      ...filterScope,
      [key]: !filterScope[key],
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-drawer-title"
        className="flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-[#0d1117] shadow-2xl"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-slate-300" />
            <h2 id="settings-drawer-title" className="text-sm font-semibold text-slate-100">
              設定
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 本体 */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
                <span>フィルタ・表示トグルの保存単位</span>
              </div>
              <button
                type="button"
                disabled={isDefault}
                onClick={onResetFilterScope}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" />
                標準に戻す
              </button>
            </div>

            <p className="text-[11px] leading-relaxed text-slate-400">
              範囲指定（日付・試合数）、卓フィルタ、各タブの表示トグル（グラフ切替・MA・マイルストーン表示・粒度など）を軸ごとに別々に保存するか、跨いで同期するかを切り替えます。
            </p>

            <div className="space-y-2">
              {SCOPE_OPTIONS.map((opt) => {
                const checked = filterScope[opt.key];
                return (
                  <label
                    key={opt.key}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                      checked
                        ? 'border-emerald-500/35 bg-emerald-500/5 hover:border-emerald-500/50'
                        : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggle(opt.key)}
                      className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded accent-emerald-500"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100">{opt.label}</span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            checked
                              ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                              : 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35'
                          }`}
                        >
                          {checked ? '分離' : '同期'}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-400">
                        {opt.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
