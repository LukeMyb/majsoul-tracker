import { domToBlob } from 'modern-screenshot';
import type { ExportSaveResponse } from '@majsoul-tracker/shared';
import { prepareExportSnapshot } from './domSnapshot.js';
import { collectDocumentCss } from './exportHtml.js';
import { buildExportFilename } from './filename.js';
import { saveExportToServer } from './saveExport.js';
import type { ExportMetadata, ExportOptions } from './types.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const EXPORT_PADDING_PX = 24;
const EXPORT_BG_COLOR = '#0d1117';
const EXPORT_SCALE = 2;
const MAX_CANVAS_SIDE_PX = 16384;
const VALID_XML_ATTR_REGEX = /^[\w-:]+$/;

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

function inlineExternalImages(root: HTMLElement): void {
  for (const img of Array.from(root.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? '';
    if (!src || src.startsWith('data:')) continue;
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) continue;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.drawImage(img, 0, 0);
      img.src = canvas.toDataURL('image/png');
    } catch {
      // ignore tainted images
    }
  }
}

function stripInvalidXmlAttributes(root: Element): void {
  const elements = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of elements) {
    for (const name of el.getAttributeNames()) {
      if (!VALID_XML_ATTR_REGEX.test(name)) {
        el.removeAttribute(name);
      }
    }
  }
}

function stripXmlControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      continue;
    }
    out += input[i];
  }
  return out;
}

function loadSvgImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'sync';
    img.onload = () => {
      void img
        .decode()
        .catch(() => {
          // decode() may reject on some SVG data URLs even after onload succeeded
        })
        .finally(() => {
          resolve(img);
        });
    };
    img.onerror = () => {
      reject(new Error('SVG スナップショットの読み込みに失敗しました'));
    };
    img.src = dataUrl;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('PNG 画像の生成に失敗しました'));
      }
    }, 'image/png');
  });
}

/**
 * ドキュメントの実 CSS をそのまま埋め込んだ SVG <foreignObject> で PNG を描画する。
 * computedStyle の width / height を全要素へ固定しないため、SVG 内フォントメトリクス差による
 * バッジ・タグ・ラベルの意図しない折り返しや行重なりを防げる。
 */
async function renderSnapshotViaSvgForeignObject(
  snapshotRoot: HTMLElement,
  width: number,
  height: number,
): Promise<Blob> {
  const css = collectDocumentCss();
  const rootComputed = window.getComputedStyle(document.documentElement);
  const bodyComputed = window.getComputedStyle(document.body);
  const rootFontSize = rootComputed.fontSize || '16px';
  const rootLineHeight = rootComputed.lineHeight || '1.5';
  const bodyFontFamily =
    bodyComputed.fontFamily ||
    "'Inter', 'Noto Sans JP', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('xmlns', SVG_NS);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('lang', 'ja');
  svg.setAttribute('xml:lang', 'ja');
  svg.setAttribute(
    'style',
    `font-size: ${rootFontSize}; color-scheme: dark; background-color: ${EXPORT_BG_COLOR};`,
  );

  const styleEl = document.createElementNS(SVG_NS, 'style');
  styleEl.textContent = `${css}\nhtml, body { margin: 0; padding: 0; background-color: ${EXPORT_BG_COLOR}; color: #e6edf3; }\n`;
  svg.appendChild(styleEl);

  const foreignObject = document.createElementNS(SVG_NS, 'foreignObject');
  foreignObject.setAttribute('x', '0');
  foreignObject.setAttribute('y', '0');
  foreignObject.setAttribute('width', String(width));
  foreignObject.setAttribute('height', String(height));

  const bodyWrapper = document.createElementNS(XHTML_NS, 'body');
  bodyWrapper.setAttribute('xmlns', XHTML_NS);
  bodyWrapper.setAttribute('lang', 'ja');
  bodyWrapper.setAttribute(
    'class',
    document.body.className || 'bg-[#0d1117] text-slate-100 antialiased',
  );
  bodyWrapper.setAttribute(
    'style',
    [
      'margin: 0',
      'padding: 0',
      `width: ${width}px`,
      `min-height: ${height}px`,
      'box-sizing: border-box',
      `background-color: ${EXPORT_BG_COLOR}`,
      'color: #e6edf3',
      'color-scheme: dark',
      `font-family: ${bodyFontFamily}`,
      `line-height: ${rootLineHeight}`,
    ].join('; '),
  );

  const shell = document.createElementNS(XHTML_NS, 'div');
  shell.setAttribute(
    'style',
    `padding: ${EXPORT_PADDING_PX}px; width: ${width}px; box-sizing: border-box; background-color: ${EXPORT_BG_COLOR};`,
  );

  const clonedSnapshot = snapshotRoot.cloneNode(true) as HTMLElement;
  stripInvalidXmlAttributes(clonedSnapshot);
  shell.appendChild(clonedSnapshot);
  bodyWrapper.appendChild(shell);
  foreignObject.appendChild(bodyWrapper);
  svg.appendChild(foreignObject);

  const serialized = stripXmlControlChars(new XMLSerializer().serializeToString(svg));
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  const img = await loadSvgImage(svgDataUrl);

  const maxSide = Math.max(width, height);
  const effectiveScale =
    maxSide * EXPORT_SCALE > MAX_CANVAS_SIDE_PX ? MAX_CANVAS_SIDE_PX / maxSide : EXPORT_SCALE;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width * effectiveScale));
  canvas.height = Math.max(1, Math.floor(height * effectiveScale));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D コンテキストの取得に失敗しました');
  }
  ctx.fillStyle = EXPORT_BG_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  return canvasToPngBlob(canvas);
}

export async function renderViewToPngBlob(
  sourceEl: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): Promise<Blob> {
  const sourceWidth = Math.max(320, Math.round(sourceEl.getBoundingClientRect().width));
  const snapshotRoot = prepareExportSnapshot(sourceEl, metadata, options);

  const stage = document.createElement('div');
  stage.lang = 'ja';
  stage.style.position = 'fixed';
  stage.style.left = '-100000px';
  stage.style.top = '0';
  stage.style.zIndex = '-1';
  stage.style.pointerEvents = 'none';
  stage.style.width = `${sourceWidth + EXPORT_PADDING_PX * 2}px`;
  stage.style.padding = `${EXPORT_PADDING_PX}px`;
  stage.style.backgroundColor = EXPORT_BG_COLOR;
  stage.style.boxSizing = 'border-box';
  stage.appendChild(snapshotRoot);

  document.body.appendChild(stage);

  try {
    await waitForImages(stage);
    inlineExternalImages(stage);
    // 1フレーム待機してレイアウトを確定させる
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });

    const rect = stage.getBoundingClientRect();
    const width = Math.max(1, Math.ceil(rect.width));
    const height = Math.max(1, Math.ceil(rect.height));

    try {
      return await renderSnapshotViaSvgForeignObject(snapshotRoot, width, height);
    } catch {
      const blob = await domToBlob(stage, {
        scale: EXPORT_SCALE,
        backgroundColor: EXPORT_BG_COLOR,
        type: 'image/png',
        onCreateForeignObjectSvg: (svg) => {
          svg.setAttribute('lang', 'ja');
          svg.setAttribute('xml:lang', 'ja');
        },
      });
      if (!blob) {
        throw new Error('PNG 画像の生成に失敗しました');
      }
      return blob;
    }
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
