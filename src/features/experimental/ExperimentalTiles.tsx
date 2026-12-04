import { useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/app/prefs';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import { BentoGrid, type BentoTile } from '@/features/layout/BentoGrid';
import type { TileWidth } from '@/features/layout/tileLayout';
import { TileSkeleton, type SkeletonShape } from './TileSkeleton';
import { EquityChart, StackChart, TwrChart, type ChartProps } from './PerfCharts';
import { ChaseChart, CorrelationChart, RiskReturnChart } from './PerfRisk';
import { FxSplitChart } from './FxSplitChart';
import { ConcentrationChart, MonthlyGridChart } from './PerfMore';
import { MonthlyFlowsChart, RollingChart, SalesChart } from './PerfFlows';
import { CapitalChart } from './PerfHoldings';
import { GainByTickerChart } from './GainByTicker';
import {
  BetaChart,
  ContributionChart,
  DrawdownChart,
  HindsightChart,
  RiskStrip,
  TickerPathChart,
  TimingChart,
  YearlyChart,
} from './PerfInsights';

type AnalyticsChart = ComponentType<ChartProps & { a: PerfAnalytics }>;

interface ExpTile {
  id: string;
  w: TileWidth;
  /** i18n key of the tile's name in edit mode and the hidden-tiles tray. */
  title: string;
  /** Charts drawn from prices alone. */
  Chart?: ComponentType<ChartProps>;
  /** Charts that wait for the analytics pass; nothing is drawn until it is in. */
  Analytics?: AnalyticsChart;
  /** The placeholder's shape while prices are still arriving. */
  skeleton?: SkeletonShape;
}

/** Every Experimental tile in default order and size. A new chart only needs a line here. */
const TILES: readonly ExpTile[] = [
  { id: 'exp-risk', w: 12, title: 'layout.tiles.expRisk', Analytics: RiskStrip, skeleton: 'stats' },
  { id: 'exp-twr', w: 6, title: 'exp.twr.title', Chart: TwrChart },
  { id: 'exp-equity', w: 6, title: 'exp.equity.title', Chart: EquityChart },
  // Money in vs money back per ticker: the plainest answer to "did each one pay off", so it leads the per-ticker charts.
  { id: 'exp-capital', w: 12, title: 'exp.capital.title', Analytics: CapitalChart, skeleton: 'bars' },
  { id: 'exp-stack', w: 12, title: 'exp.stack.title', Chart: StackChart },
  { id: 'exp-gain', w: 12, title: 'exp.gain.title', Chart: GainByTickerChart },
  { id: 'exp-grid', w: 12, title: 'exp.grid.title', Analytics: MonthlyGridChart, skeleton: 'heatmap' },
  { id: 'exp-yearly', w: 6, title: 'exp.yearly.title', Analytics: YearlyChart, skeleton: 'bars' },
  { id: 'exp-fxsplit', w: 6, title: 'exp.fxSplit.title', Analytics: FxSplitChart, skeleton: 'bars' },
  { id: 'exp-beta', w: 6, title: 'exp.beta.title', Analytics: BetaChart, skeleton: 'scatter' },
  { id: 'exp-conc', w: 6, title: 'exp.conc.title', Analytics: ConcentrationChart, skeleton: 'line' },
  { id: 'exp-drawdown', w: 12, title: 'exp.dd.title', Analytics: DrawdownChart, skeleton: 'line' },
  { id: 'exp-path', w: 12, title: 'layout.tiles.expPath', Analytics: TickerPathChart, skeleton: 'line' },
  { id: 'exp-contrib', w: 6, title: 'exp.contrib.title', Analytics: ContributionChart, skeleton: 'bars' },
  { id: 'exp-hindsight', w: 6, title: 'exp.hind.title', Analytics: HindsightChart, skeleton: 'bars' },
  { id: 'exp-flows', w: 12, title: 'exp.flows.title', Analytics: MonthlyFlowsChart, skeleton: 'bars' },
  { id: 'exp-rolling', w: 12, title: 'exp.rolling.title', Chart: RollingChart },
  { id: 'exp-sales', w: 12, title: 'exp.sales.title', Analytics: SalesChart, skeleton: 'scatter' },
  { id: 'exp-timing', w: 12, title: 'exp.timing.title', Analytics: TimingChart, skeleton: 'bars' },
  { id: 'exp-corr', w: 6, title: 'exp.corr.title', Analytics: CorrelationChart, skeleton: 'heatmap' },
  { id: 'exp-chase', w: 6, title: 'exp.chase.title', Analytics: ChaseChart, skeleton: 'scatter' },
  { id: 'exp-rr', w: 12, title: 'exp.rr.title', Analytics: RiskReturnChart, skeleton: 'scatter' },
];

interface ExperimentalTilesProps {
  chart: ChartProps;
  /** With the chart they were drawn from, which may be an earlier one than `chart` while a fetch runs. */
  analytics: { a: PerfAnalytics; chart: ChartProps } | null;
  /** Prices are still arriving and no analytics are in yet: those tiles say they wait. */
  waiting?: boolean;
}

/** The Experimental charts as an arrangeable bento grid (layout kept on this device). */
export function ExperimentalTiles({ chart, analytics, waiting = false }: ExperimentalTilesProps) {
  const { t } = useTranslation();
  // Mask mode: new renderers so text tiles (risk strip, badges) re-render with placeholders; charts mask themselves.
  const mask = usePrefs((s) => s.mask);
  // Same renderers while only the progress changed: the grid memoises each tile on its renderer.
  const tiles = useMemo<BentoTile[]>(
    () =>
      TILES.map(({ id, w, title, Chart, Analytics, skeleton = 'line' }) => ({
        id,
        w,
        title: t(title),
        render: () => {
          if (Chart) return <Chart {...chart} />;
          if (Analytics && analytics) return <Analytics a={analytics.a} {...analytics.chart} />;
          if (Analytics && waiting) return <TileSkeleton title={t(title)} shape={skeleton} />;
          return null;
        },
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `mask` is read by the formatters, not here
    [chart, analytics, waiting, t, mask],
  );
  return <BentoGrid storageKey="emidnote.layout.experimental" tiles={tiles} testId="exp-tiles" />;
}
