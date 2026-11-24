import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import Decimal from 'decimal.js';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { deltaTax, marginalCurve, marginalRate, taxTable } from '@/domain/tax/brackets';
import type { TaxYearResult } from '@/domain/tax/model';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import { useChartTheme } from '@/features/dashboard/charts/theme';
import { axisStyle, tooltipStyle } from '@/features/dashboard/fmt';
import type { TaxData } from './useTaxData';
import { cn } from '@/lib/cn';
import { Note, pct, SimpleTable, Stat, thb, thb0, yearLabel } from './ui';

/** The year's tax worked out both ways, main and reference valuation side by side (details tool). */
export function ResultCard({ result, gainSection }: { result: TaxYearResult; gainSection: string }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const m = result.main;
  const r = result.reference;
  const rows: [string, string, string][] = [
    [t('tax.calc.other'), m.assessable.other, r.assessable.other],
    [t('tax.calc.gain', { section: gainSection }), m.assessable.gain, r.assessable.gain],
    [t('tax.calc.dividend'), m.assessable.dividend, r.assessable.dividend],
    [t('tax.calc.interest'), m.assessable.interest, r.assessable.interest],
    [t('tax.calc.assessable'), m.assessable.total, r.assessable.total],
    [t('tax.calc.expenses'), `-${m.expenses}`, `-${r.expenses}`],
    [t('tax.calc.deductions'), `-${m.deductions}`, `-${r.deductions}`],
    [t('tax.calc.net'), m.netIncome, r.netIncome],
    [t('tax.calc.tax'), m.tax, r.tax],
    [t('tax.calc.ftc'), `-${m.ftc.credit}`, `-${r.ftc.credit}`],
    [t('tax.calc.wht'), `-${m.whtPaid}`, `-${r.whtPaid}`],
    [t('tax.calc.payable'), m.payable, r.payable],
  ];
  return (
    <Card className="space-y-4" data-testid="tax-result">
      <CardTitle>{t('tax.calc.title', { year: yearLabel(result.year, locale) })}</CardTitle>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t('tax.calc.net')} value={thb(m.netIncome)} />
        <Stat
          label={t('tax.calc.tax')}
          value={thb(m.tax)}
          sub={t('tax.calc.effective', { pct: pct(m.effectiveRate) })}
          testId="tax-total"
        />
        <Stat
          label={t('tax.calc.foreignDelta')}
          value={thb(m.foreignDeltaTax)}
          sub={t('tax.calc.marginal', { pct: pct(m.marginalRate, 0) })}
          testId="tax-foreign-delta"
        />
        <Stat
          label={new Decimal(m.payable).lt(0) ? t('tax.calc.refund') : t('tax.calc.payable')}
          value={thb(new Decimal(m.payable).abs().toFixed())}
          testId="tax-payable"
        />
      </div>
      {/* Phones: the main figures only; the reference column stays on wider screens (audit: it was cut off). */}
      <SimpleTable
        className="sm:hidden"
        head={[t('tax.calc.item'), t('tax.calc.mainShort')]}
        rows={rows.map(([label, a]) => [label, thb(a)])}
      />
      <SimpleTable
        className="hidden sm:block"
        testId="tax-calc-table"
        head={[t('tax.calc.item'), t('tax.calc.main'), t('tax.calc.reference')]}
        rows={rows.map(([label, a, b]) => [label, thb(a), thb(b)])}
      />
      <p className="text-xs text-muted-foreground">{t('tax.calc.methods')}</p>
      <details>
        <summary className="cursor-pointer text-sm font-medium">{t('tax.calc.brackets')}</summary>
        {/* Three columns that fit a phone (user feedback: four columns of full amounts wrapped and scrolled):
            whole-baht band edges, the income in the band under them, and the bands not reached dimmed. */}
        <SimpleTable
          className="mt-2"
          testId="tax-brackets"
          head={[t('tax.calc.band'), t('tax.calc.rate'), t('tax.calc.tax')]}
          rows={m.breakdown.map((b) => {
            const used = new Decimal(b.taxed).gt(0);
            return [
              <span key="band" className={cn('block', !used && 'text-muted-foreground')}>
                {b.to ? `${thb0(b.from)} – ${thb0(b.to)}` : t('tax.calc.bandOver', { v: thb0(b.from) })}
                {used && (
                  <span className="block text-xs text-muted-foreground">
                    {t('tax.calc.taxedIn', { v: thb(b.taxed) })}
                  </span>
                )}
              </span>,
              <span key="rate" className={cn(!used && 'text-muted-foreground')}>
                {pct(b.rate, 0)}
              </span>,
              <span key="tax" className={cn(used ? 'font-semibold' : 'text-muted-foreground')}>
                {thb(b.tax)}
              </span>,
            ];
          })}
        />
      </details>
    </Card>
  );
}

/** Bracket bands along the chart's x axis; `current` marks the one this year's foreign income lands in. */
function bracketBands(curve: { extra: string; rate: string }[], foreign: string) {
  const f = new Decimal(foreign);
  const bands = curve
    .slice(0, -1)
    .map((p, i) => ({ from: Number(p.extra), to: Number(curve[i + 1]!.extra), rate: p.rate }));
  const at = bands.findIndex((b) => f.lt(b.to));
  const cur = at === -1 ? bands.length - 1 : at;
  return bands.map((b, i) => ({ ...b, current: i === cur }));
}

