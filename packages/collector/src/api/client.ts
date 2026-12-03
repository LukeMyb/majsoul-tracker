import { formatModesQueryParam, MODE_IDS_BY_GAME_TYPE } from '@majsoul-tracker/shared';
import type { GameType, ModeId } from '@majsoul-tracker/shared';

export const AMAE_EPOCH_START_MS = 1262304000000; // 2010-01-01T00:00:00.000Z

export interface AmaeClientOptions {
  readonly baseUrl: string;
  readonly playerId: number;
  readonly apiKey?: string;
  readonly requestIntervalMs: number;
}

export interface AmaeApiResponse<T = unknown> {
  readonly ok: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly rateLimited: boolean;
  readonly serverError: boolean;
  readonly url: string;
  readonly data: T | null;
  readonly rawText: string;
}

export interface FetchRecordsParams {
  readonly startMs: number;
  readonly endMs: number;
  readonly modeIds?: readonly ModeId[];
  readonly limit?: number;
  readonly descending?: boolean;
}

export interface FetchStatsParams {
  readonly startMs: number;
  readonly endMs: number;
  readonly modeIds?: readonly ModeId[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AmaeApiClient {
  private readonly baseUrl: string;
  private readonly playerId: number;
  private readonly apiKey: string;
  private readonly requestIntervalMs: number;
  private lastRequestAt = 0;

  constructor(options: AmaeClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.playerId = options.playerId;
    this.apiKey = options.apiKey ?? '';
    this.requestIntervalMs = options.requestIntervalMs;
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
    await this.waitInterval();
    this.lastRequestAt = Date.now();

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'majsoul-tracker/0.1.0 (personal local stats tracker)',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }

    const res = await fetch(url, { method: 'GET', headers });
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

    const url = `${this.baseUrl}/${gameType}/player_records/${this.playerId}/${firstTs}/${secondTs}?${search.toString()}`;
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

    const url = `${this.baseUrl}/${gameType}/player_stats/${this.playerId}/${params.startMs}/${params.endMs}?${search.toString()}`;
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

    const url = `${this.baseUrl}/${gameType}/player_extended_stats/${this.playerId}/${params.startMs}/${params.endMs}?${search.toString()}`;
    return this.requestJson(url);
  }
}
