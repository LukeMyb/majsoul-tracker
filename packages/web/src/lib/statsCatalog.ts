import type { ExtendedStatsSummary } from '@majsoul-tracker/shared';

export type MetricFormat = 'percent' | 'integer' | 'signedInteger' | 'decimal2' | 'count';
export type BetterDirection = 'higher' | 'lower' | 'neutral';

export interface ExtendedStatMeta {
  readonly key: keyof ExtendedStatsSummary;
  readonly label: string;
  readonly format: MetricFormat;
  readonly better: BetterDirection;
}

export interface StatCategory {
  readonly id: string;
  readonly title: string;
  readonly items: readonly ExtendedStatMeta[];
}

export const EXTENDED_STAT_CATEGORIES: readonly StatCategory[] = [
  {
    id: 'core',
    title: '基本・収支効率',
    items: [
      { key: 'roundCount', label: '総局数', format: 'count', better: 'neutral' },
      { key: 'winRate', label: '和了率', format: 'percent', better: 'higher' },
      { key: 'dealInRate', label: '放銃率', format: 'percent', better: 'lower' },
      { key: 'riichiRate', label: '立直率', format: 'percent', better: 'neutral' },
      { key: 'callRate', label: '副露率', format: 'percent', better: 'neutral' },
      { key: 'avgPointEfficiency', label: '打点効率', format: 'integer', better: 'higher' },
      { key: 'dealInPointLoss', label: '放銃損失', format: 'integer', better: 'lower' },
      { key: 'netPointEfficiency', label: '調整打点効率', format: 'signedInteger', better: 'higher' },
      { key: 'avgStartingShanten', label: '平均配牌向聴数', format: 'decimal2', better: 'lower' },
      { key: 'avgStartingShantenDealer', label: '配牌向聴数（親）', format: 'decimal2', better: 'lower' },
      { key: 'avgStartingShantenNonDealer', label: '配牌向聴数（子）', format: 'decimal2', better: 'lower' },
    ],
  },
  {
    id: 'win',
    title: '和了詳細',
    items: [
      { key: 'avgWinScore', label: '平均打点', format: 'integer', better: 'higher' },
      { key: 'tsumoRate', label: 'ツモ率', format: 'percent', better: 'neutral' },
      { key: 'damaRate', label: 'ダマ率', format: 'percent', better: 'neutral' },
      { key: 'avgWinTurn', label: '平均和了巡目', format: 'decimal2', better: 'lower' },
      { key: 'riichiWinCount', label: '立直和了数', format: 'count', better: 'neutral' },
      { key: 'callWinCount', label: '副露和了数', format: 'count', better: 'neutral' },
      { key: 'damaWinCount', label: 'ダマ和了数', format: 'count', better: 'neutral' },
      { key: 'maxRepeatDealer', label: '最大連荘', format: 'count', better: 'higher' },
      { key: 'maxHan', label: '最大翻数', format: 'count', better: 'higher' },
    ],
  },
  {
    id: 'dealin',
    title: '放銃・守備詳細',
    items: [
      { key: 'avgDealInScore', label: '平均放銃点', format: 'integer', better: 'lower' },
      { key: 'dealInWhileRiichiRate', label: '放銃時立直率', format: 'percent', better: 'neutral' },
      { key: 'dealInWhileCallRate', label: '放銃時副露率', format: 'percent', better: 'lower' },
      { key: 'dealInToRiichiCount', label: '立直への放銃数', format: 'count', better: 'neutral' },
      { key: 'dealInToCallCount', label: '副露への放銃数', format: 'count', better: 'neutral' },
      { key: 'dealInToDamaCount', label: 'ダマへの放銃数', format: 'count', better: 'neutral' },
      { key: 'blownRate', label: '痛い親かぶり率', format: 'percent', better: 'lower' },
      { key: 'avgBlownScore', label: '痛い親かぶり平均点数', format: 'integer', better: 'lower' },
    ],
  },
  {
    id: 'riichi',
    title: '立直詳細',
    items: [
      { key: 'riichiWinRate', label: '立直和了率', format: 'percent', better: 'higher' },
      { key: 'riichiDealInRate', label: '立直放銃率（宣言牌含む）', format: 'percent', better: 'lower' },
      { key: 'riichiNonInstantDealInRate', label: '立直放銃率（宣言牌除く）', format: 'percent', better: 'lower' },
      { key: 'riichiDrawRate', label: '立直後流局率', format: 'percent', better: 'neutral' },
      { key: 'riichiNetScore', label: '立直収支', format: 'signedInteger', better: 'higher' },
      { key: 'riichiAvgIncome', label: '立直和了時平均収入', format: 'integer', better: 'higher' },
      { key: 'riichiAvgExpense', label: '立直放銃時平均支出', format: 'integer', better: 'lower' },
      { key: 'avgRiichiTurn', label: '平均立直巡目', format: 'decimal2', better: 'lower' },
      { key: 'firstRiichiRate', label: '先制立直率', format: 'percent', better: 'higher' },
      { key: 'chaseRiichiRate', label: '追っかけ立直率', format: 'percent', better: 'neutral' },
      { key: 'chasedRiichiRate', label: '追っかけられ率', format: 'percent', better: 'lower' },
      { key: 'ippatsuRate', label: '一発率', format: 'percent', better: 'higher' },
      { key: 'uraDoraRate', label: '裏ドラ率', format: 'percent', better: 'higher' },
      { key: 'riichiGoodShape2Rate', label: '立直良形率（純良形）', format: 'percent', better: 'higher' },
      { key: 'riichiMultiWaitRate', label: '立直多面張率', format: 'percent', better: 'higher' },
      { key: 'furitenRiichiRate', label: 'フリテン立直率', format: 'percent', better: 'neutral' },
    ],
  },
  {
    id: 'call_draw',
    title: '副露・流局詳細',
    items: [
      { key: 'callWinRate', label: '副露後和了率', format: 'percent', better: 'higher' },
      { key: 'callDealInRate', label: '副露後放銃率', format: 'percent', better: 'lower' },
      { key: 'callDrawRate', label: '副露後流局率', format: 'percent', better: 'neutral' },
      { key: 'drawRate', label: '流局率', format: 'percent', better: 'neutral' },
      { key: 'drawTenpaiRate', label: '流局時聴牌率', format: 'percent', better: 'higher' },
    ],
  },
];
