import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type SqliteDatabase = Database.Database;

export interface OpenDatabaseOptions {
  readonly journalMode?: 'WAL' | 'DELETE';
}

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS matches (
  uuid TEXT PRIMARY KEY,
  game_type TEXT NOT NULL,
  start_time INTEGER NOT NULL,
  end_time INTEGER NOT NULL,
  date_jst TEXT NOT NULL,
  mode_id INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  score INTEGER NOT NULL,
  grading_score REAL NOT NULL DEFAULT 0,
  raw_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_game_type ON matches (game_type);
CREATE INDEX IF NOT EXISTS idx_matches_date_jst ON matches (date_jst);
CREATE INDEX IF NOT EXISTS idx_matches_mode_id ON matches (mode_id);
CREATE INDEX IF NOT EXISTS idx_matches_game_date_mode ON matches (game_type, date_jst, mode_id);
CREATE INDEX IF NOT EXISTS idx_matches_game_start ON matches (game_type, start_time);

CREATE TABLE IF NOT EXISTS daily_stats (
  game_type TEXT NOT NULL,
  date_jst TEXT NOT NULL,
  mode_id INTEGER NOT NULL,
  match_count INTEGER NOT NULL,
  round_count INTEGER NOT NULL,
  stats_json TEXT NOT NULL,
  extended_stats_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (game_type, date_jst, mode_id)
);

CREATE TABLE IF NOT EXISTS match_stats (
  uuid TEXT PRIMARY KEY,
  game_type TEXT NOT NULL,
  date_jst TEXT NOT NULL,
  mode_id INTEGER NOT NULL,
  round_count INTEGER NOT NULL,
  extended_stats_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_match_stats_game_date_mode
  ON match_stats (game_type, date_jst, mode_id);

CREATE TABLE IF NOT EXISTS milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_type TEXT NOT NULL,
  date_jst TEXT NOT NULL,
  title TEXT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_milestones_game_date ON milestones (game_type, date_jst);

CREATE TABLE IF NOT EXISTS sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_type TEXT NOT NULL,
  run_type TEXT NOT NULL,
  status TEXT NOT NULL,
  new_matches_count INTEGER NOT NULL DEFAULT 0,
  updated_days_count INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  executed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_logs_game_executed ON sync_logs (game_type, executed_at DESC);

CREATE TABLE IF NOT EXISTS player_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  player_id INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

export function openDatabase(
  dbPath: string,
  options?: OpenDatabaseOptions,
): SqliteDatabase {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  const journalMode = options?.journalMode ?? 'WAL';
  db.pragma(`journal_mode = ${journalMode}`);
  db.pragma('foreign_keys = ON');
  db.exec(MIGRATION_SQL);
  return db;
}
