import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { BentoGrid, type BentoTile } from '@/features/layout/BentoGrid';
import type { TileWidth } from '@/features/layout/tileLayout';
import { useChartTheme } from './charts/theme';
import type { DashboardModel } from './model';
import type { WidgetProps } from './widgets/types';
import { CapitalWidget, FeesWidget, FxWidget, MonthlySellWidget, MonthlyWidget } from './widgets/flow';
import { HeatmapWidget } from './widgets/heatmap';
import { CostDragWidget, IncomeWidget } from './widgets/statements';
import { CashFlowWidget, RemitWidget } from './widgets/cashflow';
import { DispositionWidget, ProfileWidget } from './widgets/profile';
import { BalanceWidget, DividendWidget, IdentityWidget, TurnoverWidget } from './widgets/wealth';
import { BridgeWidget } from './widgets/bridge';
import { BreakdownWidget, SankeyWidget, TimelineWidget, TreemapWidget } from './widgets/portfolio';
import { DbiWidget, DcaWidget, SizesWidget, WeekdayWidget } from './widgets/behaviour';
import {
  ActivityWidget,
  HeldReturnWidget,
  HoldPeriodWidget,
  MonthlyRealizedWidget,
  SellScatterWidget,
  ThemeReturnWidget,
  ThemeWeightWidget,
  CapitalBackWidget,
  TickerPnlWidget,
} from './widgets/pnl';

interface DashTile {
  id: string;
  w: TileWidth;
  tall?: boolean;
  /** i18n key of the card's title, for edit mode and the hidden-tiles tray. */
  title: string;
  Widget: ComponentType<WidgetProps>;
}

/**
 * Every chart on the Dashboard, in default order and size (spec §6.2 #2–#13; the P&L and trading-behaviour charts sit
 * before #5). Ids match each card's ChartCard id. A new chart only needs a line here: saved layouts place it after
 * its predecessor.
 */
const TILES: readonly DashTile[] = [
  // The portfolio's value first: where it came from, and the month-end sheet.
  { id: 'bridge', w: 6, title: 'dash.bridge.title', Widget: BridgeWidget },
  { id: 'balance', w: 6, title: 'dash.balance.title', Widget: BalanceWidget },
  { id: 'theme-weight', w: 6, title: 'dash.pnl.themeWeight.title', Widget: ThemeWeightWidget },
  { id: 'heatmap', w: 12, title: 'dash.heatmap.title', Widget: HeatmapWidget },
  { id: 'monthly', w: 8, title: 'dash.monthly.title', Widget: MonthlyWidget },
  { id: 'timeline', w: 4, tall: true, title: 'dash.timeline.title', Widget: TimelineWidget },
  { id: 'monthlySell', w: 8, title: 'dash.monthlySell.title', Widget: MonthlySellWidget },
  { id: 'income', w: 6, title: 'dash.income.title', Widget: IncomeWidget },
  { id: 'costDrag', w: 6, title: 'dash.costDrag.title', Widget: CostDragWidget },
  { id: 'cashflow', w: 12, title: 'dash.cashflow.title', Widget: CashFlowWidget },
  { id: 'capital-back', w: 12, title: 'dash.pnl.capitalBack.title', Widget: CapitalBackWidget },
  { id: 'ticker-pnl', w: 6, title: 'dash.pnl.tickers.title', Widget: TickerPnlWidget },
  { id: 'breakdown', w: 6, title: 'dash.breakdown.title', Widget: BreakdownWidget },
  { id: 'theme-return', w: 6, title: 'dash.pnl.themeReturn.title', Widget: ThemeReturnWidget },
  // The held-ticker bars run tall: the two monthly charts stack beside them.
  { id: 'held-return', w: 6, tall: true, title: 'dash.pnl.held.title', Widget: HeldReturnWidget },
  { id: 'monthly-realized', w: 6, title: 'dash.pnl.monthly.title', Widget: MonthlyRealizedWidget },
  { id: 'activity', w: 6, title: 'dash.pnl.activity.title', Widget: ActivityWidget },
  { id: 'identity', w: 6, title: 'dash.identity.title', Widget: IdentityWidget },
  { id: 'turnover', w: 6, title: 'dash.turnover.title', Widget: TurnoverWidget },
  { id: 'disposition', w: 6, title: 'dash.disposition.title', Widget: DispositionWidget },
  { id: 'profile', w: 6, title: 'dash.profile.title', Widget: ProfileWidget },
  { id: 'sell-scatter', w: 12, title: 'dash.pnl.scatter.title', Widget: SellScatterWidget },
  { id: 'hold-period', w: 6, title: 'dash.pnl.hold.title', Widget: HoldPeriodWidget },
  { id: 'sizes', w: 6, title: 'dash.sizes.title', Widget: SizesWidget },
  // Two small charts share a row: when the user buys, and what was brought home.
  { id: 'weekday', w: 6, title: 'dash.weekday.title', Widget: WeekdayWidget },
  { id: 'remit', w: 6, title: 'dash.remit.title', Widget: RemitWidget },
  { id: 'treemap', w: 12, title: 'dash.treemap.title', Widget: TreemapWidget },
  { id: 'dbi', w: 12, title: 'dash.dbi.title', Widget: DbiWidget },
  { id: 'dca', w: 6, title: 'dash.dca.title', Widget: DcaWidget },
  { id: 'fees', w: 6, title: 'dash.fees.title', Widget: FeesWidget },
  { id: 'fx', w: 6, title: 'dash.fx.title', Widget: FxWidget },
  { id: 'capital', w: 6, title: 'dash.capital.title', Widget: CapitalWidget },
  { id: 'dividends', w: 12, title: 'dash.div.title', Widget: DividendWidget },
  { id: 'sankey', w: 12, title: 'dash.sankey.title', Widget: SankeyWidget },
];

/**
 * The chart grid as an arrangeable bento: 12 columns from 1024px, one column below (spec §6.1).
 * Loaded lazily so ECharts never blocks the first paint of the KPI strip.
 */
export default function Widgets({ m, locale }: { m: DashboardModel; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const theme = useChartTheme();
  const phone = useMediaQuery('(max-width: 767px)');
  const p: WidgetProps = { m, theme, locale, phone };
  const tiles: BentoTile[] = TILES.map(({ Widget, title, ...def }) => ({
    ...def,
    title: t(title, { ccy: m.currency }),
    render: () => <Widget {...p} />,
  }));
  return <BentoGrid storageKey="emidnote.layout.dashboard" tiles={tiles} testId="widgets" />;
}
