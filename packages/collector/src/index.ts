export { findWorkspaceRoot, loadConfig, loadDotEnv } from './config.js';
export type { AppConfig } from './config.js';

export { AMAE_EPOCH_START_MS, AmaeApiClient } from './api/client.js';
export type {
  AmaeApiResponse,
  AmaeClientOptions,
  FetchRecordsParams,
  FetchStatsParams,
} from './api/client.js';

export { openDatabase } from './db/database.js';
export type { OpenDatabaseOptions, SqliteDatabase } from './db/database.js';

export { isValidPlayerId, PlayerDbManager } from './db/playerDbManager.js';
export type {
  EnsurePlayerInput,
  PlayerDbManagerOptions,
  UpdatePlayerMetaInput,
} from './db/playerDbManager.js';

export { TrackerRepository } from './db/repository.js';
export type {
  DailyStatsUpsertInput,
  DateRange,
  MatchStatsUpsertInput,
  MatchUpsertInput,
  MilestoneCreateInput,
  MilestoneUpdateInput,
  PlayerMetaUpsertInput,
  QueryFilter,
  SyncLogCreateInput,
} from './db/repository.js';

export { backfillGameType, syncGameType } from './services/sync.js';
export type { BackfillOptions, SyncExecutionResult, SyncLogger } from './services/sync.js';
