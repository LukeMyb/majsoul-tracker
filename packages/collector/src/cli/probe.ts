import {
  GAME_TYPE_META,
  isValidModeId,
  jstDateToEndMs,
  jstDateToStartMs,
  MODE_IDS_BY_GAME_TYPE,
  toJstDateString,
} from '@majsoul-tracker/shared';
import type { GameType, ModeId } from '@majsoul-tracker/shared';
import { AMAE_EPOCH_START_MS, AmaeApiClient } from '../api/client.js';
import type { AmaeApiResponse } from '../api/client.js';
import { loadConfig } from '../config.js';

function printResponseSummary(label: string, res: AmaeApiResponse<unknown>): void {
  console.log(`\n--- [${label}] ---`);
  console.log(`URL: ${res.url}`);
  console.log(
    `HTTP: ${res.status} ${res.statusText} | ok=${res.ok} | rateLimited=${res.rateLimited} | serverError=${res.serverError}`,
  );

  if (!res.ok) {
    console.log('Body (先頭500文字):');
    console.log(res.rawText.slice(0, 500));
    return;
  }

  if (Array.isArray(res.data)) {
    console.log(`Array length: ${res.data.length}`);
    if (res.data.length > 0) {
      const first = res.data[0];
      if (first && typeof first === 'object') {
        console.log(`Sample[0] keys: ${Object.keys(first).join(', ')}`);
      }
      console.log('Sample[0] JSON:');
      console.log(JSON.stringify(first, null, 2));
    }
  } else if (res.data && typeof res.data === 'object') {
    console.log(`Object keys (${Object.keys(res.data).length}): ${Object.keys(res.data).join(', ')}`);
    console.log('JSON:');
    console.log(JSON.stringify(res.data, null, 2));
  } else {
    console.log('Body:', res.rawText.slice(0, 500));
  }
}

function extractLatestRecordTarget(
  data: unknown,
): { dateJst: string; modeId: ModeId } | null {
  if (!Array.isArray(data) || data.length === 0) {
    return null;
  }
  const first = data[0] as Record<string, unknown> | null;
  if (!first || typeof first !== 'object') {
    return null;
  }
  const startTime = typeof first.startTime === 'number' ? first.startTime : null;
  const modeId = typeof first.modeId === 'number' ? first.modeId : null;
  if (startTime === null || modeId === null || !isValidModeId(modeId)) {
    return null;
  }
  return {
    dateJst: toJstDateString(startTime),
    modeId,
  };
}

async function probeGameType(client: AmaeApiClient, gameType: GameType): Promise<boolean> {
  const meta = GAME_TYPE_META[gameType];
  const nowMs = Date.now();
  const modeIds = MODE_IDS_BY_GAME_TYPE[gameType];

  console.log(`\n========================================`);
  console.log(`Probing ${gameType} (${meta.label}) | modes=${modeIds.join('.')}`);
  console.log(`========================================`);

  // 1. player_records (直近5件)
  const recordsRes = await client.fetchPlayerRecords(gameType, {
    startMs: AMAE_EPOCH_START_MS,
    endMs: nowMs,
    modeIds,
    limit: 5,
    descending: true,
  });
  printResponseSummary(`${gameType} player_records`, recordsRes);
  if (recordsRes.rateLimited || recordsRes.serverError) {
    console.error(`\n[中断] ${gameType} player_records でレート制限またはサーバーエラーを受信しました (HTTP ${recordsRes.status})`);
    return false;
  }

  // 最新レコードが取れた場合は、その日の JST 00:00〜23:59 ＆ 該当 modeId で stats 系を検証する
  // 取れなかった場合は全期間・全モードで疎通確認する
  const latestTarget = extractLatestRecordTarget(recordsRes.data);
  const statsRange = latestTarget
    ? {
        startMs: jstDateToStartMs(latestTarget.dateJst),
        endMs: jstDateToEndMs(latestTarget.dateJst),
        modeIds: [latestTarget.modeId] as readonly ModeId[],
        note: `最新対局日 ${latestTarget.dateJst} (JST) / modeId=${latestTarget.modeId}`,
      }
    : {
        startMs: AMAE_EPOCH_START_MS,
        endMs: nowMs,
        modeIds,
        note: '全期間 / 全対象モード',
      };

  console.log(`\n[Stats 取得対象] ${statsRange.note}`);

  // 2. player_stats
  const statsRes = await client.fetchPlayerStats(gameType, {
    startMs: statsRange.startMs,
    endMs: statsRange.endMs,
    modeIds: statsRange.modeIds,
  });
  printResponseSummary(`${gameType} player_stats`, statsRes);
  if (statsRes.rateLimited || statsRes.serverError) {
    console.error(`\n[中断] ${gameType} player_stats でレート制限またはサーバーエラーを受信しました (HTTP ${statsRes.status})`);
    return false;
  }

  // 3. player_extended_stats
  const extStatsRes = await client.fetchPlayerExtendedStats(gameType, {
    startMs: statsRange.startMs,
    endMs: statsRange.endMs,
    modeIds: statsRange.modeIds,
  });
  printResponseSummary(`${gameType} player_extended_stats`, extStatsRes);
  if (extStatsRes.rateLimited || extStatsRes.serverError) {
    console.error(
      `\n[中断] ${gameType} player_extended_stats でレート制限またはサーバーエラーを受信しました (HTTP ${extStatsRes.status})`,
    );
    return false;
  }

  return true;
}

async function main(): Promise<void> {
  const config = loadConfig();
  console.log('=== majsoul-tracker collector:probe ===');
  console.log(`Base URL          : ${config.amaeApiBaseUrl}`);
  console.log(`Player ID         : ${config.playerId}`);
  console.log(`Enabled GameTypes : ${config.enabledGameTypes.join(', ')}`);
  console.log(`Request Interval  : ${config.requestIntervalMs} ms`);

  const client = new AmaeApiClient({
    baseUrl: config.amaeApiBaseUrl,
    playerId: config.playerId,
    apiKey: config.amaeApiKey,
    requestIntervalMs: config.requestIntervalMs,
  });

  for (const gameType of config.enabledGameTypes) {
    const ok = await probeGameType(client, gameType);
    if (!ok) {
      process.exitCode = 1;
      return;
    }
  }

  console.log('\n=== probe 完了 ===');
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[Error] ${message}`);
  process.exitCode = 1;
});
