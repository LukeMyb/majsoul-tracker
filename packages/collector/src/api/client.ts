import { formatModesQueryParam, MODE_IDS_BY_GAME_TYPE } from '@majsoul-tracker/shared';
import type { GameType, ModeId } from '@majsoul-tracker/shared';

export const AMAE_EPOCH_START_MS = 1262304000000; // 2010-01-01T00:00:00.000Z

export interface AmaeClientOptions {
  readonly baseUrl: string;
  readonly playerId?: number;
  readonly apiKey?: string;
  readonly requestIntervalMs: number;
}

export interface AmaeApiResponse<T = unknown> {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly rateLimited: boolean;
  readonly serverError: boolean;
  readonly networkError: boolean;
  readonly url: string;
  readonly data: T | null;
  readonly rawText: string;
}

export interface FetchRecordsParams {
  readonly playerId?: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly modeIds?: readonly ModeId[];
  readonly limit?: number;
  readonly descending?: boolean;
}

export interface FetchStatsParams {
  readonly playerId?: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly modeIds?: readonly ModeId[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AmaeApiClient {
  private readonly baseUrl: string;
  private readonly defaultPlayerId: number | undefined;
  private readonly apiKey: string;
  private readonly requestIntervalMs: number;
  private lastRequestAt = 0;

  constructor(options: AmaeClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.defaultPlayerId = options.playerId;
    this.apiKey = options.apiKey ?? '';
    this.requestIntervalMs = options.requestIntervalMs;
  }

  private resolvePlayerId(override?: number): number {
    const id = override ?? this.defaultPlayerId;
    if (id === undefined || !Number.isSafeInteger(id) || id <= 0) {
      throw new Error('AmaeApiClient: 有効な playerId が指定されていません。');
    }
    return id;
  }

  private async waitInterval(): Promise<void> {
    if (this.lastRequestAt === 0) {
      return;
    }
    const elapsed = Date.now() - this.lastRequestAt;
    const remaining = this.requestIntervalMs - elapsed;
    if (remaining > 0) {
      await sleep(remaining);
    }
  }

  private async requestJson<T = unknown>(url: string): Promise<AmaeApiResponse<T>> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'majsoul-tracker/0.1.0 (personal local stats tracker)',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    const maxNetworkRetries = 3;
    let res: Response | null = null;
    let lastNetworkError = '';

    for (let attempt = 0; attempt <= maxNetworkRetries; attempt += 1) {
      await this.waitInterval();
      this.lastRequestAt = Date.now();
      try {
        res = await fetch(url, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(30_000),
        });
        break;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const cause =
          err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
        lastNetworkError = `${msg}${cause}`;
        if (attempt < maxNetworkRetries) {
          const backoffMs = 5000 * 2 ** attempt;
          console.warn(
            `[network] 一時的な通信エラー (${lastNetworkError}) — ${backoffMs / 1000}秒後にリトライ (${attempt + 1}/${maxNetworkRetries})`,
          );
          await sleep(backoffMs);
        }
      }
    }

    if (!res) {
      return {
        ok: false,
        status: 0,
        statusText: 'Network Error',
        rateLimited: false,
        serverError: false,
        networkError: true,
        url,
        data: null,
        rawText: lastNetworkError,
      };
    }

    const rawText = await res.text();
    const rateLimited = res.status === 429;
    const serverError = res.status >= 500;

    let data: T | null = null;
    if (res.ok && rawText.trim().length > 0) {
      try {
        data = JSON.parse(rawText) as T;
      } catch {
        data = null;
      }
    }

    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      rateLimited,
      serverError,
      networkError: false,
      url,
      data,
      rawText,
    };
  }

  async fetchPlayerRecords(
    gameType: GameType,
    params: FetchRecordsParams,
  ): Promise<AmaeApiResponse<unknown>> {
    const modeIds = params.modeIds ?? MODE_IDS_BY_GAME_TYPE[gameType];
    const descending = params.descending ?? true;
    const limit = params.limit ?? 100;
    const [firstTs, secondTs] = descending
      ? [params.endMs, params.startMs]
      : [params.startMs, params.endMs];

    const search = new URLSearchParams({
      limit: String(limit),
      mode: formatModesQueryParam(modeIds),
      descending: String(descending),
    });

    const playerId = this.resolvePlayerId(params.playerId);
    const url = `${this.baseUrl}/${gameType}/player_records/${playerId}/${firstTs}/${secondTs}?${search.toString()}`;
    return this.requestJson(url);
  }

  async fetchPlayerStats(
    gameType: GameType,
    params: FetchStatsParams,
  ): Promise<AmaeApiResponse<unknown>> {
    const modeIds = params.modeIds ?? MODE_IDS_BY_GAME_TYPE[gameType];
    const search = new URLSearchParams({
      mode: formatModesQueryParam(modeIds),
    });

    const playerId = this.resolvePlayerId(params.playerId);
    const url = `${this.baseUrl}/${gameType}/player_stats/${playerId}/${params.startMs}/${params.endMs}?${search.toString()}`;
    return this.requestJson(url);
  }

  async fetchPlayerExtendedStats(
    gameType: GameType,
    params: FetchStatsParams,
  ): Promise<AmaeApiResponse<unknown>> {
    const modeIds = params.modeIds ?? MODE_IDS_BY_GAME_TYPE[gameType];
    const search = new URLSearchParams({
      mode: formatModesQueryParam(modeIds),
    });

    const playerId = this.resolvePlayerId(params.playerId);
    const url = `${this.baseUrl}/${gameType}/player_extended_stats/${playerId}/${params.startMs}/${params.endMs}?${search.toString()}`;
    return this.requestJson(url);
  }

  async fetchLevelStatistics(gameType: GameType): Promise<AmaeApiResponse<unknown>> {
    const url = `${this.baseUrl}/${gameType}/level_statistics`;
    return this.requestJson(url);
  }
}
