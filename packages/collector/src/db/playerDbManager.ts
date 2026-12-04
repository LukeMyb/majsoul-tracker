import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { extractPlayerNickname } from '@majsoul-tracker/shared';
import type { PlayerMeta, PlayerSummary } from '@majsoul-tracker/shared';
import { openDatabase } from './database.js';
import type { SqliteDatabase } from './database.js';
import { TrackerRepository } from './repository.js';

const PLAYER_DIR_NAME_REGEX = /^[1-9]\d*$/;
const PLAYER_DB_FILENAME = 'majsoul.db';
const PLAYER_INFO_FILENAME = 'player.txt';
const PLAYERS_INDEX_FILENAME = 'INDEX.txt';

export interface PlayerDbManagerOptions {
  readonly selfPlayerId: number;
  readonly selfDbPath: string;
  readonly playersDir?: string;
  /**
   * テスト等で既に開いている自分の DB を渡す場合に使用。
   * 外部注入された DB は close() で閉じない。
   */
  readonly selfDb?: SqliteDatabase;
}

export interface EnsurePlayerInput {
  readonly playerId: number;
  readonly name?: string;
  readonly memo?: string;
}

export interface UpdatePlayerMetaInput {
  readonly name?: string;
  readonly memo?: string;
}

export function isValidPlayerId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function assertValidPlayerId(playerId: number): void {
  if (!isValidPlayerId(playerId)) {
    throw new Error(`不正な playerId です: ${String(playerId)}（正の整数を指定してください）`);
  }
}

