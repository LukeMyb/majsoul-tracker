import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isGameType } from '@majsoul-tracker/shared';
import type { GameType } from '@majsoul-tracker/shared';

export interface AppConfig {
  readonly workspaceRoot: string;
  readonly amaeApiBaseUrl: string;
  readonly playerId: number;
  readonly enabledGameTypes: readonly GameType[];
  readonly defaultGameType: GameType;
  readonly amaeApiKey: string;
  readonly requestIntervalMs: number;
  readonly dbPath: string;
  readonly serverHost: string;
  readonly serverPort: number;
  readonly webHost: string;
  readonly webPort: number;
}

/**
 * pnpm-workspace.yaml を目印にモノレポのルートディレクトリを探索する。
 */
export function findWorkspaceRoot(startDir: string = process.cwd()): string {
  let current = path.resolve(startDir);
  while (true) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir);
    }
    current = parent;
  }
}

/**
 * 指定された .env ファイルを読み込み、未設定の環境変数のみ process.env に適用する。
 */
export function loadDotEnv(envFilePath: string): boolean {
  if (!existsSync(envFilePath)) {
    return false;
  }
  const content = readFileSync(envFilePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
  return true;
}

const rawEnvSchema = z.object({
  AMAE_API_BASE_URL: z
    .string()
    .trim()
    .url()
    .default('https://5-data.amae-koromo.com/api/v2'),
  PLAYER_ID: z
    .string({ message: 'PLAYER_ID が未設定です。.env ファイルに牌譜屋のプレイヤーID（数値）を設定してください。' })
    .trim()
    .regex(/^\d+$/, 'PLAYER_ID は正の整数で指定してください。')
    .transform((v) => Number(v))
    .refine((v) => Number.isSafeInteger(v) && v > 0, 'PLAYER_ID は正の整数で指定してください。'),
  ENABLED_GAME_TYPES: z.string().trim().default('pl3,pl4'),
  DEFAULT_GAME_TYPE: z.enum(['pl3', 'pl4']).default('pl3'),
  AMAE_API_KEY: z.string().trim().default(''),
  REQUEST_INTERVAL_MS: z.coerce.number().int().min(1000).default(1500),
  DB_PATH: z.string().trim().min(1).default('./data/majsoul.db'),
  SERVER_HOST: z.string().trim().min(1).default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(8812),
  WEB_HOST: z.string().trim().min(1).default('127.0.0.1'),
  WEB_PORT: z.coerce.number().int().min(1).max(65535).default(3812),
});

export function loadConfig(): AppConfig {
  const workspaceRoot = findWorkspaceRoot();
  loadDotEnv(path.join(workspaceRoot, '.env'));

  const parsed = rawEnvSchema.safeParse({
    AMAE_API_BASE_URL: process.env.AMAE_API_BASE_URL || undefined,
    PLAYER_ID: process.env.PLAYER_ID || undefined,
    ENABLED_GAME_TYPES: process.env.ENABLED_GAME_TYPES || undefined,
    DEFAULT_GAME_TYPE: process.env.DEFAULT_GAME_TYPE || undefined,
    AMAE_API_KEY: process.env.AMAE_API_KEY ?? '',
    REQUEST_INTERVAL_MS: process.env.REQUEST_INTERVAL_MS || undefined,
    DB_PATH: process.env.DB_PATH || undefined,
    SERVER_HOST: process.env.SERVER_HOST || undefined,
    SERVER_PORT: process.env.SERVER_PORT || undefined,
    WEB_HOST: process.env.WEB_HOST || undefined,
    WEB_PORT: process.env.WEB_PORT || undefined,
  });

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`環境変数の読み込みに失敗しました:\n${details}`);
  }

  const data = parsed.data;
  const enabledGameTypes: GameType[] = [];
  for (const raw of data.ENABLED_GAME_TYPES.split(',')) {
    const token = raw.trim();
    if (!token) continue;
    if (!isGameType(token)) {
      throw new Error(`ENABLED_GAME_TYPES に不正な値が含まれています: "${token}"（pl3 または pl4 を指定してください）`);
    }
    if (!enabledGameTypes.includes(token)) {
      enabledGameTypes.push(token);
    }
  }

  if (enabledGameTypes.length === 0) {
    throw new Error('ENABLED_GAME_TYPES には pl3 または pl4 を1つ以上指定してください。');
  }

  const resolvedDbPath = path.isAbsolute(data.DB_PATH)
    ? data.DB_PATH
    : path.resolve(workspaceRoot, data.DB_PATH);

  return {
    workspaceRoot,
    amaeApiBaseUrl: data.AMAE_API_BASE_URL.replace(/\/+$/, ''),
    playerId: data.PLAYER_ID,
    enabledGameTypes,
    defaultGameType: data.DEFAULT_GAME_TYPE,
    amaeApiKey: data.AMAE_API_KEY,
    requestIntervalMs: data.REQUEST_INTERVAL_MS,
    dbPath: resolvedDbPath,
    serverHost: data.SERVER_HOST,
    serverPort: data.SERVER_PORT,
    webHost: data.WEB_HOST,
    webPort: data.WEB_PORT,
  };
}
