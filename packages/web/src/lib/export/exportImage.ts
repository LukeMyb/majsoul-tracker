import { domToBlob } from 'modern-screenshot';
import { prepareExportSnapshot } from './domSnapshot.js';
import { triggerBlobDownload } from './exportHtml.js';
import { buildExportFilename } from './filename.js';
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
): Promise<string> {
  const blob = await renderViewToPngBlob(sourceEl, metadata, options);
  const filename = buildExportFilename(metadata, options, 'png');
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function copyViewAsPngToClipboard(
  sourceEl: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error(
      'このブラウザ環境では画像のクリップボードコピーに対応していません。「PNG 画像を保存」をご利用ください。',
    );
  }

  const blob = await renderViewToPngBlob(sourceEl, metadata, options);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}
