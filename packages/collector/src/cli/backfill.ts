import { isGameType } from '@majsoul-tracker/shared';
import type { GameType } from '@majsoul-tracker/shared';
import { AmaeApiClient } from '../api/client.js';
import { loadConfig } from '../config.js';
import { isValidPlayerId, PlayerDbManager } from '../db/playerDbManager.js';
import { backfillGameType } from '../services/sync.js';

interface ParsedArgs {
  readonly playerIdArg: number | null;
  readonly nameArg?: string;
  readonly memoArg?: string;
  readonly gameTypeArg: GameType | 'all' | null;
  readonly fromDateJst?: string;
  readonly force: boolean;
  readonly skipRecords: boolean;
  readonly skipMatchStats: boolean;
}

function parsePlayerIdValue(val: string): number {
  if (!/^\d+$/.test(val.trim())) {
    throw new Error(`--player-id には正の整数を指定してください (受信: ${val})`);
  }
  const num = Number(val.trim());
  if (!isValidPlayerId(num)) {
    throw new Error(`--player-id には正の整数を指定してください (受信: ${val})`);
  }
  return num;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let playerIdArg: number | null = null;
  let nameArg: string | undefined;
  let memoArg: string | undefined;
  let gameTypeArg: GameType | 'all' | null = null;
  let fromDateJst: string | undefined;
  let force = false;
  let skipRecords = false;
  let skipMatchStats = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') {
      force = true;
    } else if (arg === '--skip-records') {
      skipRecords = true;
    } else if (arg === '--skip-match-stats') {
      skipMatchStats = true;
    } else if (arg === '--player-id' && argv[i + 1]) {
      playerIdArg = parsePlayerIdValue(argv[i + 1]!);
      i += 1;
    } else if (arg?.startsWith('--player-id=')) {
      playerIdArg = parsePlayerIdValue(arg.slice('--player-id='.length));
    } else if (arg === '--name' && argv[i + 1]) {
      nameArg = argv[i + 1]!;
      i += 1;
    } else if (arg?.startsWith('--name=')) {
      nameArg = arg.slice('--name='.length);
    } else if (arg === '--memo' && argv[i + 1]) {
      memoArg = argv[i + 1]!;
      i += 1;
    } else if (arg?.startsWith('--memo=')) {
      memoArg = arg.slice('--memo='.length);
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
        'Usage: pnpm collector:backfill [-- --player-id <ID> --name <名前> --memo <メモ> --game-type pl3|pl4|all --from YYYY-MM-DD --force --skip-records --skip-match-stats]',
      );
      process.exit(0);
    }
  }

  if (fromDateJst !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(fromDateJst)) {
    throw new Error(`--from には YYYY-MM-DD 形式で指定してください (受信: ${fromDateJst})`);
  }

  return {
    playerIdArg,
    nameArg,
    memoArg,
    gameTypeArg,
    fromDateJst,
    force,
    skipRecords,
    skipMatchStats,
  };
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const config = loadConfig();

  const targetPlayerId = args.playerIdArg ?? config.playerId;
  const targetGameTypes: readonly GameType[] =
    args.gameTypeArg === null || args.gameTypeArg === 'all'
      ? config.enabledGameTypes
      : [args.gameTypeArg];

  const manager = new PlayerDbManager({
    selfPlayerId: config.playerId,
    selfDbPath: config.dbPath,
  });

  try {
    manager.ensurePlayer({
      playerId: targetPlayerId,
      name: args.nameArg,
      memo: args.memoArg,
    });

    const dbPath = manager.getPlayerDbPath(targetPlayerId);
    const isSelf = manager.isSelfPlayer(targetPlayerId);

    const client = new AmaeApiClient({
      baseUrl: config.amaeApiBaseUrl,
      playerId: targetPlayerId,
      apiKey: config.amaeApiKey,
      requestIntervalMs: config.requestIntervalMs,
    });

    console.log('=== majsoul-tracker collector:backfill ===');
    console.log(`Target     : ${isSelf ? '自分' : '他プレイヤー'} (ID: ${targetPlayerId})`);
    console.log(`DB Path    : ${dbPath}`);
    console.log(`GameTypes  : ${targetGameTypes.join(', ')}`);
    console.log(`From (JST) : ${args.fromDateJst ?? '全期間'}`);
    console.log(`Force      : ${args.force}`);

    await manager.withPlayerRepoAsync(targetPlayerId, async (repo) => {
      for (const gameType of targetGameTypes) {
        const result = await backfillGameType(repo, client, targetPlayerId, gameType, {
          fromDateJst: args.fromDateJst,
          force: args.force,
          skipRecords: args.skipRecords,
          skipMatchStats: args.skipMatchStats,
        });
        if (result.status === 'rate_limited' || result.status === 'error') {
          process.exitCode = 1;
          break;
        }
      }
    });

    const resolvedName = manager.syncNicknameFromMatches(targetPlayerId);
    if (!isSelf) {
      manager.refreshIndexFile();
      if (resolvedName) {
        console.log(`Player Name: ${resolvedName}`);
      }
    }

    console.log('=== backfill 終了 ===');
  } finally {
    manager.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Error] ${message}`);
  process.exitCode = 1;
});
