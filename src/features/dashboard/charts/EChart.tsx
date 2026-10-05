import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { echarts, type ChartOption, type ECharts } from './echarts';
import type { ChartTheme } from './theme';

export interface EChartHandle {
  /** PNG of the chart as a data: URL (for "export PNG"). */
  toPng(): string | null;
}

interface EChartProps {
  option: ChartOption;
  height: number;
  /** Accessible name; the chart's data is also available as a table in its card (spec §10.4). */
  label: string;
  theme: ChartTheme;
  onClick?: (params: { name?: string; value?: unknown; data?: unknown; seriesName?: string }) => void;
  testId?: string;
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A canvas ECharts instance that follows its container's size and the app theme. */
export const EChart = forwardRef<EChartHandle, EChartProps>(function EChart(
  { option, height, label, theme, onClick, testId },
  ref,
) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | null>(null);
  const click = useRef(onClick);
  useEffect(() => {
    click.current = onClick;
  });

  useEffect(() => {
    if (!box.current) return;
    const c = echarts.init(box.current, undefined, { renderer: 'canvas' });
    chart.current = c;
    c.on('click', (p) => click.current?.(p as Parameters<NonNullable<EChartProps['onClick']>>[0]));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(box.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(
      {
        animation: !reducedMotion(),
        aria: { enabled: true, label: { description: label } },
        color: theme.palette,
        textStyle: { color: theme.fg, fontFamily: getComputedStyle(document.body).fontFamily },
        backgroundColor: 'transparent',
        ...option,
      },
      { notMerge: true },
    );
  }, [option, theme, label]);

  // Stable handle (deps!): the card keeps it in state, so a new object per render would loop.
  useImperativeHandle(
    ref,
    () => ({
      toPng: () => chart.current?.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: theme.card }) ?? null,
    }),
    [theme.card],
  );

  return (
    <div
      ref={box}
      style={{ height }}
      className="w-full"
      role="img"
      aria-label={label}
      data-testid={testId}
      data-money
    />
  );
});
