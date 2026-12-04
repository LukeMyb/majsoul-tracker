import { isGameType } from '@majsoul-tracker/shared';
import type { GameType } from '@majsoul-tracker/shared';
import { AmaeApiClient } from '../api/client.js';
import { loadConfig } from '../config.js';
import { isValidPlayerId, PlayerDbManager } from '../db/playerDbManager.js';
import { syncGameType } from '../services/sync.js';

interface ParsedArgs {
  readonly playerIdArg: number | null;
  readonly gameTypeArg: GameType | 'all' | null;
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
  let gameTypeArg: GameType | 'all' | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--player-id' && argv[i + 1]) {
      playerIdArg = parsePlayerIdValue(argv[i + 1]!);
      i += 1;
    } else if (arg?.startsWith('--player-id=')) {
      playerIdArg = parsePlayerIdValue(arg.slice('--player-id='.length));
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
    } else if (arg === '--') {
      continue;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: pnpm collector:sync [-- --player-id <ID> --game-type pl3|pl4|all]');
      process.exit(0);
    }
  }

  return { playerIdArg, gameTypeArg };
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
    const isSelf = manager.isSelfPlayer(targetPlayerId);
    if (!isSelf && !manager.hasPlayer(targetPlayerId)) {
      throw new Error(
        `プレイヤーID ${targetPlayerId} のDBが見つかりません。先に "pnpm collector:backfill -- --player-id ${targetPlayerId}" で初回取得してください。`,
      );
    }

    const dbPath = manager.getPlayerDbPath(targetPlayerId);
    const client = new AmaeApiClient({
      baseUrl: config.amaeApiBaseUrl,
      playerId: targetPlayerId,
      apiKey: config.amaeApiKey,
      requestIntervalMs: config.requestIntervalMs,
    });

    console.log('=== majsoul-tracker collector:sync ===');
    console.log(`Target            : ${isSelf ? '自分' : '他プレイヤー'} (ID: ${targetPlayerId})`);
    console.log(`DB Path           : ${dbPath}`);
    console.log(`Enabled GameTypes : ${targetGameTypes.join(', ')}`);

    await manager.withPlayerRepoAsync(targetPlayerId, async (repo) => {
      for (const gameType of targetGameTypes) {
        const result = await syncGameType(repo, client, targetPlayerId, gameType);
        if (result.status === 'rate_limited' || result.status === 'error') {
          process.exitCode = 1;
          break;
        }
      }
    });

    if (!isSelf) {
      manager.syncNicknameFromMatches(targetPlayerId);
      manager.refreshIndexFile();
    }

    console.log('=== sync 終了 ===');
  } finally {
    manager.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Error] ${message}`);
  process.exitCode = 1;
});
