import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, Flame, Layers, Receipt, ShoppingCart, type LucideIcon } from 'lucide-react';
import { currencySymbol, money, pct } from './fmt';
import { maskCount } from '@/lib/maskState';
import type { DashboardModel } from './model';
import { buildKpiSummary } from './kpiSummaryModel';
import { PriceNote } from './PriceSource';
import { DividendTile } from './DividendTile';
import { UnrealizedTile } from './UnrealizedTile';

type Locale = 'th' | 'en';

/** Every block of the summary is its own card (bento): the gaps between them are the page, not a divider. */
const CARD = 'min-w-0 rounded-card border bg-card shadow-sm';
/** The same card from `sm` up; on a phone the trading stats are rows of one list card instead. */
const CARD_SM = 'sm:min-w-0 sm:rounded-card sm:border sm:bg-card sm:shadow-sm';

const tone = (v: number) => (v > 0 ? 'text-positive' : v < 0 ? 'text-negative' : '');
const toneBg = (v: number) => (v > 0 ? 'bg-positive/10' : v < 0 ? 'bg-negative/10' : 'bg-muted');

/** "+฿1,234.00" / "−฿1,234.00": profit and loss are the only signed figures on the card. */
function signed(v: number, sym: string, locale: Locale): string {
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return `${sign}${sym}${money(Math.abs(v), locale)}`;
}

const signedPct = (v: number, locale: Locale) => `${v > 0 ? '+' : ''}${pct(v, locale, 1)}`;

const SPARK_W = 200;
const SPARK_H = 48;

