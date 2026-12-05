import type { ExportMetadata, ExportOptions } from './types.js';

const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]+/g;

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += input[i];
    }
  }
  return out;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatExportTimestampForFilename(date: Date): string {
  const jstMs = date.getTime() + 9 * 60 * 60 * 1000;
  const jst = new Date(jstMs);
  const yyyy = jst.getUTCFullYear();
  const mm = pad2(jst.getUTCMonth() + 1);
  const dd = pad2(jst.getUTCDate());
  const hh = pad2(jst.getUTCHours());
  const mi = pad2(jst.getUTCMinutes());
  return `${yyyy}${mm}${dd}_${hh}${mi}`;
}

export function formatExportTimestampJst(date: Date): string {
  const jstMs = date.getTime() + 9 * 60 * 60 * 1000;
  const jst = new Date(jstMs);
  const yyyy = jst.getUTCFullYear();
  const mm = pad2(jst.getUTCMonth() + 1);
  const dd = pad2(jst.getUTCDate());
  const hh = pad2(jst.getUTCHours());
  const mi = pad2(jst.getUTCMinutes());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi} JST`;
}

export function sanitizeFilenameSegment(raw: string, maxLength = 32): string {
  const cleaned = stripControlChars(raw)
    .trim()
    .replace(INVALID_FILENAME_CHARS, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  if (!cleaned) return '';
  return cleaned.slice(0, maxLength);
}

export function buildExportFilename(
  metadata: ExportMetadata,
  options: ExportOptions,
  extension: 'png' | 'html',
): string {
  const parts: string[] = ['majsoul', metadata.gameType, metadata.tab];

  if (options.anonymous) {
    parts.push('anonymous');
  } else {
    const playerSeg = sanitizeFilenameSegment(
      metadata.playerName || (metadata.playerId !== null ? `id_${metadata.playerId}` : ''),
    );
    if (playerSeg) {
      parts.push(playerSeg);
    }
  }

  parts.push(formatExportTimestampForFilename(metadata.exportedAt));
  return `${parts.join('_')}.${extension}`;
}
