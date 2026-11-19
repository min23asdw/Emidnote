import { useMediaQuery } from '@/lib/useMediaQuery';
import { useChartTheme } from './charts/theme';
import type { DashboardModel } from './model';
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
  TickerPnlWidget,
} from './widgets/pnl';

/**
 * The chart grid (spec §6.2 #2–#13, in that order; the P&L and trading-behaviour charts sit before #5): 12 columns from 1024px, one column below (spec §6.1).
 * Loaded lazily so ECharts never blocks the first paint of the KPI strip.
 */
export default function Widgets({ m, locale }: { m: DashboardModel; locale: 'th' | 'en' }) {
  const theme = useChartTheme();
  const phone = useMediaQuery('(max-width: 767px)');
  const p = { m, theme, locale, phone };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12" data-testid="widgets">
      <HeatmapWidget {...p} />
      <div className="col-span-full flex min-w-0 flex-col gap-4 lg:col-span-8">
        <MonthlyWidget {...p} />
        <MonthlySellWidget {...p} />
      </div>
      <TimelineWidget {...p} />
      <BridgeWidget {...p} />
      <BalanceWidget {...p} />
      <IncomeWidget {...p} />
      <CostDragWidget {...p} />
      <CashFlowWidget {...p} />
      <RemitWidget {...p} />
      <TickerPnlWidget {...p} />
      <BreakdownWidget {...p} />
      <ThemeReturnWidget {...p} />
      <ThemeWeightWidget {...p} />
      <HeldReturnWidget {...p} />
      {/* The held-ticker bars run tall: the two monthly charts stack beside them. */}
      <div className="col-span-full flex min-w-0 flex-col gap-4 lg:col-span-6">
        <MonthlyRealizedWidget {...p} />
        <ActivityWidget {...p} />
      </div>
      <IdentityWidget {...p} />
      <TurnoverWidget {...p} />
      <DispositionWidget {...p} />
      <ProfileWidget {...p} />
      <SellScatterWidget {...p} />
      <HoldPeriodWidget {...p} />
      <SizesWidget {...p} />
      <WeekdayWidget {...p} />
      <TreemapWidget {...p} />
      <DbiWidget {...p} />
      <DcaWidget {...p} />
      <FeesWidget {...p} />
      <FxWidget {...p} />
      <CapitalWidget {...p} />
      <DividendWidget {...p} />
      <SankeyWidget {...p} />
    </div>
  );
}
