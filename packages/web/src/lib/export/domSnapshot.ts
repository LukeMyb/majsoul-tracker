import * as echarts from 'echarts';
import appIconUrl from '../../assets/app-icon-64.png?inline';
import { GAME_TYPE_META } from '@majsoul-tracker/shared';
import { formatExportTimestampJst } from './filename.js';
import { EXPORT_TAB_LABELS } from './types.js';
import type { ExportMetadata, ExportOptions } from './types.js';

function createChartImage(dataUrl: string, widthPx: number, heightPx: number): HTMLImageElement {
  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = 'Chart';
  img.decoding = 'sync';
  img.style.display = 'block';
  img.style.width = widthPx > 0 ? `${widthPx}px` : '100%';
  img.style.height = heightPx > 0 ? `${heightPx}px` : '100%';
  img.style.maxWidth = '100%';
  img.style.objectFit = 'contain';
  return img;
}

function syncChartsAndCanvases(sourceRoot: HTMLElement, cloneRoot: HTMLElement): void {
  const sourceEls = [sourceRoot, ...Array.from(sourceRoot.querySelectorAll<HTMLElement>('*'))];
  const cloneEls = [cloneRoot, ...Array.from(cloneRoot.querySelectorAll<HTMLElement>('*'))];
  const count = Math.min(sourceEls.length, cloneEls.length);

  const handledCanvases = new Set<HTMLCanvasElement>();

  // 1. ECharts コンテナを検出し、高解像度 PNG (pixelRatio: 2) の <img> に差し替える
  for (let i = 0; i < count; i += 1) {
    const srcEl = sourceEls[i];
    const clnEl = cloneEls[i];
    if (!srcEl || !clnEl) continue;

    const instance = echarts.getInstanceByDom(srcEl);
    if (!instance) continue;

    try {
      const rect = srcEl.getBoundingClientRect();
      const dataUrl = instance.getDataURL({
        type: 'png',
        pixelRatio: 2,
        excludeComponents: ['toolbox'],
      });
      if (dataUrl) {
        for (const c of srcEl.querySelectorAll('canvas')) {
          handledCanvases.add(c);
        }
        clnEl.replaceChildren(createChartImage(dataUrl, rect.width, rect.height));
        clnEl.removeAttribute('_echarts_instance_');
      }
    } catch {
      // fallback to per-canvas conversion below
    }
  }

  // 2. ECharts 以外の残存 <canvas> をフォールバック変換
  const sourceCanvases = Array.from(sourceRoot.querySelectorAll('canvas'));
  const cloneCanvases = Array.from(cloneRoot.querySelectorAll('canvas'));
  const canvasCount = Math.min(sourceCanvases.length, cloneCanvases.length);

  for (let i = 0; i < canvasCount; i += 1) {
    const srcCanvas = sourceCanvases[i];
    const clnCanvas = cloneCanvases[i];
    if (!srcCanvas || !clnCanvas || handledCanvases.has(srcCanvas)) continue;

    try {
      const rect = srcCanvas.getBoundingClientRect();
      const dataUrl = srcCanvas.toDataURL('image/png');
      const img = createChartImage(dataUrl, rect.width, rect.height);
      clnCanvas.replaceWith(img);
    } catch {
      // ignore tainted canvas
    }
  }
}

function syncFormValues(sourceRoot: HTMLElement, cloneRoot: HTMLElement): void {
  const srcInputs = sourceRoot.querySelectorAll('input');
  const clnInputs = cloneRoot.querySelectorAll('input');
  for (let i = 0; i < Math.min(srcInputs.length, clnInputs.length); i += 1) {
    const src = srcInputs[i];
    const cln = clnInputs[i];
    if (!src || !cln) continue;
    if (src.type === 'checkbox' || src.type === 'radio') {
      cln.checked = src.checked;
      if (src.checked) {
        cln.setAttribute('checked', '');
      } else {
        cln.removeAttribute('checked');
      }
    } else {
      cln.value = src.value;
      cln.setAttribute('value', src.value);
    }
  }

  const srcSelects = sourceRoot.querySelectorAll('select');
  const clnSelects = cloneRoot.querySelectorAll('select');
  for (let i = 0; i < Math.min(srcSelects.length, clnSelects.length); i += 1) {
    const src = srcSelects[i];
    const cln = clnSelects[i];
    if (!src || !cln) continue;
    cln.value = src.value;
    for (let j = 0; j < cln.options.length; j += 1) {
      const opt = cln.options[j];
      if (!opt) continue;
      if (j === src.selectedIndex) {
        opt.setAttribute('selected', '');
      } else {
        opt.removeAttribute('selected');
      }
    }
  }

  const srcTextareas = sourceRoot.querySelectorAll('textarea');
  const clnTextareas = cloneRoot.querySelectorAll('textarea');
  for (let i = 0; i < Math.min(srcTextareas.length, clnTextareas.length); i += 1) {
    const src = srcTextareas[i];
    const cln = clnTextareas[i];
    if (!src || !cln) continue;
    cln.value = src.value;
    cln.textContent = src.value;
  }
}