export function MarginalChart({ result }: { result: TaxYearResult }) {
  const { t } = useTranslation();
  const theme = useChartTheme();
  // Memo keys are strings: Decimals and borrowed tables are new objects on every render.
  const foreign = new Decimal(result.main.assessable.total).minus(result.main.assessable.other).toFixed();
  const max = Decimal.max(1_000_000, new Decimal(foreign).mul(2)).toFixed();
  const curve = useMemo(
    () => marginalCurve(result.baseNet, max, taxTable(result.year).table.brackets),
    [result.baseNet, max, result.year],
  );
  const bands = useMemo(() => bracketBands(curve, foreign), [curve, foreign]);
  // Where this year sits on the curve: the crosshair's vertical (foreign income) and horizontal (extra tax) meet here.
  const you = useMemo(() => {
    const brackets = taxTable(result.year).table.brackets;
    return {
      x: Number(foreign),
      y: Number(deltaTax(result.baseNet, foreign, brackets)),
      rate: marginalRate(new Decimal(result.baseNet).plus(foreign).toFixed(), brackets),
    };
  }, [result.baseNet, result.year, foreign]);
  const option = useMemo(
    () => ({
      grid: { left: 8, right: 16, top: 24, bottom: 28, containLabel: true },
      tooltip: { ...tooltipStyle(theme), trigger: 'axis' },
      xAxis: { type: 'value', name: t('tax.chart.x'), nameLocation: 'middle', nameGap: 28, ...axisStyle(theme) },
      yAxis: { type: 'value', ...axisStyle(theme) },
      series: [
        {
          type: 'line',
          name: t('tax.chart.y'),
          data: curve.map((p) => [Number(p.extra), Number(p.deltaTax)]),
          showSymbol: true,
          lineStyle: { color: theme.accent, width: 2 },
          itemStyle: { color: theme.accent },
          // One band per tax bracket, its rate on top; the bracket this year falls in is shaded. A faint dotted line
          // marks every bracket edge.
          markArea: {
            silent: true,
            data: bands.map((b) => [
              {
                xAxis: b.from,
                itemStyle: { color: b.current ? theme.accent : 'transparent', opacity: b.current ? 0.14 : 0 },
                label: {
                  show: true,
                  position: 'insideTop',
                  formatter: pct(b.rate, 0),
                  color: b.current ? theme.fg : theme.muted,
                  fontWeight: b.current ? 'bold' : 'normal',
                },
              },
              { xAxis: b.to },
            ]),
          },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: theme.border, type: 'dotted', width: 1 },
            data: bands.slice(1).map((b) => ({ xAxis: b.from })),
          },
        },
        {
          // Crosshair: a vertical line up from this year's foreign income and a horizontal one across from its extra
          // tax, crossing on the curve, so the reader sees which bracket they are in.
          type: 'scatter',
          name: t('tax.chart.you'),
          data: [[you.x, you.y]],
          symbolSize: 9,
          itemStyle: { color: theme.fg },
          label: {
            show: true,
            position: [10, -22],
            formatter: t('tax.chart.youRate', { pct: pct(you.rate, 0) }),
            color: theme.fg,
            fontWeight: 'bold',
          },
          tooltip: { show: false },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: theme.fg, type: 'dashed', width: 1 },
            data: [
              [{ coord: [you.x, 0] }, { coord: [you.x, you.y] }],
              [{ coord: [0, you.y] }, { coord: [you.x, you.y] }],
            ],
          },
        },
      ],
    }),
    [curve, bands, you, theme, t],
  );
  return (
    <ChartCard
      id="tax-marginal"
      title={t('tax.chart.title')}
      info={t('tax.chart.info')}
      table={() => ({
        columns: [t('tax.chart.x'), t('tax.chart.y'), t('tax.calc.rate')],
        rows: curve.map((p) => [thb(p.extra), thb(p.deltaTax), pct(p.rate, 0)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={260}
          label={t('tax.chart.title')}
          theme={theme}
          testId="tax-marginal-chart"
          blurWhenMasked
        />
      )}
    </ChartCard>
  );
}

/** Less common notes (details tool): table borrowed, options, rewards, 48(2). */
export function Flags({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { model } = data;
  // Filing dates live in the summary; days, remittance and unmatched-sale notes live in their steps.
  return (
    <Card className="space-y-2" data-testid="tax-flags">
      <CardTitle>{t('tax.flags.title')}</CardTitle>
      {result.tableAssumed && <Note tone="warn">{t('tax.flags.tableAssumed')}</Note>}
      {result.resident === false && <Note>{t('tax.flags.nonResident')}</Note>}
      {model.hasOptionGains && <Note tone="warn">{t('tax.flags.options')}</Note>}
      {model.hasZeroCostRewardSales && <Note tone="warn">{t('tax.flags.rewards')}</Note>}
      {result.main.section48_2Check && <Note tone="warn">{t('tax.flags.s48')}</Note>}
      <Note>{t('tax.flags.form')}</Note>
    </Card>
  );
}
