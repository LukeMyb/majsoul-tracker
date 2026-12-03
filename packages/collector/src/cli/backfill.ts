import { isGameType } from '@majsoul-tracker/shared';
import type { GameType } from '@majsoul-tracker/shared';
import { AmaeApiClient } from '../api/client.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';
import { TrackerRepository } from '../db/repository.js';
import { backfillGameType } from '../services/sync.js';

interface ParsedArgs {
  readonly gameTypeArg: GameType | 'all' | null;
  readonly fromDateJst?: string;
  readonly force: boolean;
  readonly skipRecords: boolean;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let gameTypeArg: GameType | 'all' | null = null;
  let fromDateJst: string | undefined;
  let force = false;
  let skipRecords = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') {
      force = true;
    } else if (arg === '--skip-records') {
      skipRecords = true;
    } else if (arg === '--game-type' && argv[i + 1]) {
      const val = argv[i + 1]!;
      i += 1;
      if (val === 'all' || isGameType(val)) {
        gameTypeArg = val;
      } else {
        throw new Error(`--game-type には pl3 | pl4 | all を指定してください (受信: ${val})`);
      }
    } else if (arg?.startsWith('--game-type=')) {
      const val = arg.slice('--game-type='.length);
      if (val === 'all' || isGameType(val)) {
        gameTypeArg = val;
      } else {
        throw new Error(`--game-type には pl3 | pl4 | all を指定してください (受信: ${val})`);
      }
    } else if (arg === '--from' && argv[i + 1]) {
      fromDateJst = argv[i + 1]!;
      i += 1;
    } else if (arg?.startsWith('--from=')) {
      fromDateJst = arg.slice('--from='.length);
    } else if (arg === '--') {
      continue;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: pnpm collector:backfill [-- --game-type pl3|pl4|all --from YYYY-MM-DD --force]',
      );
      process.exit(0);
    }
  }

  if (fromDateJst !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(fromDateJst)) {
    throw new Error(`--from には YYYY-MM-DD 形式で指定してください (受信: ${fromDateJst})`);
  }

  return { gameTypeArg, fromDateJst, force, skipRecords };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const config = loadConfig();

  const targetGameTypes: readonly GameType[] =
    args.gameTypeArg === null || args.gameTypeArg === 'all'
      ? config.enabledGameTypes
      : [args.gameTypeArg];

  const db = openDatabase(config.dbPath);

  try {
    const repo = new TrackerRepository(db);
    const client = new AmaeApiClient({
      baseUrl: config.amaeApiBaseUrl,
      playerId: config.playerId,
      apiKey: config.amaeApiKey,
      requestIntervalMs: config.requestIntervalMs,
    });

    console.log('=== majsoul-tracker collector:backfill ===');
    console.log(`DB Path    : ${config.dbPath}`);
    console.log(`Player ID  : ${config.playerId}`);
    console.log(`GameTypes  : ${targetGameTypes.join(', ')}`);
    console.log(`From (JST) : ${args.fromDateJst ?? '全期間'}`);
    console.log(`Force      : ${args.force}`);

    for (const gameType of targetGameTypes) {
      const result = await backfillGameType(repo, client, config.playerId, gameType, {
        fromDateJst: args.fromDateJst,
        force: args.force,
        skipRecords: args.skipRecords,
      });
      if (result.status === 'rate_limited' || result.status === 'error') {
        process.exitCode = 1;
        break;
      }
    }

    console.log('=== backfill 終了 ===');
  } finally {
    db.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Error] ${message}`);
  process.exitCode = 1;
});
