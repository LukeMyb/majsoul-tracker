import type { ReactNode } from 'react';
import { getLevelTextStyle } from '../lib/rankChart.js';

interface RankLabelProps {
  readonly level: number | null | undefined;
  readonly children: ReactNode;
  readonly className?: string;
  readonly fallbackColor?: string;
}

/**
 * 雀魂の段位アイコンの配色に合わせた縦グラデーションで段位文字を描画するコンポーネント。
 */
export function RankLabel({
  level,
  children,
  className = '',
  fallbackColor = '#94a3b8',
}: RankLabelProps) {
  return (
    <span
      className={`inline-block whitespace-nowrap leading-[1.15] ${className}`}
      style={getLevelTextStyle(level, fallbackColor)}
    >
      {children}
    </span>
  );
}
