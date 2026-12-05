import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { ECharts, EChartsCoreOption } from 'echarts';

export interface BrushIndexRange {
  readonly startIndex: number;
  readonly endIndex: number;
}

interface EChartProps {
  readonly option: EChartsCoreOption;
  readonly className?: string;
  readonly height?: number | string;
  readonly brushEnabled?: boolean;
  readonly brushResetKey?: number | string;
  readonly onBrushRangeChange?: (range: BrushIndexRange | null) => void;
}

interface BrushAreaLike {
  readonly coordRange?: unknown;
}

interface BrushEventLike {
  readonly areas?: readonly BrushAreaLike[];
}

function extractBrushIndexRange(params: unknown): BrushIndexRange | null {
  if (typeof params !== 'object' || params === null) return null;
  const areas = (params as BrushEventLike).areas;
  if (!Array.isArray(areas) || areas.length === 0) return null;
  const coordRange = areas[0]?.coordRange;
  if (!Array.isArray(coordRange) || coordRange.length < 2) return null;
  const rawStart = Number(coordRange[0]);
  const rawEnd = Number(coordRange[1]);
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return null;
  const startIndex = Math.round(Math.min(rawStart, rawEnd));
  const endIndex = Math.round(Math.max(rawStart, rawEnd));
  return { startIndex, endIndex };
}

export function EChart({
  option,
  className = '',
  height = 320,
  brushEnabled = false,
  brushResetKey,
  onBrushRangeChange,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const onBrushRangeChangeRef = useRef(onBrushRangeChange);
  const lastReportedRef = useRef<string | null>(null);

  useEffect(() => {
    onBrushRangeChangeRef.current = onBrushRangeChange;
  }, [onBrushRangeChange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = instance;

    const handleBrushEvent = (params: unknown) => {
      const cb = onBrushRangeChangeRef.current;
      if (!cb) return;
      const range = extractBrushIndexRange(params);
      const key = range ? `${range.startIndex}:${range.endIndex}` : 'null';
      if (lastReportedRef.current === key) return;
      lastReportedRef.current = key;
      cb(range);
    };

    instance.on('brush', handleBrushEvent);
    instance.on('brushEnd', handleBrushEvent);

    const observer = new ResizeObserver(() => {
      instance.resize();
    });
    observer.observe(el);

    return () => {
      instance.off('brush', handleBrushEvent);
      instance.off('brushEnd', handleBrushEvent);
      observer.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = chartRef.current;
    if (!instance) return;
    instance.setOption(option, { notMerge: true });
    lastReportedRef.current = null;
    if (brushEnabled) {
      instance.dispatchAction({
        type: 'takeGlobalCursor',
        key: 'brush',
        brushOption: {
          brushType: 'lineX',
          brushMode: 'single',
        },
      });
    } else {
      instance.dispatchAction({
        type: 'takeGlobalCursor',
        key: 'brush',
        brushOption: false,
      });
    }
  }, [option, brushEnabled]);

  useEffect(() => {
    if (brushResetKey === undefined) return;
    const instance = chartRef.current;
    if (!instance) return;
    lastReportedRef.current = 'null';
    instance.dispatchAction({
      type: 'brush',
      areas: [],
    });
  }, [brushResetKey]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: '100%', height: typeof height === 'number' ? `${height}px` : height }}
    />
  );
}
