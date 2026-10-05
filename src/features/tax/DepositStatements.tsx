import { useTranslation } from 'react-i18next';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import type { DepositReport } from '@/domain/tax/depositStatements';
import type { TaxData } from './useTaxData';
import { Note, thb, usd } from './ui';

const PRODUCT = { SAVE: 'Dime! Save', FCD: 'Dime! FCD' } as const;

/**
 * M9: what the imported Dime! Save / FCD statements gave the tax figures, what they left out and why, and anything
 * the user still has to record by hand. Without statements, one line on where to import them.
 */
export function DepositStatements({ data }: { data: TaxData }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const r: DepositReport = data.model.deposits;
  if (r.statements.length === 0) return null;
  const skipped = Object.values(r.skipped).reduce((a, b) => a + b, 0);
  const products = new Set(r.statements.map((s) => s.product));
  const missing = (['SAVE', 'FCD'] as const).filter((p) => !products.has(p));
  return (
    <div className="space-y-2 rounded-lg border bg-background p-3 text-sm" data-testid="deposit-card">
      <div className="font-medium">{t('tax.deposit.title')}</div>
      {/* One chip per statement, wrapping, instead of a line each (user feedback: step 2 was long). */}
      <ul className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
        {r.statements.map((s) => (
          <li key={s.documentId} className="rounded-full border px-2 py-0.5">
            {PRODUCT[s.product]} · {formatDate(s.from, locale)} – {formatDate(s.to, locale)}
          </li>
        ))}
      </ul>
      <p data-testid="deposit-summary">
        {t('tax.deposit.summary', {
          counted: r.counted,
          skipped,
          bank: r.skipped.FROM_OTHER_BANK,
          interest: r.skipped.THAI_INTEREST,
          payment: r.skipped.PAYMENT + r.skipped.OTHER,
          exchange: r.skipped.EXCHANGE,
        })}
        {r.duplicateRows > 0 && ` ${t('tax.deposit.duplicates', { count: r.duplicateRows })}`}
      </p>
      <p className="text-xs text-muted-foreground">{t('tax.deposit.howUsd')}</p>
      <p className="text-xs text-muted-foreground">{t('tax.deposit.coverage')}</p>
      {missing.length > 0 && <Note tone="warn">{t('tax.deposit.missing', { product: PRODUCT[missing[0]!] })}</Note>}
      {r.review.map((x, i) => (
        <Note key={i} tone="warn" testId="deposit-review">
          {t(`tax.deposit.review.${x.reason}`, {
            date: formatDate(x.date, locale),
            amount: x.product === 'FCD' ? usd(x.amount.replace(/^-/, '')) : thb(x.amount.replace(/^-/, '')),
            channel: x.channel ?? '–',
            product: PRODUCT[x.product],
          })}
        </Note>
      ))}
    </div>
  );
}
