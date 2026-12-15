import { domToBlob } from 'modern-screenshot';
import type { ExportSaveResponse } from '@majsoul-tracker/shared';
import { prepareExportSnapshot } from './domSnapshot.js';
import { buildExportFilename } from './filename.js';
import { saveExportToServer } from './saveExport.js';
import type { ExportMetadata, ExportOptions } from './types.js';

async function waitForImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    images.map(async (img) => {
      if (img.complete && img.naturalWidth > 0) return;
      try {
        await img.decode();
      } catch {
        // ignore decode errors and proceed
      }
    }),
  );
}

export async function renderViewToPngBlob(
  sourceEl: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): Promise<Blob> {
  const sourceWidth = Math.max(320, Math.round(sourceEl.getBoundingClientRect().width));
  const snapshotRoot = prepareExportSnapshot(sourceEl, metadata, options);

  const stage = document.createElement('div');
  stage.style.position = 'fixed';
  stage.style.left = '-100000px';
  stage.style.top = '0';
  stage.style.zIndex = '-1';
  stage.style.pointerEvents = 'none';
  stage.style.width = `${sourceWidth + 48}px`;
  stage.style.padding = '24px';
  stage.style.backgroundColor = '#0d1117';
  stage.style.boxSizing = 'border-box';
  stage.appendChild(snapshotRoot);

  document.body.appendChild(stage);

  try {
    await waitForImages(stage);
    // 1フレーム待機してレイアウトを確定させる
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });

    const blob = await domToBlob(stage, {
      scale: 2,
      backgroundColor: '#0d1117',
      type: 'image/png',
    });

    if (!blob) {
      throw new Error('PNG 画像の生成に失敗しました');
    }
    return blob;
  } finally {
    stage.remove();
  }
}

export async function exportViewAsPng(
  sourceEl: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): Promise<ExportSaveResponse> {
  const blob = await renderViewToPngBlob(sourceEl, metadata, options);
  const filename = buildExportFilename(metadata, options, 'png');
  return saveExportToServer(blob, filename, metadata.exportedAt, 'image/png');
}

async function copyPngViaServerFallback(blob: Blob): Promise<void> {
  const res = await fetch('/api/clipboard/image', {
    method: 'POST',
    headers: { 'content-type': 'image/png' },
    body: blob,
  });
  if (!res.ok) {
    let errorMsg = `HTTP ${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) errorMsg = body.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(errorMsg);
  }
}

export async function copyViewAsPngToClipboard(
  sourceEl: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): Promise<void> {
  const blobPromise = renderViewToPngBlob(sourceEl, metadata, options);

  const canUseBrowserClipboard =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.clipboard) &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined';

  if (canUseBrowserClipboard) {
    try {
      // Promise を直接渡すことで Brave / Chrome / Safari のユーザージェスチャー期限切れを回避
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      return;
    } catch {
      // 権限拒否や非対応時はローカルサーバー経由にフォールバック
    }
  }

  const blob = await blobPromise;
  try {
    await copyPngViaServerFallback(blob);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    const isInsecureHttp =
      typeof window !== 'undefined' &&
      window.location.protocol === 'http:' &&
      !window.isSecureContext;
    if (isInsecureHttp) {
      throw new Error(
        `HTTP (${window.location.host}) 経由のためブラウザのクリップボードAPIが制限されており、サーバー経由コピーも失敗しました (${detail})。サーバーを再起動するか、http://localhost:${window.location.port || '3812'} で開いてお試しください。`,
      );
    }
    throw new Error(`クリップボードへのコピーに失敗しました: ${detail}`);
  }
}