/** Net invested over time as a filled line; shape only, so it gives nothing away when numbers are hidden. */
function Sparkline({ values, label }: { values: readonly number[]; label: string }) {
  const paths = useMemo(() => {
    if (values.length < 2) return null;
    const lo = Math.min(...values);
    const span = Math.max(...values) - lo || 1;
    const pts = values.map((v, i) => [
      (i / (values.length - 1)) * SPARK_W,
      SPARK_H - 2 - ((v - lo) / span) * (SPARK_H - 4),
    ]);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x!.toFixed(1)},${y!.toFixed(1)}`).join('');
    return { line, area: `${line}L${SPARK_W},${SPARK_H}L0,${SPARK_H}Z` };
  }, [values]);
  if (!paths) return null;
  return (
    <figure className="mt-auto pt-2">
      <svg
        viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
        preserveAspectRatio="none"
        className="h-12 w-full text-primary"
        role="img"
        aria-label={label}
        data-testid="kpi-spark"
      >
        <path d={paths.area} fill="currentColor" opacity={0.12} />
        <path d={paths.line} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}

interface TileProps {
  label: string;
  value: string;
  sub?: string | undefined;
  className?: string;
  testId: string;
}

function Tile({ label, value, sub, className = '', testId }: TileProps) {
  return (
    <div className={`${CARD} p-3 sm:p-4`}>
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className={`num mt-0.5 text-base font-semibold break-words 2xl:text-lg ${className}`} data-testid={testId}>
        {value}
      </dd>
      <dd className="num text-xs break-words text-muted-foreground">{sub ?? ' '}</dd>
    </div>
  );
}

interface StatProps {
  icon: LucideIcon;
  label: string;
  value: string;
  sub?: string | undefined;
  testId: string;
}

function Stat({ icon: Icon, label, value, sub, testId }: StatProps) {
  return (
    <div className={`${CARD_SM} flex items-center gap-3 px-3 py-2.5 sm:items-start sm:p-3`}>
      <span className="shrink-0 rounded-lg bg-muted p-1.5 text-muted-foreground sm:p-2">
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="flex min-w-0 flex-1 items-center justify-between gap-3 sm:block">
        <dt className="min-w-0 text-xs text-muted-foreground sm:truncate">{label}</dt>
        <div className="min-w-0 shrink-0 text-right sm:text-left">
          <dd className="num text-sm font-semibold" data-testid={testId}>
            {value}
          </dd>
          {sub && <dd className="num truncate text-xs text-muted-foreground">{sub}</dd>}
        </div>
      </div>
    </div>
  );
}

/**
 * #1 Portfolio summary (spec §6.2): a bento of cards. The headline is the bridge's total (value held + net dividends)
 * with the total gain and a net-invested sparkline; the tiles split where the money came from; the small cards are
 * the trading KPIs. Each card carries one small extra line (see kpiSummaryModel.ts).
 */
export function KpiStrip({ m, locale }: { m: DashboardModel; locale: Locale }) {
  const { t } = useTranslation();
  const k = m.kpis;
  const s = useMemo(
    () =>
      buildKpiSummary({
        currency: m.currency,
        kpis: k,
        bridge: m.bridge,
        pnl: m.pnl,
        identity: m.identity,
        concentration: m.concentration,
        fxBot: m.fx.bot,
        capital: m.capital,
      }),
    [m, k],
  );
  const sym = currencySymbol(m.currency);
  const other = currencySymbol(m.currency === 'THB' ? 'USD' : 'THB');
  const cash = (v: number) => `${sym}${money(v, locale)}`;
  const split = s.hasDividends && s.held !== null && s.total !== null;
  return (
    <section
      className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
      data-testid="kpi-strip"
      aria-label={t('dash.kpi.title')}
    >
      <div className={`${CARD} flex flex-col gap-2 p-4 lg:p-6`}>
        {/* With dividends the headline is what the broker app shows (the stocks still held); the sum below adds
            the dividends already received to reach the total. Without dividends the two are the same number. */}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          {split ? t('dash.kpi.heldCompare') : t('dash.kpi.total')}
          {/* Where the held prices came from, as on the bridge chart, in a few words. */}
          <PriceNote prices={m.pnl.prices} locale={locale} testId="kpi-price-source" />
        </p>
        {split ? (
          <>
            <p className="num text-3xl leading-tight font-bold break-words 2xl:text-4xl" data-testid="kpi-held">
              {cash(s.held!)}
            </p>
            <div className="num mt-1 space-y-2 text-sm">
              <p className="flex items-baseline justify-between gap-4">
                <span className="text-muted-foreground">+ {t('dash.kpi.divReceived')}</span>
                <span className={`text-base font-medium ${tone(s.divNet)}`} data-testid="kpi-div-added">
                  {signed(s.divNet, sym, locale)}
                </span>
              </p>
              <p className="flex items-baseline justify-between gap-4 border-t pt-2">
                <span className="font-medium">= {t('dash.kpi.total')}</span>
                <span className="text-xl leading-tight font-semibold" data-testid="kpi-total">
                  {cash(s.total!)}
                </span>
              </p>
            </div>
          </>
        ) : (
          <p className="num text-3xl leading-tight font-bold break-words 2xl:text-4xl" data-testid="kpi-total">
            {s.total === null ? '–' : cash(s.total)}
          </p>
        )}
        {s.total !== null && (
          <p
            className={`num mt-2 inline-flex w-fit flex-wrap items-center gap-x-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold ${tone(s.gain)} ${toneBg(s.gain)}`}
            title={t('dash.kpi.gainTip')}
            data-testid="kpi-gain"
          >
            <span className="font-normal">{t('dash.kpi.gain')}</span>
            {signed(s.gain, sym, locale)}
            {s.gainPct !== null && <span>({signedPct(s.gainPct, locale)})</span>}
          </p>
        )}
        <Sparkline values={s.spark} label={t('dash.kpi.spark')} />
      </div>

      <dl className="grid min-w-0 grid-cols-2 gap-3">
        <Tile
          label={t('dash.kpi.invested')}
          value={cash(k.invested)}
          sub={
            s.bought !== null && s.sold !== null
              ? t('dash.kpi.boughtSold', { bought: cash(s.bought), sold: cash(s.sold) })
              : k.investedOther !== null
                ? `≈ ${other}${money(k.investedOther, locale)}`
                : undefined
          }
          testId="kpi-invested"
        />
        <Tile
          label={t('dash.kpi.realized')}
          value={signed(s.realized, sym, locale)}
          className={tone(s.realized)}
          sub={
            s.winRate === null
              ? undefined
              : t('dash.kpi.winRate', { pct: pct(s.winRate, locale, 0), count: maskCount(s.sells) })
          }
          testId="kpi-realized"
        />
        <DividendTile
          dividends={m.dividends}
          value={signed(s.divNet, sym, locale)}
          valueClass={tone(s.divNet)}
          sub={s.hasDividends ? t('dash.kpi.wht', { amount: cash(s.divWht) }) : t('dash.kpi.noDiv')}
          cash={cash}
          locale={locale}
          className={CARD}
        />
        <UnrealizedTile
          held={m.pnl.held}
          splitHeld={m.pnl.splitHeld}
          value={signed(s.unrealized, sym, locale)}
          valueClass={tone(s.unrealized)}
          sub={s.unrealizedPct === null ? undefined : t('dash.kpi.onCost', { pct: signedPct(s.unrealizedPct, locale) })}
          signedCash={(v) => signed(v, sym, locale)}
          signedPct={(v) => signedPct(v, locale)}
          tone={tone}
          className={CARD}
        />
      </dl>

      <dl className="divide-y rounded-card border bg-card shadow-sm sm:grid sm:grid-cols-3 sm:gap-3 sm:divide-y-0 sm:rounded-none sm:border-0 sm:bg-transparent sm:shadow-none lg:col-span-2 lg:grid-cols-5">
        <Stat
          icon={ShoppingCart}
          label={t('dash.kpi.buys')}
          value={maskCount(k.buys.toLocaleString(locale))}
          sub={s.avgBuy === null ? undefined : t('dash.kpi.avgBuy', { amount: cash(s.avgBuy) })}
          testId="kpi-buys"
        />
        <Stat
          icon={Layers}
          label={t('dash.kpi.tickers')}
          value={maskCount(k.tickers.toLocaleString(locale))}
          sub={
            s.top === null ? undefined : t('dash.kpi.top', { symbol: s.top.symbol, pct: pct(s.top.weight, locale, 0) })
          }
          testId="kpi-tickers"
        />
        <Stat
          icon={Receipt}
          label={t('dash.kpi.fees')}
          value={`฿${money(k.feeTHB, locale)}`}
          sub={t('dash.kpi.feeShare', { pct: pct(k.feePct, locale, 2) })}
          testId="kpi-fees"
        />
        <Stat
          icon={ArrowLeftRight}
          label={t('dash.kpi.fx')}
          value={k.avgFx === null ? '–' : k.avgFx.toFixed(4)}
          sub={s.fxLast === null ? undefined : t('dash.kpi.fxLast', { rate: s.fxLast.toFixed(2) })}
          testId="kpi-fx"
        />
        <Stat
          icon={Flame}
          label={t('dash.kpi.streak')}
          value={t('dash.kpi.months', { count: k.streak })}
          sub={t('dash.kpi.streakMax', { count: k.streakMax })}
          testId="kpi-streak"
        />
      </dl>
    </section>
  );
}
