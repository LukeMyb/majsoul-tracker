import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  Download,
  FolderOpen,
  Pencil,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  CollectorJobSnapshot,
  GameType,
  PlayerSummary,
} from '@majsoul-tracker/shared';
import {
  createPlayer,
  deletePlayer,
  startPlayerBackfill,
  updatePlayer,
} from '../lib/api.js';
import { formatIsoToJst } from '../lib/format.js';

type BackfillPreset = '30d' | '90d' | 'from' | 'all' | 'none';

interface PlayerManagerModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly players: readonly PlayerSummary[];
  readonly activePlayerId: number | null;
  readonly enabledGameTypes: readonly GameType[];
  readonly activeJob: CollectorJobSnapshot | null;
  readonly onSelectPlayer: (playerId: number) => void;
  readonly onPlayersChanged: () => Promise<void>;
  readonly onJobStarted: (snapshot: CollectorJobSnapshot) => void;
  readonly onCancelJob: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PlayerManagerModal({
  open,
  onClose,
  players,
  activePlayerId,
  enabledGameTypes,
  activeJob,
  onSelectPlayer,
  onPlayersChanged,
  onJobStarted,
  onCancelJob,
}: PlayerManagerModalProps) {
  // 追加フォーム
  const [newPlayerId, setNewPlayerId] = useState('');
  const [newName, setNewName] = useState('');
  const [newMemo, setNewMemo] = useState('');
  const [preset, setPreset] = useState<BackfillPreset>('30d');
  const [fromDate, setFromDate] = useState('');
  const [selectedGameTypes, setSelectedGameTypes] = useState<readonly GameType[]>(
    () => (enabledGameTypes.length > 0 ? enabledGameTypes : ['pl3', 'pl4']),
  );

  // 編集フォーム
  const [editingPlayerId, setEditingPlayerId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editMemo, setEditMemo] = useState('');

  // 既存プレイヤーへの追加バックフィル展開
  const [backfillTargetId, setBackfillTargetId] = useState<number | null>(null);
  const [rePreset, setRePreset] = useState<Exclude<BackfillPreset, 'none'>>('90d');
  const [reFromDate, setReFromDate] = useState('');

  // 削除確認
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const isJobRunning = activeJob !== null;

  const toggleGameType = (gt: GameType) => {
    setSelectedGameTypes((prev) => {
      if (prev.includes(gt)) {
        return prev.length > 1 ? prev.filter((x) => x !== gt) : prev;
      }
      return [...prev, gt];
    });
  };

  const buildBackfillPayload = (
    selectedPreset: Exclude<BackfillPreset, 'none'>,
    customFrom: string,
    gameTypes: readonly GameType[],
  ): { from?: string; recentDays?: number; gameTypes: readonly GameType[] } | null => {
    if (selectedPreset === '30d') {
      return { recentDays: 30, gameTypes };
    }
    if (selectedPreset === '90d') {
      return { recentDays: 90, gameTypes };
    }
    if (selectedPreset === 'from') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(customFrom.trim())) {
        setError('開始日を YYYY-MM-DD 形式で指定してください');
        return null;
      }
      return { from: customFrom.trim(), gameTypes };
    }
    return { gameTypes };
  };

  const handleAddPlayer = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedId = newPlayerId.trim();
    if (!/^\d+$/.test(trimmedId)) {
      setError('プレイヤーIDは正の整数で入力してください');
      return;
    }
    const parsedId = Number(trimmedId);
    if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
      setError('プレイヤーIDは正の整数で入力してください');
      return;
    }

    let backfillPayload: { from?: string; recentDays?: number; gameTypes: readonly GameType[] } | null =
      null;
    if (preset !== 'none') {
      if (isJobRunning) {
        setError('現在別の取得・同期ジョブが実行中です。「追加のみ」を選ぶか完了後にお試しください。');
        return;
      }
      backfillPayload = buildBackfillPayload(preset, fromDate, selectedGameTypes);
      if (!backfillPayload) return;
    }

    setSubmitting(true);
    try {
      await createPlayer({
        playerId: parsedId,
        name: newName.trim() || undefined,
        memo: newMemo.trim() || undefined,
      });
      await onPlayersChanged();

      if (backfillPayload) {
        const snapshot = await startPlayerBackfill(parsedId, backfillPayload);
        onJobStarted(snapshot);
      }

      setNewPlayerId('');
      setNewName('');
      setNewMemo('');
      onSelectPlayer(parsedId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (p: PlayerSummary) => {
    setEditingPlayerId(p.playerId);
    setEditName(p.name);
    setEditMemo(p.memo);
    setBackfillTargetId(null);
    setConfirmDeleteId(null);
    setError(null);
  };

  const handleSaveEdit = async (playerId: number) => {
    setSubmitting(true);
    setError(null);
    try {
      await updatePlayer(playerId, { name: editName.trim(), memo: editMemo.trim() });
      setEditingPlayerId(null);
      await onPlayersChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunBackfillForExisting = async (playerId: number) => {
    setError(null);
    if (isJobRunning) {
      setError('現在別の取得・同期ジョブが実行中です。完了または中断後にお試しください。');
      return;
    }
    const payload = buildBackfillPayload(
      rePreset,
      reFromDate,
      enabledGameTypes.length > 0 ? enabledGameTypes : ['pl3', 'pl4'],
    );
    if (!payload) return;

    setSubmitting(true);
    try {
      const snapshot = await startPlayerBackfill(playerId, payload);
      onJobStarted(snapshot);
      setBackfillTargetId(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (playerId: number) => {
    setSubmitting(true);
    setError(null);
    try {
      await deletePlayer(playerId);
      setConfirmDeleteId(null);
      await onPlayersChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const progress = activeJob?.progress ?? null;
  const progressPct =
    progress && progress.totalDays > 0
      ? Math.min(100, Math.round((progress.processedDays / progress.totalDays) * 100))
      : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs">
      <div
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-[#0d1117] shadow-2xl"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              プレイヤー管理（個別DB分離）
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 本体 */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* 実行中ジョブ */}
          {activeJob && (
            <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-sky-200">
                  データ取得中: ID {activeJob.playerId}
                  {activeJob.cancelRequested && '（中断処理中...）'}
                </div>
                <button
                  type="button"
                  disabled={activeJob.cancelRequested}
                  onClick={() => void onCancelJob()}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                >
                  <Square className="h-3 w-3" />
                  中断
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-300">
                {progress?.message ?? 'APIへ接続中...'}
              </p>
              {progressPct !== null && (
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-sky-400 transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* 他プレイヤー追加フォーム */}
          <form
            onSubmit={handleAddPlayer}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <UserPlus className="h-3.5 w-3.5 text-emerald-400" />
              他プレイヤーを追加
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="space-y-1 text-[11px] text-slate-400">
                <span>牌譜屋 プレイヤーID *</span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="例: 67415402"
                  value={newPlayerId}
                  onChange={(e) => setNewPlayerId(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-500"
                />
              </label>

              <label className="space-y-1 text-[11px] text-slate-400">
                <span>表示名（空欄で自動取得）</span>
                <input
                  type="text"
                  placeholder="未入力なら対局データから自動補完"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-500"
                />
              </label>
            </div>

            <label className="block space-y-1 text-[11px] text-slate-400">
              <span>メモ（任意）</span>
              <input
                type="text"
                placeholder="例: 玉の間フレンド / 魂天ランカー"
                value={newMemo}
                onChange={(e) => setNewMemo(e.target.value)}
                className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-500"
              />
            </label>

            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-400">初回データ取得範囲</div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['30d', '直近30日'],
                    ['90d', '直近90日'],
                    ['from', '開始日指定'],
                    ['all', '全期間'],
                    ['none', '追加のみ'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPreset(key)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      preset === key
                        ? 'bg-violet-500/25 text-violet-200 ring-1 ring-violet-500/50'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {preset === 'from' && (
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="mt-1.5 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-violet-500"
                />
              )}

              {preset !== 'none' && (
                <div className="flex items-center gap-3 pt-1 text-[11px] text-slate-300">
                  <span className="text-slate-400">対象ルール:</span>
                  {(['pl3', 'pl4'] as const).map((gt) => (
                    <label key={gt} className="inline-flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={selectedGameTypes.includes(gt)}
                        onChange={() => toggleGameType(gt)}
                        className="accent-violet-500"
                      />
                      <span>{gt === 'pl3' ? '三麻' : '四麻'}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {preset === 'none' ? 'プレイヤーを追加' : '追加してデータ取得を開始'}
            </button>
          </form>

          {/* 登録済みプレイヤー一覧 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">
                登録済みプレイヤー ({players.length})
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <FolderOpen className="h-3 w-3" />
                data/players/&lt;ID&gt;/
              </span>
            </div>

            <div className="space-y-2">
              {players.map((p) => {
                const isActive = activePlayerId === p.playerId;
                const isEditing = editingPlayerId === p.playerId;
                const isBackfillOpen = backfillTargetId === p.playerId;
                const isConfirmDelete = confirmDeleteId === p.playerId;

                return (
                  <div
                    key={p.playerId}
                    className={`rounded-xl border p-3.5 text-xs transition ${
                      isActive
                        ? 'border-violet-500/50 bg-violet-500/10'
                        : 'border-slate-800 bg-slate-900/50'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="font-semibold text-slate-200">
                          ID: {p.playerId} の情報を編集
                        </div>
                        <input
                          type="text"
                          placeholder="表示名"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-500"
                        />
                        <input
                          type="text"
                          placeholder="メモ"
                          value={editMemo}
                          onChange={(e) => setEditMemo(e.target.value)}
                          className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-violet-500"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingPlayerId(null)}
                            className="rounded px-2.5 py-1 text-slate-400 hover:bg-slate-800"
                          >
                            キャンセル
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleSaveEdit(p.playerId)}
                            className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            保存
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5">
                              {p.isSelf && (
                                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  自分
                                </span>
                              )}
                              <span className="font-semibold text-slate-100">
                                {p.name || '(名前未設定)'}
                              </span>
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                ({p.playerId})
                              </span>
                            </div>
                            {p.memo && (
                              <p className="mt-0.5 text-[11px] text-slate-400">{p.memo}</p>
                            )}
                            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-400 tabular-nums">
                              <span>三麻: {p.dateRanges.pl3.matchCount}戦</span>
                              <span>四麻: {p.dateRanges.pl4.matchCount}戦</span>
                              <span>DB: {formatBytes(p.dbSizeBytes)}</span>
                              {p.latestSyncAt && (
                                <span>最終同期: {formatIsoToJst(p.latestSyncAt)}</span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1">
                            {!isActive && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectPlayer(p.playerId);
                                  onClose();
                                }}
                                className="rounded-md bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                              >
                                表示
                              </button>
                            )}
                            {!p.isSelf && (
                              <button
                                type="button"
                                title="過去データを追加取得"
                                onClick={() => {
                                  setBackfillTargetId(isBackfillOpen ? null : p.playerId);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              title="名前・メモを編集"
                              onClick={() => startEdit(p)}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            {!p.isSelf && (
                              <button
                                type="button"
                                title="DBを削除"
                                onClick={() => {
                                  setConfirmDeleteId(isConfirmDelete ? null : p.playerId);
                                  setBackfillTargetId(null);
                                }}
                                className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {isBackfillOpen && (
                          <div className="mt-3 space-y-2 border-t border-slate-800 pt-2.5">
                            <div className="text-[11px] text-slate-300">
                              過去データを追加取得（取得済み日は自動スキップ）
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(
                                [
                                  ['30d', '直近30日'],
                                  ['90d', '直近90日'],
                                  ['from', '開始日指定'],
                                  ['all', '全期間'],
                                ] as const
                              ).map(([key, label]) => (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => setRePreset(key)}
                                  className={`rounded px-2 py-0.5 text-[11px] ${
                                    rePreset === key
                                      ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-500/40'
                                      : 'bg-slate-800 text-slate-400'
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                              {rePreset === 'from' && (
                                <input
                                  type="date"
                                  value={reFromDate}
                                  onChange={(e) => setReFromDate(e.target.value)}
                                  className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-100"
                                />
                              )}
                              <button
                                type="button"
                                disabled={submitting || isJobRunning}
                                onClick={() => void handleRunBackfillForExisting(p.playerId)}
                                className="ml-auto rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-50"
                              >
                                取得開始
                              </button>
                            </div>
                          </div>
                        )}

                        {isConfirmDelete && (
                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-rose-500/30 pt-2.5 text-[11px]">
                            <span className="text-rose-200">
                              フォルダ（data/players/{p.playerId}）ごと完全削除しますか？
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded px-2 py-1 text-slate-400 hover:bg-slate-800"
                              >
                                やめる
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleDelete(p.playerId)}
                                className="rounded bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                              >
                                削除する
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <p className="text-[11px] text-slate-500">
              ※ 他プレイヤーのデータは <code>data/players/&lt;ID&gt;/</code> に個別保存されています。エクスプローラーからフォルダを直接削除することもできます（判別用の一覧は <code>INDEX.txt</code> に自動出力されます）。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