function getFileSizeBytes(filePath: string): number {
  if (filePath === ':memory:') {
    return 0;
  }
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

function buildPlayerSummary(
  playerId: number,
  isSelf: boolean,
  repo: TrackerRepository,
  dbPath: string,
): PlayerSummary {
  const meta = repo.getPlayerMeta();
  const pl4 = repo.getDateRange('pl4');
  const pl3 = repo.getDateRange('pl3');
  const latestSyncAt = repo.getLatestSyncExecutedAt();

  let name = meta?.name ?? '';
  if (!name) {
    const latestRaw = repo.getLatestMatchRawJson();
    const extracted = extractPlayerNickname(latestRaw ?? undefined, playerId);
    if (extracted) {
      name = extracted;
    }
  }

  return {
    playerId,
    isSelf,
    name,
    memo: meta?.memo ?? '',
    createdAt: meta?.createdAt ?? null,
    updatedAt: meta?.updatedAt ?? null,
    dateRanges: { pl4, pl3 },
    latestSyncAt,
    dbSizeBytes: getFileSizeBytes(dbPath),
  };
}

function formatPlayerInfoText(meta: PlayerMeta): string {
  const lines = [
    `Player ID : ${meta.playerId}`,
    `Name      : ${meta.name || '(未設定)'}`,
    `Memo      : ${meta.memo || ''}`,
    `Created   : ${meta.createdAt}`,
    `Updated   : ${meta.updatedAt}`,
    '',
  ];
  return lines.join('\r\n');
}

function formatPlayersIndexText(guests: readonly PlayerSummary[]): string {
  const lines = [
    '# majsoul-tracker 他プレイヤーDB一覧（自動生成・参照用）',
    '# 各数字フォルダを削除するだけで、そのプレイヤーのデータを完全に消去できます。',
    '',
  ];

  if (guests.length === 0) {
    lines.push('(登録されている他プレイヤーはいません)');
  } else {
    for (const p of guests) {
      const displayName = p.name || '(名前未設定)';
      const totalMatches = p.dateRanges.pl3.matchCount + p.dateRanges.pl4.matchCount;
      const memoPart = p.memo ? ` | ${p.memo.replace(/\r?\n/g, ' ')}` : '';
      lines.push(`${p.playerId}\t${displayName}\t(${totalMatches}戦)${memoPart}`);
    }
  }

  lines.push('');
  return lines.join('\r\n');
}

export class PlayerDbManager {
  private readonly selfPlayerId: number;
  private readonly selfDbPath: string;
  private readonly playersDir: string | null;
  private readonly ownsSelfDb: boolean;
  private selfDb: SqliteDatabase | null;
  private selfRepo: TrackerRepository | null;

  constructor(options: PlayerDbManagerOptions) {
    assertValidPlayerId(options.selfPlayerId);
    this.selfPlayerId = options.selfPlayerId;
    this.selfDbPath = options.selfDbPath;
    this.playersDir =
      options.playersDir ??
      (options.selfDbPath === ':memory:'
        ? null
        : path.join(path.dirname(options.selfDbPath), 'players'));

    if (options.selfDb) {
      this.selfDb = options.selfDb;
      this.selfRepo = new TrackerRepository(options.selfDb);
      this.ownsSelfDb = false;
    } else {
      this.selfDb = null;
      this.selfRepo = null;
      this.ownsSelfDb = true;
    }
  }

  getSelfPlayerId(): number {
    return this.selfPlayerId;
  }

  isSelfPlayer(playerId: number): boolean {
    return playerId === this.selfPlayerId;
  }

  getPlayersDir(): string | null {
    return this.playersDir;
  }

  getPlayerDir(playerId: number): string {
    assertValidPlayerId(playerId);
    if (this.isSelfPlayer(playerId)) {
      return this.selfDbPath === ':memory:' ? ':memory:' : path.dirname(this.selfDbPath);
    }
    if (!this.playersDir) {
      throw new Error('他プレイヤー用の保存ディレクトリ（playersDir）が設定されていません。');
    }
    return path.join(this.playersDir, String(playerId));
  }

  getPlayerDbPath(playerId: number): string {
    assertValidPlayerId(playerId);
    if (this.isSelfPlayer(playerId)) {
      return this.selfDbPath;
    }
    return path.join(this.getPlayerDir(playerId), PLAYER_DB_FILENAME);
  }

  hasPlayer(playerId: number): boolean {
    if (!isValidPlayerId(playerId)) {
      return false;
    }
    if (this.isSelfPlayer(playerId)) {
      return true;
    }
    if (!this.playersDir) {
      return false;
    }
    return existsSync(this.getPlayerDbPath(playerId));
  }

  private getSelfRepo(): TrackerRepository {
    if (!this.selfRepo) {
      this.selfDb = openDatabase(this.selfDbPath, { journalMode: 'WAL' });
      this.selfRepo = new TrackerRepository(this.selfDb);
    }
    return this.selfRepo;
  }

  /**
   * 指定プレイヤーの Repository を使って同期処理を実行する。
   * 他プレイヤーの DB は処理完了後に即座にクローズし、ファイルロックを残さない。
   */
  withPlayerRepo<T>(playerId: number, fn: (repo: TrackerRepository) => T): T {
    assertValidPlayerId(playerId);
    if (this.isSelfPlayer(playerId)) {
      return fn(this.getSelfRepo());
    }
    const dbPath = this.getPlayerDbPath(playerId);
    if (!existsSync(dbPath)) {
      throw new Error(`プレイヤーID ${playerId} のデータベースが見つかりません。`);
    }
    const db = openDatabase(dbPath, { journalMode: 'DELETE' });
    try {
      const repo = new TrackerRepository(db);
      return fn(repo);
    } finally {
      db.close();
    }
  }

  /**
   * 指定プレイヤーの Repository を使って非同期処理を実行する。
   * 他プレイヤーの DB は処理完了後に即座にクローズし、ファイルロックを残さない。
   */
  async withPlayerRepoAsync<T>(
    playerId: number,
    fn: (repo: TrackerRepository) => Promise<T>,
  ): Promise<T> {
    assertValidPlayerId(playerId);
    if (this.isSelfPlayer(playerId)) {
      return fn(this.getSelfRepo());
    }
    const dbPath = this.getPlayerDbPath(playerId);
    if (!existsSync(dbPath)) {
      throw new Error(`プレイヤーID ${playerId} のデータベースが見つかりません。`);
    }
    const db = openDatabase(dbPath, { journalMode: 'DELETE' });
    try {
      const repo = new TrackerRepository(db);
      return await fn(repo);
    } finally {
      db.close();
    }
  }

  private writePlayerInfoFile(playerId: number, meta: PlayerMeta): void {
    if (this.isSelfPlayer(playerId) || !this.playersDir) {
      return;
    }
    const dir = this.getPlayerDir(playerId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, PLAYER_INFO_FILENAME), formatPlayerInfoText(meta), 'utf8');
  }

  private writeIndexFile(guests: readonly PlayerSummary[]): void {
    if (!this.playersDir || !existsSync(this.playersDir)) {
      return;
    }
    writeFileSync(
      path.join(this.playersDir, PLAYERS_INDEX_FILENAME),
      formatPlayersIndexText(guests),
      'utf8',
    );
  }

  private scanGuestPlayerIds(): number[] {
    if (!this.playersDir || !existsSync(this.playersDir)) {
      return [];
    }
    const entries = readdirSync(this.playersDir, { withFileTypes: true });
    const ids: number[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!PLAYER_DIR_NAME_REGEX.test(entry.name)) continue;
      const id = Number(entry.name);
      if (!isValidPlayerId(id) || this.isSelfPlayer(id)) continue;
      const dbPath = path.join(this.playersDir, entry.name, PLAYER_DB_FILENAME);
      if (existsSync(dbPath)) {
        ids.push(id);
      }
    }
    return ids.sort((a, b) => a - b);
  }

  private readGuestSummary(playerId: number): PlayerSummary | null {
    const dbPath = this.getPlayerDbPath(playerId);
    if (!existsSync(dbPath)) {
      return null;
    }
    const db = openDatabase(dbPath, { journalMode: 'DELETE' });
    try {
      const repo = new TrackerRepository(db);
      return buildPlayerSummary(playerId, false, repo, dbPath);
    } finally {
      db.close();
    }
  }

  /**
   * 自分＋登録済み他プレイヤーの一覧を返す。
   * フォルダシステムを直接スキャンするため、エクスプローラーからの削除にも自動追従する。
   */
  listPlayers(): PlayerSummary[] {
    const selfSummary = buildPlayerSummary(
      this.selfPlayerId,
      true,
      this.getSelfRepo(),
      this.selfDbPath,
    );

    const guestIds = this.scanGuestPlayerIds();
    const guests: PlayerSummary[] = [];
    for (const id of guestIds) {
      const summary = this.readGuestSummary(id);
      if (summary) {
        guests.push(summary);
      }
    }

    guests.sort((a, b) => {
      const ca = a.createdAt ?? '';
      const cb = b.createdAt ?? '';
      if (ca !== cb) return ca.localeCompare(cb);
      return a.playerId - b.playerId;
    });

    this.writeIndexFile(guests);
    return [selfSummary, ...guests];
  }

  getPlayerSummary(playerId: number): PlayerSummary | null {
    if (!isValidPlayerId(playerId)) {
      return null;
    }
    if (this.isSelfPlayer(playerId)) {
      return buildPlayerSummary(this.selfPlayerId, true, this.getSelfRepo(), this.selfDbPath);
    }
    return this.readGuestSummary(playerId);
  }

  /**
   * プレイヤーDBが存在しない場合は作成し、メタ情報を保存する。
   */
  ensurePlayer(input: EnsurePlayerInput): PlayerSummary {
    assertValidPlayerId(input.playerId);

    if (this.isSelfPlayer(input.playerId)) {
      const repo = this.getSelfRepo();
      if (input.name !== undefined || input.memo !== undefined || !repo.getPlayerMeta()) {
        repo.upsertPlayerMeta({
          playerId: input.playerId,
          name: input.name,
          memo: input.memo,
        });
      }
      return buildPlayerSummary(this.selfPlayerId, true, repo, this.selfDbPath);
    }

    const dbPath = this.getPlayerDbPath(input.playerId);
    const db = openDatabase(dbPath, { journalMode: 'DELETE' });
    let summary: PlayerSummary;
    let meta: PlayerMeta;
    try {
      const repo = new TrackerRepository(db);
      meta = repo.upsertPlayerMeta({
        playerId: input.playerId,
        name: input.name,
        memo: input.memo,
      });
      summary = buildPlayerSummary(input.playerId, false, repo, dbPath);
    } finally {
      db.close();
    }

    this.writePlayerInfoFile(input.playerId, meta);
    this.refreshIndexFile();
    return summary;
  }

  updatePlayerMeta(playerId: number, input: UpdatePlayerMetaInput): PlayerSummary | null {
    assertValidPlayerId(playerId);
    if (!this.hasPlayer(playerId)) {
      return null;
    }

    let updatedMeta: PlayerMeta;
    const summary = this.withPlayerRepo(playerId, (repo) => {
      updatedMeta = repo.upsertPlayerMeta({
        playerId,
        name: input.name,
        memo: input.memo,
      });
      return buildPlayerSummary(
        playerId,
        this.isSelfPlayer(playerId),
        repo,
        this.getPlayerDbPath(playerId),
      );
    });

    if (!this.isSelfPlayer(playerId)) {
      this.writePlayerInfoFile(playerId, updatedMeta!);
      this.refreshIndexFile();
    }
    return summary;
  }

  /**
   * プレイヤー名が未設定の場合に、保存済み最新対局の raw_json からニックネームを自動補完する。
   */
  syncNicknameFromMatches(playerId: number): string | null {
    assertValidPlayerId(playerId);
    if (!this.hasPlayer(playerId)) {
      return null;
    }

    let updatedMeta: PlayerMeta | null = null;
    const resolvedName = this.withPlayerRepo(playerId, (repo) => {
      const existing = repo.getPlayerMeta();
      if (existing && existing.name.trim().length > 0) {
        return existing.name;
      }
      const rawJson = repo.getLatestMatchRawJson();
      const nickname = extractPlayerNickname(rawJson ?? undefined, playerId);
      if (!nickname) {
        return null;
      }
      updatedMeta = repo.upsertPlayerMeta({
        playerId,
        name: nickname,
      });
      return nickname;
    });

    if (updatedMeta && !this.isSelfPlayer(playerId)) {
      this.writePlayerInfoFile(playerId, updatedMeta);
      this.refreshIndexFile();
    }
    return resolvedName;
  }

  /**
   * 他プレイヤーのフォルダとDBを物理削除する。自分自身の削除は拒否する。
   */
  deletePlayer(playerId: number): boolean {
    assertValidPlayerId(playerId);
    if (this.isSelfPlayer(playerId)) {
      throw new Error('自分自身のデータベースは削除できません。');
    }
    const dir = this.getPlayerDir(playerId);
    if (!existsSync(dir)) {
      return false;
    }
    rmSync(dir, { recursive: true, force: true });
    this.refreshIndexFile();
    return true;
  }

  refreshIndexFile(): void {
    if (!this.playersDir || !existsSync(this.playersDir)) {
      return;
    }
    const guestIds = this.scanGuestPlayerIds();
    const guests: PlayerSummary[] = [];
    for (const id of guestIds) {
      const summary = this.readGuestSummary(id);
      if (summary) {
        guests.push(summary);
      }
    }
    guests.sort((a, b) => {
      const ca = a.createdAt ?? '';
      const cb = b.createdAt ?? '';
      if (ca !== cb) return ca.localeCompare(cb);
      return a.playerId - b.playerId;
    });
    this.writeIndexFile(guests);
  }

  close(): void {
    if (this.ownsSelfDb && this.selfDb) {
      this.selfDb.close();
    }
    this.selfDb = null;
    this.selfRepo = null;
  }
}
