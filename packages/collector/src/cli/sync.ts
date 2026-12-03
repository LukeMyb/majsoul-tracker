import { AmaeApiClient } from '../api/client.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';
import { TrackerRepository } from '../db/repository.js';
import { syncGameType } from '../services/sync.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);

  try {
    const repo = new TrackerRepository(db);
    const client = new AmaeApiClient({
      baseUrl: config.amaeApiBaseUrl,
      playerId: config.playerId,
      apiKey: config.amaeApiKey,
      requestIntervalMs: config.requestIntervalMs,
    });

    console.log('=== majsoul-tracker collector:sync ===');
    console.log(`DB Path           : ${config.dbPath}`);
    console.log(`Player ID         : ${config.playerId}`);
    console.log(`Enabled GameTypes : ${config.enabledGameTypes.join(', ')}`);

    for (const gameType of config.enabledGameTypes) {
      const result = await syncGameType(repo, client, config.playerId, gameType);
      if (result.status === 'rate_limited' || result.status === 'error') {
        process.exitCode = 1;
        break;
      }
    }

    console.log('=== sync 終了 ===');
  } finally {
    db.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Error] ${message}`);
  process.exitCode = 1;
});
