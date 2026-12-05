import type { GameType } from '@majsoul-tracker/shared';

export type ExportTab = 'dashboard' | 'compare' | 'trends' | 'luckSkill';

export type ExportAction = 'png' | 'clipboard' | 'html';

export interface ExportOptions {
  readonly anonymous: boolean;
  readonly includeMatchHistory: boolean;
}

export interface ExportMetadata {
  readonly tab: ExportTab;
  readonly gameType: GameType;
  readonly playerName: string;
  readonly playerId: number | null;
  readonly rangeLabel: string;
  readonly modesLabel: string;
  readonly exportedAt: Date;
}

export const EXPORT_TAB_LABELS: Readonly<Record<ExportTab, string>> = {
  dashboard: 'ダッシュボード',
  compare: '期間比較',
  trends: '稼働・コンディション',
  luckSkill: '運・実力分析',
};
