import appIconUrl from '../../assets/app-icon-64.png?inline';
import { GAME_TYPE_META } from '@majsoul-tracker/shared';
import { prepareExportSnapshot } from './domSnapshot.js';
import { buildExportFilename } from './filename.js';
import { EXPORT_TAB_LABELS } from './types.js';
import type { ExportMetadata, ExportOptions } from './types.js';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function collectDocumentCss(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        chunks.push(rule.cssText);
      }
    } catch {
      // Cross-origin stylesheets cannot be read; ignore safely.
    }
  }
  return chunks.join('\n').replace(/<\/style/gi, '<\\/style');
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function buildStandaloneHtmlDocument(
  snapshotRoot: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): string {
  const css = collectDocumentCss();
  const gameLabel = GAME_TYPE_META[metadata.gameType].label;
  const tabLabel = EXPORT_TAB_LABELS[metadata.tab];
  const playerPart = options.anonymous
    ? ''
    : metadata.playerName
      ? ` - ${metadata.playerName}`
      : metadata.playerId !== null
        ? ` - ID:${metadata.playerId}`
        : '';
  const title = `majsoul-tracker | ${gameLabel} ${tabLabel}${playerPart}`;

  return `<!DOCTYPE html>
<html lang="ja" style="color-scheme: dark;">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="icon" type="image/png" href="${appIconUrl}" />
  <title>${escapeHtml(title)}</title>
  <style>
${css}
    html, body {
      margin: 0;
      padding: 0;
      background-color: #0d1117;
      color: #e6edf3;
    }
    .export-page-shell {
      max-width: 80rem;
      margin: 0 auto;
      padding: 1.5rem 1rem 2.5rem;
    }
    /* 静的HTMLでは操作系コントロールのポインタを抑制 */
    button, select, input {
      pointer-events: none;
    }
  </style>
</head>
<body class="min-h-screen bg-[#0d1117] text-slate-100">
  <div class="export-page-shell">
    ${snapshotRoot.outerHTML}
  </div>
</body>
</html>
`;
}

export function exportViewAsHtml(
  sourceEl: HTMLElement,
  metadata: ExportMetadata,
  options: ExportOptions,
): string {
  const snapshotRoot = prepareExportSnapshot(sourceEl, metadata, options);
  const html = buildStandaloneHtmlDocument(snapshotRoot, metadata, options);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const filename = buildExportFilename(metadata, options, 'html');
  triggerBlobDownload(blob, filename);
  return filename;
}
