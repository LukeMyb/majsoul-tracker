import { randomUUID } from 'node:crypto';
import type {
  CollectorJobProgress,
  CollectorJobSnapshot,
  CollectorJobStatus,
  CurrentJobResponse,
  GameType,
  SyncRunItemResult,
} from '@majsoul-tracker/shared';
import { backfillGameType, syncGameType } from '@majsoul-tracker/collector';
import type { AmaeApiClient, PlayerDbManager } from '@majsoul-tracker/collector';

interface ActiveJobState {
  snapshot: CollectorJobSnapshot;
  abortController: AbortController;
}

export interface StartBackfillParams {
  readonly playerId: number;
  readonly gameTypes: readonly GameType[];
  readonly fromDateJst?: string;
  readonly force?: boolean;
}

function resolveFinalStatus(
  results: readonly SyncRunItemResult[],
  cancelRequested: boolean,
): CollectorJobStatus {
  if (results.some((r) => r.status === 'rate_limited')) {
    return 'rate_limited';
  }
  if (results.some((r) => r.status === 'error')) {
    return 'error';
  }
  if (cancelRequested || results.some((r) => r.status === 'cancelled')) {
    return 'cancelled';
  }
  return 'completed';
}

export class JobManager {
  private readonly dbManager: PlayerDbManager;
  private readonly client: AmaeApiClient;
  private active: ActiveJobState | null = null;
  private lastFinished: CollectorJobSnapshot | null = null;

  constructor(dbManager: PlayerDbManager, client: AmaeApiClient) {
    this.dbManager = dbManager;
    this.client = client;
  }

  isRunning(): boolean {
    return this.active !== null;
  }

  getRunningPlayerId(): number | null {
    return this.active?.snapshot.playerId ?? null;
  }

  getStatus(): CurrentJobResponse {
    return {
      active: this.active?.snapshot ?? null,
      lastFinished: this.lastFinished,
    };
  }

  cancelCurrentJob(): CollectorJobSnapshot | null {
    if (!this.active) {
      return null;
    }
    this.active.abortController.abort();
    this.active.snapshot = {
      ...this.active.snapshot,
      cancelRequested: true,
    };
    return this.active.snapshot;
  }

  async runSync(
    playerId: number,
    gameTypes: readonly GameType[],
  ): Promise<SyncRunItemResult[]> {
    if (this.active) {
      throw new Error('現在別の同期または取得処理を実行中です。完了までお待ちください。');
    }

    const abortController = new AbortController();
    const initialSnapshot: CollectorJobSnapshot = {
      id: randomUUID(),
      type: 'sync',
      playerId,
      gameTypes: [...gameTypes],
      fromDateJst: null,
      status: 'running',
      cancelRequested: false,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      progress: null,
      results: [],
      errorMessage: null,
    };

    this.active = { snapshot: initialSnapshot, abortController };

    const results: SyncRunItemResult[] = [];
    let errorMessage: string | null = null;

    try {
      await this.dbManager.withPlayerRepoAsync(playerId, async (repo) => {
        for (const gameType of gameTypes) {
          const result = await syncGameType(repo, this.client, playerId, gameType);
          results.push(result);
          if (this.active) {
            this.active.snapshot = {
              ...this.active.snapshot,
              results: [...results],
            };
          }
          if (result.status === 'rate_limited') {
            break;
          }
        }
      });

      if (!this.dbManager.isSelfPlayer(playerId)) {
        this.dbManager.syncNicknameFromMatches(playerId);
        this.dbManager.refreshIndexFile();
      }

      return results;
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      const current = this.active?.snapshot ?? initialSnapshot;
      const finalStatus: CollectorJobStatus = errorMessage
        ? 'error'
        : resolveFinalStatus(results, current.cancelRequested);
      this.lastFinished = {
        ...current,
        status: finalStatus,
        finishedAt: new Date().toISOString(),
        results: [...results],
        errorMessage,
      };
      this.active = null;
    }
  }

  startBackfill(params: StartBackfillParams): CollectorJobSnapshot {
    if (this.active) {
      throw new Error('現在別の同期または取得処理を実行中です。完了までお待ちください。');
    }

    const abortController = new AbortController();
    const initialSnapshot: CollectorJobSnapshot = {
      id: randomUUID(),
      type: 'backfill',
      playerId: params.playerId,
      gameTypes: [...params.gameTypes],
      fromDateJst: params.fromDateJst ?? null,
      status: 'running',
      cancelRequested: false,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      progress: null,
      results: [],
      errorMessage: null,
    };

    this.active = { snapshot: initialSnapshot, abortController };

    void this.executeBackfillInBackground(params, abortController);
    return initialSnapshot;
  }

  private async executeBackfillInBackground(
    params: StartBackfillParams,
    abortController: AbortController,
  ): Promise<void> {
    const results: SyncRunItemResult[] = [];
    let errorMessage: string | null = null;

    const updateProgress = (progress: CollectorJobProgress) => {
      if (this.active) {
        this.active.snapshot = {
          ...this.active.snapshot,
          progress,
        };
      }
    };

    try {
      await this.dbManager.withPlayerRepoAsync(params.playerId, async (repo) => {
        for (const gameType of params.gameTypes) {
          if (abortController.signal.aborted) {
            break;
          }
          const result = await backfillGameType(repo, this.client, params.playerId, gameType, {
            fromDateJst: params.fromDateJst,
            force: params.force,
            signal: abortController.signal,
            onProgress: updateProgress,
          });
          results.push(result);
          if (this.active) {
            this.active.snapshot = {
              ...this.active.snapshot,
              results: [...results],
            };
          }
          if (
            result.status === 'rate_limited' ||
            result.status === 'error' ||
            result.status === 'cancelled'
          ) {
            break;
          }
        }
      });

      if (!this.dbManager.isSelfPlayer(params.playerId)) {
        this.dbManager.syncNicknameFromMatches(params.playerId);
        this.dbManager.refreshIndexFile();
      }
    } catch (err: unknown) {
      errorMessage = err instanceof Error ? err.message : String(err);
    } finally {
      const current = this.active?.snapshot;
      if (current) {
        const finalStatus: CollectorJobStatus = errorMessage
          ? 'error'
          : resolveFinalStatus(results, current.cancelRequested);
        this.lastFinished = {
          ...current,
          status: finalStatus,
          finishedAt: new Date().toISOString(),
          results: [...results],
          errorMessage,
        };
      }
      this.active = null;
    }
  }
}
