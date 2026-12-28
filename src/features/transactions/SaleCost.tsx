import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';
import Decimal from 'decimal.js';
import { usePrefs } from '@/app/prefs';
import { TaxErrorBoundary } from '@/features/tax/TaxErrorBoundary';
import { useTaxData } from '@/features/tax/useTaxData';
import { SaleLots } from '@/features/tax/SaleLots';
import { useShownMoney } from '@/app/useShownDec';

/**
 * In a sale's detail: what it cost and which purchases that cost came from (user feedback: "how much did this sale
 * cost, and from what?"). The tax engine's figures, so they match the Sales and cost view and the Tax page.
 */
export function SaleCost({ txId }: { txId: string }) {
  return (
    <TaxErrorBoundary>
      <Cost txId={txId} />
    </TaxErrorBoundary>
  );
}

function Cost({ txId }: { txId: string }) {
  const { t } = useTranslation();
  const { thb, usd } = useShownMoney('real');
  const locale = usePrefs((s) => s.locale);
  const data = useTaxData({ reuseLast: true });
  if (!data) return <div className="h-24 animate-pulse rounded-xl bg-muted" aria-busy="true" />;
  const r = data.model.sales.rows.find((x) => x.txId === txId);
  if (!r) {
    return (
      <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground" data-testid="sale-cost-none">
        {t('tx.cost.none')}
      </p>
    );
  }
  const loss = new Decimal(r.gainTHB).lt(0);
  const method = t(`tax.settings.${data.raw.settings.costMethod === 'AVERAGE' ? 'average' : 'fifo'}`);
  return (
    <section
      className="space-y-2 rounded-xl border p-3"
      aria-labelledby="sale-cost-title"
      data-testid="sale-cost"
      data-mask-text
    >
      <h3 id="sale-cost-title" className="font-medium">
        {t('tx.cost.title')}
      </h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">{t('tx.cost.proceeds')}</dt>
          <dd className="num">
            {usd(r.proceedsUSD)} · {thb(r.proceedsTHB)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('tx.cost.cost')}</dt>
          <dd className="num">
            {usd(r.costUSD)} · {thb(r.costTHB)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('tx.cost.gain')}</dt>
          <dd
            className={cn(
              'num inline-block rounded-md px-2 py-0.5 font-semibold',
              loss ? 'bg-negative/10 text-negative' : 'bg-positive/10 text-positive',
            )}
          >
            {loss ? '▼' : '▲'} {thb(r.gainTHB)}
          </dd>
        </div>
      </dl>
      {r.unmatchedUnits && (
        <p className="rounded-lg bg-warn/20 p-2 text-sm" data-testid="sale-cost-unmatched">
          {t('tax.sales.unmatched', { units: r.unmatchedUnits })}
        </p>
      )}
      {r.parts.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-xs text-muted-foreground">{t('tx.cost.from', { count: r.parts.length })}</h4>
          <SaleLots parts={r.parts} locale={locale} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t('tx.cost.how', { method, fxPart: thb(r.fxComponentTHB) })}{' '}
        <Link className="underline" to="/transactions?view=sales">
          {t('tx.cost.all')}
        </Link>
      </p>
    </section>
  );
}
