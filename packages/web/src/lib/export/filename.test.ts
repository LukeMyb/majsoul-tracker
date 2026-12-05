import { describe, expect, it } from 'vitest';
import {
  buildExportFilename,
  formatExportTimestampJst,
  sanitizeFilenameSegment,
} from './filename.js';
import type { ExportMetadata } from './types.js';

const BASE_METADATA: ExportMetadata = {
  tab: 'dashboard',
  gameType: 'pl3',
  playerName: 'テスト/雀士:01',
  playerId: 12345678,
  rangeLabel: '直近100戦',
  modesLabel: '玉の間 (東風/半荘)',
  exportedAt: new Date('2026-12-06T00:15:00.000Z'), // 2026-12-06 09:15 JST
};

describe('export filename helpers', () => {
  it('builds filename with sanitized player name when not anonymous', () => {
    const name = buildExportFilename(
      BASE_METADATA,
      { anonymous: false, includeMatchHistory: false },
      'png',
    );
    expect(name).toBe('majsoul_pl3_dashboard_テスト_雀士_01_20261206_0915.png');
  });

  it('omits player name and id when anonymous mode is enabled', () => {
    const name = buildExportFilename(
      BASE_METADATA,
      { anonymous: true, includeMatchHistory: false },
      'html',
    );
    expect(name).toBe('majsoul_pl3_dashboard_anonymous_20261206_0915.html');
    expect(name).not.toContain('テスト');
    expect(name).not.toContain('12345678');
  });

  it('falls back to player id when player name is empty', () => {
    const name = buildExportFilename(
      { ...BASE_METADATA, playerName: '' },
      { anonymous: false, includeMatchHistory: true },
      'html',
    );
    expect(name).toBe('majsoul_pl3_dashboard_id_12345678_20261206_0915.html');
  });

  it('sanitizes invalid path characters and trims dots/underscores', () => {
    expect(sanitizeFilenameSegment('  ..a/b\\c:d*e?f"g<h>i|j..  ')).toBe('a_b_c_d_e_f_g_h_i_j');
  });

  it('formats JST timestamp for meta header', () => {
    expect(formatExportTimestampJst(BASE_METADATA.exportedAt)).toBe('2026-12-06 09:15 JST');
  });
});
