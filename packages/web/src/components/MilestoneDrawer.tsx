import { useState } from 'react';
import type { FormEvent } from 'react';
import { Flag, Pencil, Plus, Trash2, X } from 'lucide-react';
import { todayJst } from '@majsoul-tracker/shared';
import type { GameType, Milestone, MilestoneGameType } from '@majsoul-tracker/shared';
import { createMilestone, deleteMilestone, updateMilestone } from '../lib/api.js';

interface MilestoneDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly playerId: number | null;
  readonly currentGameType: GameType;
  readonly milestones: readonly Milestone[];
  readonly onChanged: () => void;
}

const GAME_TYPE_LABELS: Record<MilestoneGameType, string> = {
  pl3: '三麻',
  pl4: '四麻',
  all: '共通',
};

export function MilestoneDrawer({
  open,
  onClose,
  playerId,
  currentGameType,
  milestones,
  onChanged,
}: MilestoneDrawerProps) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const [gameType, setGameType] = useState<MilestoneGameType>(currentGameType);
  const [dateJst, setDateJst] = useState<string>(todayJst());
  const [title, setTitle] = useState('');
  const [memo, setMemo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const resetForm = () => {
    setEditingId(null);
    setGameType(currentGameType);
    setDateJst(todayJst());
    setTitle('');
    setMemo('');
    setError(null);
  };

  const startEdit = (m: Milestone) => {
    setEditingId(m.id);
    setGameType(m.gameType);
    setDateJst(m.dateJst);
    setTitle(m.title);
    setMemo(m.memo);
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('タイトルを入力してください');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (editingId !== null) {
        await updateMilestone(
          editingId,
          {
            gameType,
            dateJst,
            title: title.trim(),
            memo: memo.trim(),
          },
          playerId,
        );
      } else {
        await createMilestone(
          {
            gameType,
            dateJst,
            title: title.trim(),
            memo: memo.trim(),
          },
          playerId,
        );
      }
      resetForm();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    setSubmitting(true);
    setError(null);
    try {
      await deleteMilestone(id, playerId);
      if (editingId === id) {
        resetForm();
      }
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-[#0d1117] shadow-2xl"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              マイルストーン管理（打ち方変更メモ）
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

        {/* フォーム */}
        <form onSubmit={handleSubmit} className="space-y-3 border-b border-slate-800 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-300">
              {editingId !== null ? 'マイルストーンを編集' : '新規マイルストーン登録'}
            </span>
            {editingId !== null && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-slate-400 hover:text-slate-200"
              >
                キャンセル
              </button>
            )}
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[11px] text-slate-400">ルール区分</span>
              <select
                value={gameType}
                onChange={(e) => setGameType(e.target.value as MilestoneGameType)}
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              >
                <option value="pl3">三麻</option>
                <option value="pl4">四麻</option>
                <option value="all">共通（両方）</option>
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] text-slate-400">日付 (JST)</span>
              <input
                type="date"
                required
                value={dateJst}
                onChange={(e) => setDateJst(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 tabular-nums focus:border-amber-500 focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-[11px] text-slate-400">タイトル</span>
            <input
              type="text"
              required
              placeholder="例：押し引き基準を見直し / 副露判断を変更"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-amber-500 focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-[11px] text-slate-400">詳細メモ（任意）</span>
            <textarea
              rows={2}
              placeholder="具体的な変更内容や検証したい指標..."
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-amber-500 focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {editingId !== null ? '変更を保存' : 'マイルストーンを追加'}
          </button>
        </form>

        {/* 一覧 */}
        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          <div className="text-xs font-medium text-slate-400">
            登録済み一覧（{milestones.length} 件）
          </div>
          {milestones.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
              まだマイルストーンがありません。上のフォームから「打ち方を変えた日」を登録すると、グラフに縦線が表示されます。
            </div>
          ) : (
            milestones.map((m) => (
              <div
                key={m.id}
                className="rounded-lg border border-slate-800 bg-[#161b22] p-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {m.dateJst}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {GAME_TYPE_LABELS[m.gameType]}
                      </span>
                    </div>
                    <div className="mt-1 font-semibold text-slate-100">{m.title}</div>
                    {m.memo && <p className="mt-1 whitespace-pre-wrap text-slate-400">{m.memo}</p>}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => startEdit(m)}
                      title="編集"
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleDelete(m.id)}
                      title="削除"
                      className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
