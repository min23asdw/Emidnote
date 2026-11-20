import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { monthLabel, type Locale } from './fmt';
import type { DividendModel } from './wealthModel';
import { buildDividendDigest } from './dividendDigest';

interface DividendTileProps {
  dividends: Pick<DividendModel, 'months' | 'net'>;
  /** The headline net and withholding, as the summary card reads them from the bridge. */
  value: string;
  valueClass: string;
  sub: string;
  cash: (v: number) => string;
  locale: Locale;
  className: string;
}

/** Bars of net per month; shape only, so they give nothing away when numbers are hidden. */
function MonthBars({
  recent,
  cash,
  locale,
}: Pick<DividendTileProps, 'cash' | 'locale'> & { recent: { month: string; net: number }[] }) {
  const { t } = useTranslation();
  const max = Math.max(...recent.map((m) => m.net), 0) || 1;
  return (
    <figure className="mt-2" data-testid="kpi-div-bars">
      <div className="flex h-10 items-end gap-0.5" role="img" aria-label={t('dash.kpi.divBars')}>
        {recent.map((m) => (
          <span
            key={m.month}
            className="min-h-px flex-1 rounded-t-sm bg-positive/70"
            style={{ height: `${Math.max(0, m.net / max) * 100}%` }}
            title={`${monthLabel(m.month, locale)}: ${cash(m.net)}`}
          />
        ))}
      </div>
      <figcaption className="mt-0.5 flex justify-between text-[10px] text-muted-foreground">
        <span>{monthLabel(recent[0]!.month, locale)}</span>
        <span>{monthLabel(recent.at(-1)!.month, locale)}</span>
      </figcaption>
    </figure>
  );
}

/** The "net dividends" card: the total, then the last months as bars, the monthly average and the net per year. */
export function DividendTile({ dividends, value, valueClass, sub, cash, locale, className }: DividendTileProps) {
  const { t } = useTranslation();
  const d = useMemo(() => buildDividendDigest(dividends), [dividends]);
  return (
    <div className={`${className} flex flex-col p-3 sm:p-4`}>
      <dt className="truncate text-xs text-muted-foreground">{t('dash.kpi.div')}</dt>
      <dd className={`num mt-0.5 text-base font-semibold break-words 2xl:text-lg ${valueClass}`} data-testid="kpi-div">
        {value}
      </dd>
      <dd className="num text-xs break-words text-muted-foreground">{sub}</dd>
      {d.recent.length > 0 && (
        <dd className="mt-auto">
          <MonthBars recent={d.recent} cash={cash} locale={locale} />
          <p className="num mt-1 text-xs text-muted-foreground" data-testid="kpi-div-avg">
            {t('dash.kpi.divAvg', { amount: cash(d.monthlyAvg ?? 0) })}
            {d.best &&
              ` · ${t('dash.kpi.divBest', { month: monthLabel(d.best.month, locale), amount: cash(d.best.net) })}`}
          </p>
          <ul className="num mt-1 space-y-0.5 text-xs" data-testid="kpi-div-years">
            {d.byYear.map((y) => (
              <li key={y.year} className="flex justify-between gap-2">
                <span className="text-muted-foreground">{locale === 'th' ? Number(y.year) + 543 : y.year}</span>
                <span className="font-medium">{cash(y.net)}</span>
              </li>
            ))}
          </ul>
        </dd>
      )}
    </div>
  );
}
