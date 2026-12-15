import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  EyeOff,
  FileCode2,
  ImageDown,
  Loader2,
  TableProperties,
  X,
} from 'lucide-react';
import { GAME_TYPE_META, todayJst } from '@majsoul-tracker/shared';
import {
  copyViewAsPngToClipboard,
  EXPORT_TAB_LABELS,
  exportViewAsHtml,
  exportViewAsPng,
} from '../lib/export/index.js';
import type { ExportAction, ExportMetadata } from '../lib/export/index.js';
import { parseBoolean, usePersistedState } from '../lib/storage.js';

interface ExportModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly getExportTarget: () => HTMLElement | null;
  readonly metadataBase: Omit<ExportMetadata, 'exportedAt'>;
}

export function ExportModal({
  open,
  onClose,
  getExportTarget,
  metadataBase,
}: ExportModalProps) {
  const [anonymous, setAnonymous] = usePersistedState<boolean>(
    'export.anonymous',
    false,
    parseBoolean,
  );
  const [includeMatchHistory, setIncludeMatchHistory] = usePersistedState<boolean>(
    'export.includeMatchHistory',
    false,
    parseBoolean,
  );
  const [busyAction, setBusyAction] = useState<ExportAction | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly kind: 'success' | 'error';
    readonly message: string;
  } | null>(null);

  const handleClose = () => {
    if (busyAction !== null) return;
    setFeedback(null);
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busyAction === null) {
        setFeedback(null);
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busyAction, onClose]);

  if (!open) return null;

  const isDashboard = metadataBase.tab === 'dashboard';
  const playerPreview = anonymous
    ? '匿名プレイヤー'
    : metadataBase.playerName
      ? metadataBase.playerId !== null
        ? `${metadataBase.playerName} (ID: ${metadataBase.playerId})`
        : metadataBase.playerName
      : metadataBase.playerId !== null
        ? `ID: ${metadataBase.playerId}`
        : '—';

  const handleExport = async (action: ExportAction) => {
    const target = getExportTarget();
    if (!target) {
      setFeedback({
        kind: 'error',
        message: 'エクスポート対象の表示領域が見つかりませんでした。',
      });
      return;
    }

    setBusyAction(action);
    setFeedback(null);

    const metadata: ExportMetadata = {
      ...metadataBase,
      exportedAt: new Date(),
    };
    const options = {
      anonymous,
      includeMatchHistory: isDashboard ? includeMatchHistory : false,
    };

    try {
      if (action === 'png') {
        const saved = await exportViewAsPng(target, metadata, options);
        setFeedback({ kind: 'success', message: `PNG 画像を保存しました: ${saved.relativePath}` });
      } else if (action === 'clipboard') {
        await copyViewAsPngToClipboard(target, metadata, options);
        setFeedback({
          kind: 'success',
          message: 'PNG 画像をクリップボードにコピーしました。',
        });
      } else {
        const saved = await exportViewAsHtml(target, metadata, options);
        setFeedback({
          kind: 'success',
          message: `単一 HTML ファイルを保存しました: ${saved.relativePath}`,
        });
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/65 px-4 backdrop-blur-xs"
      style={{
        paddingTop: 'max(calc(1rem + env(safe-area-inset-top, 0px)), calc(50vh - 14rem))',
        paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        className="w-full max-w-lg rounded-xl border border-slate-800 bg-[#0d1117] shadow-2xl"
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-sky-400" />
            <h2 id="export-modal-title" className="text-sm font-semibold text-slate-100">
              戦績をエクスポート
            </h2>
          </div>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleClose}
            aria-label="閉じる"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 本体 */}
        <div className="space-y-4 px-5 py-4">
          {/* 対象サマリー */}
          <div className="rounded-lg border border-slate-800 bg-[#161b22] p-3.5 text-xs">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span
                className={
                  metadataBase.gameType === 'pl3'
                    ? 'rounded bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300 ring-1 ring-amber-500/40'
                    : 'rounded bg-sky-500/20 px-2 py-0.5 font-semibold text-sky-300 ring-1 ring-sky-500/40'
                }
              >
                {GAME_TYPE_META[metadataBase.gameType].label}
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-medium text-slate-200">
                {EXPORT_TAB_LABELS[metadataBase.tab]}
              </span>
              {anonymous && (
                <span className="rounded bg-violet-500/20 px-2 py-0.5 text-[11px] font-medium text-violet-200 ring-1 ring-violet-500/40">
                  匿名モード
                </span>
              )}
            </div>
            <dl className="space-y-1 text-[11px]">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">プレイヤー</dt>
                <dd className="truncate font-medium text-slate-200 tabular-nums">
                  {playerPreview}
                </dd>
              </div>
              {metadataBase.rangeLabel && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">対象範囲</dt>
                  <dd className="truncate font-medium text-slate-200 tabular-nums">
                    {metadataBase.rangeLabel}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">対象卓</dt>
                <dd className="truncate font-medium text-slate-200">{metadataBase.modesLabel}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-400">保存先</dt>
                <dd className="truncate font-mono text-[10px] text-slate-300">
                  {`data/downloads/${todayJst()}/`}
                </dd>
              </div>
            </dl>
          </div>

          {/* オプション */}
          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 transition hover:border-slate-700">
              <div className="flex items-start gap-2.5">
                <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
                <div>
                  <div className="text-xs font-medium text-slate-100">匿名モード</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    プレイヤー名・ID・牌譜リンクを隠し、ファイル名にも含めません
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={anonymous}
                disabled={busyAction !== null}
                onChange={(e) => setAnonymous(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 accent-violet-500"
              />
            </label>

            {isDashboard && (
              <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 transition hover:border-slate-700">
                <div className="flex items-start gap-2.5">
                  <TableProperties className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <div>
                    <div className="text-xs font-medium text-slate-100">
                      対局履歴テーブルを含める
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      オフにすると縦長になりすぎず、サマリーとグラフを見やすく出力できます
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={includeMatchHistory}
                  disabled={busyAction !== null}
                  onChange={(e) => setIncludeMatchHistory(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 accent-emerald-500"
                />
              </label>
            )}
          </div>

          {/* アクションボタン */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleExport('png')}
              className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-3 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === 'png' ? (
                <Loader2 className="h-4 w-4 animate-spin text-sky-300" />
              ) : (
                <ImageDown className="h-4 w-4 text-sky-300" />
              )}
              <span>PNG 画像を保存</span>
              <span className="text-[10px] font-normal text-sky-200/75">高解像度 2x</span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleExport('clipboard')}
              className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-3 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === 'clipboard' ? (
                <Loader2 className="h-4 w-4 animate-spin text-emerald-300" />
              ) : (
                <Copy className="h-4 w-4 text-emerald-300" />
              )}
              <span>画像をコピー</span>
              <span className="text-[10px] font-normal text-emerald-200/75">
                クリップボード
              </span>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleExport('html')}
              className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-3 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === 'html' ? (
                <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
              ) : (
                <FileCode2 className="h-4 w-4 text-amber-300" />
              )}
              <span>HTML を保存</span>
              <span className="text-[10px] font-normal text-amber-200/75">単一ファイル完結</span>
            </button>
          </div>

          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                feedback.kind === 'success'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.kind === 'success' && (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              )}
              <span className="break-all">{feedback.message}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
