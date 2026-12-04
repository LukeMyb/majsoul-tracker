import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isValidPlayerId, PlayerDbManager } from './playerDbManager.js';

describe('PlayerDbManager', () => {
  let tempRoot: string;
  let selfDbPath: string;
  let playersDir: string;
  let manager: PlayerDbManager;
  const SELF_ID = 10000001;
  const GUEST_ID_A = 20000002;
  const GUEST_ID_B = 30000003;

  beforeEach(() => {
    tempRoot = mkdtempSync(path.join(tmpdir(), 'majsoul-tracker-test-'));
    selfDbPath = path.join(tempRoot, 'majsoul.db');
    playersDir = path.join(tempRoot, 'players');
    manager = new PlayerDbManager({
      selfPlayerId: SELF_ID,
      selfDbPath,
      playersDir,
    });
  });

  afterEach(() => {
    manager.close();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('validates playerId strictly', () => {
    expect(isValidPlayerId(1)).toBe(true);
    expect(isValidPlayerId(12345678)).toBe(true);
    expect(isValidPlayerId(0)).toBe(false);
    expect(isValidPlayerId(-10)).toBe(false);
    expect(isValidPlayerId(12.34)).toBe(false);
    expect(isValidPlayerId(Number.NaN)).toBe(false);
  });

  it('creates guest DB in numeric-only folder and keeps self DB untouched', () => {
    const created = manager.ensurePlayer({
      playerId: GUEST_ID_A,
      name: '雀士A',
      memo: '玉の間フレンド',
    });

    expect(created.playerId).toBe(GUEST_ID_A);
    expect(created.isSelf).toBe(false);
    expect(created.name).toBe('雀士A');
    expect(created.memo).toBe('玉の間フレンド');

    const guestDir = path.join(playersDir, String(GUEST_ID_A));
    const guestDbPath = path.join(guestDir, 'majsoul.db');
    const infoPath = path.join(guestDir, 'player.txt');
    const indexPath = path.join(playersDir, 'INDEX.txt');

    expect(existsSync(guestDbPath)).toBe(true);
    expect(existsSync(infoPath)).toBe(true);
    expect(existsSync(indexPath)).toBe(true);
    expect(existsSync(`${guestDbPath}-wal`)).toBe(false);
    expect(existsSync(`${guestDbPath}-shm`)).toBe(false);

    expect(readFileSync(infoPath, 'utf8')).toContain('雀士A');
    expect(readFileSync(indexPath, 'utf8')).toContain(`${GUEST_ID_A}\t雀士A`);

    // 他人DBに試合を追加しても自分のDBは0件のまま
    manager.withPlayerRepo(GUEST_ID_A, (repo) => {
      repo.upsertMatches([
        {
          uuid: 'guest-match-1',
          gameType: 'pl3',
          startTime: 1700000100,
          endTime: 1700000900,
          dateJst: '2026-12-01',
          modeId: 24,
          rank: 1,
          score: 50000,
          gradingScore: 150,
          rawJson: JSON.stringify({
            players: [{ accountId: GUEST_ID_A, nickname: '雀士A', level: 20401, score: 50000 }],
          }),
        },
      ]);
    });

    const selfCount = manager.withPlayerRepo(SELF_ID, (repo) => repo.countMatches({ gameType: 'pl3' }));
    const guestCount = manager.withPlayerRepo(GUEST_ID_A, (repo) =>
      repo.countMatches({ gameType: 'pl3' }),
    );
    expect(selfCount).toBe(0);
    expect(guestCount).toBe(1);
  });

  it('auto-fills nickname from latest match rawJson when name is empty', () => {
    manager.ensurePlayer({ playerId: GUEST_ID_B });
    manager.withPlayerRepo(GUEST_ID_B, (repo) => {
      repo.upsertMatches([
        {
          uuid: 'guest-b-1',
          gameType: 'pl4',
          startTime: 1700000200,
          endTime: 1700001200,
          dateJst: '2026-12-02',
          modeId: 9,
          rank: 2,
          score: 32000,
          gradingScore: 40,
          rawJson: JSON.stringify({
            players: [{ accountId: GUEST_ID_B, nickname: '自動取得ネーム', level: 10401, score: 32000 }],
          }),
        },
      ]);
    });

    const synced = manager.syncNicknameFromMatches(GUEST_ID_B);
    expect(synced).toBe('自動取得ネーム');

    const summary = manager.getPlayerSummary(GUEST_ID_B);
    expect(summary?.name).toBe('自動取得ネーム');
    expect(readFileSync(path.join(playersDir, String(GUEST_ID_B), 'player.txt'), 'utf8')).toContain(
      '自動取得ネーム',
    );
  });

  it('releases guest DB lock immediately so external folder deletion works seamlessly', () => {
    manager.ensurePlayer({ playerId: GUEST_ID_A, name: '削除テスト' });
    manager.withPlayerRepo(GUEST_ID_A, (repo) => repo.getDateRange('pl3'));

    // エクスプローラーからの直接フォルダ削除をシミュレート
    const guestDir = path.join(playersDir, String(GUEST_ID_A));
    rmSync(guestDir, { recursive: true, force: true });

    expect(existsSync(guestDir)).toBe(false);
    expect(manager.hasPlayer(GUEST_ID_A)).toBe(false);

    const list = manager.listPlayers();
    expect(list.map((p) => p.playerId)).toEqual([SELF_ID]);
    expect(readFileSync(path.join(playersDir, 'INDEX.txt'), 'utf8')).not.toContain(
      String(GUEST_ID_A),
    );
  });

  it('deletes guest player via deletePlayer and rejects deleting self', () => {
    manager.ensurePlayer({ playerId: GUEST_ID_A, name: '雀士A' });
    expect(manager.deletePlayer(GUEST_ID_A)).toBe(true);
    expect(manager.hasPlayer(GUEST_ID_A)).toBe(false);
    expect(manager.deletePlayer(GUEST_ID_A)).toBe(false);

    expect(() => manager.deletePlayer(SELF_ID)).toThrow();
  });
});