function createMetaChip(label: string, value: string): HTMLDivElement {
  const chip = document.createElement('div');
  chip.className =
    'inline-flex max-w-full items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-xs';

  const labelSpan = document.createElement('span');
  labelSpan.className = 'shrink-0 whitespace-nowrap text-slate-400';
  labelSpan.textContent = label;

  const valueSpan = document.createElement('span');
  valueSpan.className = 'whitespace-nowrap font-medium text-slate-100 tabular-nums';
  valueSpan.textContent = value;

  chip.append(labelSpan, valueSpan);
  return chip;
}

export function buildExportMetaHeader(
  metadata: ExportMetadata,
  options: ExportOptions,
): HTMLElement {
  const header = document.createElement('section');
  header.className =
    'rounded-xl border border-slate-800 bg-[#161b22] px-4 py-3.5 text-slate-100';

  const topRow = document.createElement('div');
  topRow.className = 'flex flex-wrap items-center justify-between gap-2';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'flex flex-wrap items-center gap-2.5';

  const logo = document.createElement('img');
  logo.src = appIconUrl;
  logo.alt = 'majsoul-tracker';
  logo.className =
    'h-7 w-7 shrink-0 rounded-lg object-cover shadow-sm ring-1 ring-white/15';

  const brand = document.createElement('span');
  brand.className = 'shrink-0 whitespace-nowrap text-sm font-bold tracking-tight text-slate-100';
  brand.textContent = 'majsoul-tracker';

  const gameBadge = document.createElement('span');
  gameBadge.className =
    metadata.gameType === 'pl3'
      ? 'shrink-0 whitespace-nowrap rounded-md bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/40'
      : 'shrink-0 whitespace-nowrap rounded-md bg-sky-500/20 px-2 py-0.5 text-xs font-semibold text-sky-300 ring-1 ring-sky-500/40';
  gameBadge.textContent = GAME_TYPE_META[metadata.gameType].label;

  const tabBadge = document.createElement('span');
  tabBadge.className =
    'shrink-0 whitespace-nowrap rounded-md bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-200';
  tabBadge.textContent = EXPORT_TAB_LABELS[metadata.tab];

  titleGroup.append(logo, brand, gameBadge, tabBadge);

  if (options.anonymous) {
    const anonBadge = document.createElement('span');
    anonBadge.className =
      'shrink-0 whitespace-nowrap rounded-md bg-violet-500/20 px-2 py-0.5 text-[11px] font-medium text-violet-200 ring-1 ring-violet-500/40';
    anonBadge.textContent = '匿名モード';
    titleGroup.append(anonBadge);
  }

  const timestamp = document.createElement('div');
  timestamp.className = 'shrink-0 whitespace-nowrap text-[11px] text-slate-400 tabular-nums';
  timestamp.textContent = `出力日時: ${formatExportTimestampJst(metadata.exportedAt)}`;

  topRow.append(titleGroup, timestamp);

  const metaRow = document.createElement('div');
  metaRow.className = 'mt-2.5 flex flex-wrap items-center gap-2';

  const playerLabel = options.anonymous
    ? '匿名プレイヤー'
    : metadata.playerName
      ? metadata.playerId !== null
        ? `${metadata.playerName} (ID: ${metadata.playerId})`
        : metadata.playerName
      : metadata.playerId !== null
        ? `ID: ${metadata.playerId}`
        : '—';

  metaRow.append(createMetaChip('プレイヤー', playerLabel));
  if (metadata.rangeLabel) {
    metaRow.append(createMetaChip('対象範囲', metadata.rangeLabel));
  }
  if (metadata.modesLabel) {
    metaRow.append(createMetaChip('対象卓', metadata.modesLabel));
  }

  header.append(topRow, metaRow);
  return header;
}

export function prepareExportSnapshot(
  sourceEl: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): HTMLDivElement {
  const clonedContent = sourceEl.cloneNode(true) as HTMLElement;

  // 1. 元のDOMと1対1対応している間にチャートとフォーム値を同期
  syncChartsAndCanvases(sourceEl, clonedContent);
  syncFormValues(sourceEl, clonedContent);

  // 2. 不要なUI要素を除去
  for (const el of clonedContent.querySelectorAll('[data-export-ignore]')) {
    el.remove();
  }

  // 3. 対局履歴セクションのON/OFF
  if (!options.includeMatchHistory) {
    for (const el of clonedContent.querySelectorAll('[data-export-section="match-history"]')) {
      el.remove();
    }
  }

  // 4. 匿名モード時は牌譜リンク等の機微要素を除去
  if (options.anonymous) {
    for (const el of clonedContent.querySelectorAll('[data-export-sensitive]')) {
      el.remove();
    }
  }

  const root = document.createElement('div');
  root.className = 'space-y-4 bg-[#0d1117] text-slate-100';
  root.append(buildExportMetaHeader(metadata, options), clonedContent);
  return root;
}
