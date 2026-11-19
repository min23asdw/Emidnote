import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import { BentoGrid, type BentoTile } from '@/features/layout/BentoGrid';
import type { TileWidth } from '@/features/layout/tileLayout';
import { EquityChart, StackChart, TwrChart, type ChartProps } from './PerfCharts';
import { ChaseChart, CorrelationChart, RiskReturnChart } from './PerfRisk';
import { ConcentrationChart, FxSplitChart, MonthlyGridChart } from './PerfMore';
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
}

/** Every Experimental tile in default order and size. A new chart only needs a line here. */
const TILES: readonly ExpTile[] = [
  { id: 'exp-risk', w: 12, title: 'layout.tiles.expRisk', Analytics: RiskStrip },
  { id: 'exp-twr', w: 6, title: 'exp.twr.title', Chart: TwrChart },
  { id: 'exp-equity', w: 6, title: 'exp.equity.title', Chart: EquityChart },
  { id: 'exp-stack', w: 12, title: 'exp.stack.title', Chart: StackChart },
  { id: 'exp-grid', w: 12, title: 'exp.grid.title', Analytics: MonthlyGridChart },
  { id: 'exp-yearly', w: 6, title: 'exp.yearly.title', Analytics: YearlyChart },
  { id: 'exp-fxsplit', w: 6, title: 'exp.fxSplit.title', Analytics: FxSplitChart },
  { id: 'exp-beta', w: 6, title: 'exp.beta.title', Analytics: BetaChart },
  { id: 'exp-conc', w: 6, title: 'exp.conc.title', Analytics: ConcentrationChart },
  { id: 'exp-drawdown', w: 12, title: 'exp.dd.title', Analytics: DrawdownChart },
  { id: 'exp-path', w: 12, title: 'layout.tiles.expPath', Analytics: TickerPathChart },
  { id: 'exp-contrib', w: 6, title: 'exp.contrib.title', Analytics: ContributionChart },
  { id: 'exp-hindsight', w: 6, title: 'exp.hind.title', Analytics: HindsightChart },
  { id: 'exp-timing', w: 12, title: 'exp.timing.title', Analytics: TimingChart },
  { id: 'exp-corr', w: 6, title: 'exp.corr.title', Analytics: CorrelationChart },
  { id: 'exp-chase', w: 6, title: 'exp.chase.title', Analytics: ChaseChart },
  { id: 'exp-rr', w: 12, title: 'exp.rr.title', Analytics: RiskReturnChart },
];

interface ExperimentalTilesProps {
  chart: ChartProps;
  analytics: PerfAnalytics | null;
}

/** The Experimental charts as an arrangeable bento grid (layout kept on this device). */
export function ExperimentalTiles({ chart, analytics }: ExperimentalTilesProps) {
  const { t } = useTranslation();
  const tiles: BentoTile[] = TILES.map(({ id, w, title, Chart, Analytics }) => ({
    id,
    w,
    title: t(title),
    render: () => {
      if (Chart) return <Chart {...chart} />;
      if (Analytics && analytics) return <Analytics a={analytics} {...chart} />;
      return null;
    },
  }));
  return <BentoGrid storageKey="emidnote.layout.experimental" tiles={tiles} testId="exp-tiles" />;
}
